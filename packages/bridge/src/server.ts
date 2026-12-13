import http from 'node:http';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import {
  BRIDGE_KEEPALIVE_MS,
  BRIDGE_MAX_PAYLOAD_BYTES,
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  PROTOCOL_VERSION,
  generateId,
  isPlugaMessage,
  type ConnectionState,
  type PlugaMessage,
  type StatusUpdateMessage,
} from '@pluga/protocol';

export interface BridgeOptions {
  port?: number;
  host?: string;
  allowedOrigins?: string[];
  onLog?: (level: 'info' | 'warn' | 'error' | 'debug', msg: string) => void;
}

export interface ClientConnection {
  ws: WebSocket;
  type: 'panel' | 'extension' | 'unknown';
  id: string;
  authenticated: boolean;
  isAlive: boolean;
  lastActiveAt: number;
  extensionId?: string;
  pairedAt?: number;
}

function extractJobId(msg: PlugaMessage): string {
  return 'jobId' in msg && typeof msg.jobId === 'string' ? msg.jobId : '';
}

export class PlugaBridgeServer {
  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private clients: Map<WebSocket, ClientConnection> = new Map();
  private jobOwners: Map<string, ClientConnection> = new Map();
  private sessionToken: string | null = null;
  private options: Required<BridgeOptions>;

  constructor(options: BridgeOptions = {}) {
    this.options = {
      port: options.port ?? DEFAULT_BRIDGE_PORT,
      host: options.host ?? DEFAULT_BRIDGE_HOST,
      allowedOrigins: options.allowedOrigins ?? [],
      onLog:
        options.onLog ??
        ((level, msg) => {
          const time = new Date().toLocaleTimeString();
          console.log(`[${time}] [Bridge:${level.toUpperCase()}] ${msg}`);
        }),
    };
  }

  private get isExtensionConnected(): boolean {
    return Boolean(this.getClient('extension'));
  }

  private get isPanelConnected(): boolean {
    return Boolean(this.getClient('panel'));
  }

  public async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.httpServer = http.createServer((req, res) => {
          const reqOrigin = req.headers.origin || '';
          if (reqOrigin && this.isAllowedOrigin(reqOrigin)) {
            res.setHeader('Access-Control-Allow-Origin', reqOrigin);
            res.setHeader('Vary', 'Origin');
            res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
          } else if (reqOrigin) {
            this.log('warn', `Rejected HTTP request from untrusted origin: ${reqOrigin}`);
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Forbidden Origin' }));
            return;
          }

          if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
          }

          const pathname = (req.url || '/').split('?')[0];
          if (pathname === '/health' || pathname === '/status' || pathname === '/') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 'online',
                bridge: 'Pluga Local Bridge',
                version: PROTOCOL_VERSION,
                panelConnected: this.isPanelConnected,
                extensionConnected: this.isExtensionConnected,
                state: this.getConnectionState(),
                timestamp: Date.now(),
              })
            );
            return;
          }

          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not Found' }));
        });

        this.wss = new WebSocketServer({
          server: this.httpServer,
          maxPayload: BRIDGE_MAX_PAYLOAD_BYTES,
          verifyClient: (info, callback) => {
            const origin = info.origin || info.req.headers.origin || '';
            if (this.isAllowedOrigin(origin)) {
              callback(true);
            } else {
              this.log('warn', `Rejected connection from untrusted origin: ${origin}`);
              callback(false, 403, 'Forbidden Origin');
            }
          },
        });

        this.wss.on('connection', (ws: WebSocket) => {
          this.handleConnection(ws);
        });

        this.httpServer.on('error', (err: Error) => {
          this.log('error', `Server error: ${err.message}`);
          reject(err);
        });

        this.httpServer.listen(this.options.port, this.options.host, () => {
          this.log('info', `Pluga Bridge started at ws://${this.options.host}:${this.options.port}`);
          this.startKeepalive();
          resolve();
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  public async stop(): Promise<void> {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }

    const activeSockets = Array.from(this.clients.keys());
    this.clients.clear();
    this.jobOwners.clear();

    for (const ws of activeSockets) {
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'Bridge shutting down');
          const timer = setTimeout(() => {
            if (ws.readyState !== WebSocket.CLOSED) {
              try {
                ws.terminate();
              } catch {
                // Ignore terminate errors on closed socket
              }
            }
          }, 100);
          timer.unref?.();
        }
      } catch {
        // Ignore already-closed socket errors
      }
    }

    return new Promise((resolve) => {
      const closeHttp = (): void => {
        if (!this.httpServer) {
          this.wss = null;
          resolve();
          return;
        }
        const server = this.httpServer;
        this.httpServer = null;
        this.wss = null;
        server.closeAllConnections?.();
        server.close(() => {
          this.log('info', 'Pluga Bridge stopped');
          resolve();
        });
      };

      if (this.wss) {
        this.wss.close(() => closeHttp());
      } else {
        closeHttp();
      }
    });
  }

  private startKeepalive(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
    }

    this.keepaliveTimer = setInterval(() => {
      let statusChanged = false;
      for (const [ws, client] of this.clients) {
        if (ws.readyState !== WebSocket.OPEN) {
          this.clients.delete(ws);
          if (client.type !== 'unknown') statusChanged = true;
          continue;
        }

        if (!client.isAlive) {
          this.clients.delete(ws);
          if (client.type !== 'unknown') statusChanged = true;
          try {
            ws.terminate();
          } catch {
            // Ignore terminate errors on dead sockets
          }
          continue;
        }

        client.isAlive = false;
        try {
          ws.ping();
        } catch {
          // Ignore ping errors
        }
      }

      if (statusChanged) {
        this.broadcastStatus();
      }
    }, BRIDGE_KEEPALIVE_MS);

    this.keepaliveTimer.unref?.();
  }

  private pruneClosedClients(type: 'panel' | 'extension'): number {
    let activeCount = 0;
    for (const [ws, existing] of this.clients) {
      if (existing.type === type) {
        if (ws.readyState !== WebSocket.OPEN) {
          this.clients.delete(ws);
          for (const [jobId, owner] of this.jobOwners) {
            if (owner === existing) {
              this.jobOwners.delete(jobId);
            }
          }
        } else if (existing.authenticated) {
          activeCount += 1;
        }
      }
    }
    return activeCount;
  }

  private handleConnection(ws: WebSocket): void {
    const clientId = generateId('client');
    const client: ClientConnection = {
      ws,
      type: 'unknown',
      id: clientId,
      authenticated: false,
      isAlive: true,
      lastActiveAt: Date.now(),
    };

    this.clients.set(ws, client);
    this.log('debug', `New connection established (${clientId})`);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (data: RawData) => {
      client.isAlive = true;
      try {
        const parsed: unknown = JSON.parse(data.toString());
        if (!isPlugaMessage(parsed)) {
          this.log('warn', `Ignoring malformed message from ${client.id}`);
          return;
        }
        this.handleMessage(client, parsed);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        this.log('error', `Failed to parse message: ${message}`);
      }
    });

    ws.on('close', (code, reason) => {
      this.handleDisconnection(client, code, reason.toString());
    });

    ws.on('error', (err) => {
      this.log('error', `Socket error for ${client.id}: ${err.message}`);
    });
  }

  private handleMessage(client: ClientConnection, msg: PlugaMessage): void {
    switch (msg.type) {
      case 'EXTENSION_HELLO': {
        const now = Date.now();
        client.type = 'extension';
        client.extensionId = msg.extensionId;
        client.authenticated = true;
        client.pairedAt = now;
        client.lastActiveAt = now;
        const activeCount = this.pruneClosedClients('extension');
        this.sessionToken = this.sessionToken || generateId('session');

        this.send(client, {
          id: generateId('msg'),
          type: 'PAIRING_SUCCESS',
          timestamp: now,
          sender: 'bridge',
          sessionToken: this.sessionToken,
        });

        this.log('info', 'Chrome Extension auto-paired successfully');
        if (activeCount > 1) {
          this.log('warn', `Multiple Chrome Extension connections active (${activeCount}).`);
        }
        this.broadcastStatus();
        break;
      }

      case 'PANEL_HELLO': {
        const now = Date.now();
        const reconnected = Boolean(msg.sessionId && this.sessionToken && msg.sessionId === this.sessionToken);
        client.type = 'panel';
        client.authenticated = true;
        client.pairedAt = now;
        client.lastActiveAt = now;
        const activeCount = this.pruneClosedClients('panel');
        this.sessionToken = this.sessionToken || generateId('session');

        this.send(client, {
          id: generateId('msg'),
          type: 'PAIRING_SUCCESS',
          timestamp: now,
          sender: 'bridge',
          sessionToken: this.sessionToken,
        });

        const pairMsg = reconnected
          ? 'Photoshop Panel reconnected with valid session'
          : 'Photoshop Panel paired automatically on localhost';
        this.log('info', pairMsg);
        if (activeCount > 1) {
          this.log(
            'warn',
            `Multiple Photoshop Panel connections active (${activeCount}). If unintentional, check if Pluga is loaded twice (e.g., installed .ccx + UXP Developer Tool).`
          );
        }
        this.broadcastStatus();
        break;
      }

      case 'PING': {
        client.isAlive = true;
        this.send(client, {
          id: generateId('msg'),
          type: 'PONG',
          timestamp: Date.now(),
          sender: 'bridge',
        });
        break;
      }

      default: {
        if (!client.authenticated) {
          this.log('warn', `Ignoring unauthenticated message: ${msg.type}`);
          return;
        }
        this.routeMessage(client, msg);
        break;
      }
    }
  }

  private routeMessage(sender: ClientConnection, msg: PlugaMessage): void {
    const jobId = extractJobId(msg);
    sender.lastActiveAt = Date.now();

    if (sender.type === 'panel') {
      if (msg.type === 'JOB_SUBMIT' && jobId) {
        this.jobOwners.set(jobId, sender);
      } else if (msg.type === 'JOB_CANCEL' && jobId) {
        this.jobOwners.delete(jobId);
      }

      const ext = this.getClient('extension');
      if (ext && ext.ws.readyState === WebSocket.OPEN) {
        this.send(ext, msg);
      } else {
        this.send(sender, {
          id: generateId('msg'),
          type: 'JOB_ERROR',
          timestamp: Date.now(),
          sender: 'bridge',
          jobId,
          error: {
            type: 'NETWORK_ERROR',
            message: 'Chrome Extension not connected. Open Chrome with Pluga extension loaded.',
          },
        });
      }
    } else if (sender.type === 'extension') {
      const owner = jobId ? this.jobOwners.get(jobId) : undefined;
      const panel =
        owner && owner.ws.readyState === WebSocket.OPEN && this.clients.has(owner.ws)
          ? owner
          : this.getClient('panel');
      if (panel && panel.ws.readyState === WebSocket.OPEN) {
        if (msg.type === 'JOB_RESULT') {
          this.log(
            'info',
            `Routed JOB_RESULT (${jobId || 'no-job'}) with ${msg.variants.length} variation(s) to Photoshop Panel`
          );
        }
        this.send(panel, msg);
      } else {
        this.log(
          'warn',
          `Cannot route ${msg.type}: Photoshop Panel is not connected (active clients: ${this.clients.size})`
        );
        this.send(sender, {
          id: generateId('msg'),
          type: 'JOB_ERROR',
          timestamp: Date.now(),
          sender: 'bridge',
          jobId,
          error: {
            type: 'NETWORK_ERROR',
            message: 'Photoshop Panel is not connected to Bridge. Open Photoshop with Pluga plugin loaded.',
          },
        });
      }
      if (jobId && (msg.type === 'JOB_RESULT' || msg.type === 'JOB_ERROR')) {
        this.jobOwners.delete(jobId);
      }
    }
  }

  private handleDisconnection(client: ClientConnection, code: number, reason: string): void {
    const wasTracked = this.clients.delete(client.ws);
    for (const [jobId, owner] of this.jobOwners) {
      if (owner === client) {
        this.jobOwners.delete(jobId);
      }
    }
    this.log('debug', `Client ${client.id} disconnected (${code}: ${reason})`);

    if (!wasTracked) {
      return;
    }

    if (client.type === 'extension') {
      this.log('warn', 'Chrome Extension socket closed');
      this.broadcastStatus();
    } else if (client.type === 'panel') {
      this.log('warn', 'Photoshop Panel socket closed');
      this.broadcastStatus();
    }
  }

  public getConnectionState(): ConnectionState {
    if (!this.isExtensionConnected) return 'waiting_browser';
    return 'connected';
  }

  private broadcastStatus(): void {
    const statusMsg: StatusUpdateMessage = {
      id: generateId('msg'),
      type: 'STATUS_UPDATE',
      timestamp: Date.now(),
      sender: 'bridge',
      state: this.getConnectionState(),
      extensionConnected: this.isExtensionConnected,
      panelConnected: this.isPanelConnected,
    };

    for (const [, client] of this.clients) {
      if (client.authenticated && client.ws.readyState === WebSocket.OPEN) {
        this.send(client, statusMsg);
      }
    }
  }

  private send(client: ClientConnection, msg: PlugaMessage): void {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify(msg));
    }
  }

  private getClient(type: 'panel' | 'extension'): ClientConnection | undefined {
    let best: ClientConnection | undefined;
    for (const [, client] of this.clients) {
      if (client.type === type && client.authenticated && client.ws.readyState === WebSocket.OPEN) {
        if (!best || client.lastActiveAt >= best.lastActiveAt) {
          best = client;
        }
      }
    }
    return best;
  }

  private isAllowedOrigin(origin: string): boolean {
    // Adobe Photoshop UXP Chromium WebViews serialize uxp:// and file:// origins as literal 'null'
    if (!origin || origin === 'null') return true;
    if (this.options.allowedOrigins.includes(origin)) return true;

    if (
      origin.startsWith('chrome-extension://') ||
      origin.startsWith('file://') ||
      origin === 'file:' ||
      origin.startsWith('plugin://') ||
      origin === 'plugin:' ||
      origin.startsWith('adobe-uxp://') ||
      origin.startsWith('uxp://') ||
      origin.startsWith('uxp-internal://')
    ) {
      return true;
    }

    if (origin.startsWith('http://') || origin.startsWith('https://')) {
      try {
        const parsed = new URL(origin);
        return (
          parsed.hostname === '127.0.0.1' ||
          parsed.hostname === 'localhost' ||
          parsed.hostname === '[::1]' ||
          parsed.hostname === '::1'
        );
      } catch {
        return false;
      }
    }

    return false;
  }

  private log(level: 'info' | 'warn' | 'error' | 'debug', msg: string): void {
    this.options.onLog(level, msg);
  }
}
