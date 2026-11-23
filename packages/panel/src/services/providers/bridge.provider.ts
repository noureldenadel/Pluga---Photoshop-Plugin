import {
  BRIDGE_RECONNECT_MS,
  chunkPayload,
  DEFAULT_BRIDGE_URL,
  generateId,
  PROTOCOL_VERSION,
  STORAGE_KEYS,
  type ConnectionState,
  type Job,
  type JobResultVariant,
  type JobSubmitMessage,
  type PlugaMessage,
  type ReferenceLayer,
} from '@pluga/protocol';
import type {
  IPlugaProvider,
  ProviderErrorCallback,
  ProviderProgressCallback,
  ProviderResultCallback,
  ProviderStatusCallback,
} from './provider.interface.js';

const MAX_WS_BUFFERED_BYTES = 2 * 1024 * 1024; // 2 MB backpressure watermark

function readSessionToken(): string | undefined {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(STORAGE_KEYS.SESSION_TOKEN) || undefined;
    }
  } catch {
    // Ignore storage access restrictions in headless environments
  }
  return undefined;
}

function saveSessionToken(token: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.SESSION_TOKEN, token);
    }
  } catch {
    // Ignore storage access restrictions
  }
}

export class ExtensionBridgeProvider implements IPlugaProvider {
  public name = 'ExtensionBridgeProvider (Live)';
  private wsUrl: string;
  private ws: WebSocket | null = null;
  private statusCallback: ProviderStatusCallback | null = null;
  private activeJobCallbacks: Map<
    string,
    {
      onProgress: ProviderProgressCallback;
      onResult: ProviderResultCallback;
      onError: ProviderErrorCallback;
    }
  > = new Map();

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private externalResultCallback: ((jobId: string, variants: JobResultVariant[]) => void) | null = null;

  constructor(wsUrl = DEFAULT_BRIDGE_URL) {
    this.wsUrl = wsUrl;
  }

  public onExternalResult(cb: (jobId: string, variants: JobResultVariant[]) => void): void {
    this.externalResultCallback = cb;
  }

  public setBridgeUrl(url: string): void {
    if (!url || url === this.wsUrl) return;
    this.wsUrl = url;
    this.disconnect();
    void this.connect();
  }

  public async testHttpHealth(): Promise<{
    ok: boolean;
    status?: number;
    data?: Record<string, unknown>;
    error?: string;
  }> {
    try {
      const httpUrl = this.wsUrl.replace(/^ws:/i, 'http:').replace(/^wss:/i, 'https:');
      const res = await fetch(`${httpUrl}/health`, { method: 'GET' });
      const data = (await res.json()) as Record<string, unknown>;
      const state = typeof data.state === 'string' ? (data.state as ConnectionState) : undefined;
      if (state) {
        this.statusCallback?.(state);
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: message };
    }
  }

  public async connect(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (typeof WebSocket === 'undefined') {
      return;
    }

    try {
      this.ws = new WebSocket(this.wsUrl);

      this.ws.onopen = () => {
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }

        this.send({
          id: generateId('msg'),
          type: 'PANEL_HELLO',
          timestamp: Date.now(),
          sender: 'panel',
          version: PROTOCOL_VERSION,
          sessionId: readSessionToken(),
        });
      };

      this.ws.onmessage = (event: MessageEvent<string>) => {
        try {
          const msg = JSON.parse(String(event.data)) as PlugaMessage;
          this.handleIncomingMessage(msg);
        } catch (err: unknown) {
          console.warn('[BridgeProvider] Error parsing message:', err);
        }
      };

      this.ws.onclose = () => {
        this.statusCallback?.('bridge_offline', undefined, 'WebSocket disconnected');
        this.scheduleReconnect();
      };

      this.ws.onerror = () => {
        this.statusCallback?.('bridge_offline', undefined, 'Connection failed');
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.statusCallback?.('bridge_offline', undefined, message);
      this.scheduleReconnect();
    }
  }

  public disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore already-closed socket errors
      }
      this.ws = null;
    }
  }

  public onStatusChange(cb: ProviderStatusCallback): void {
    this.statusCallback = cb;
  }

  public send(msg: PlugaMessage): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  private async waitForSocketDrain(): Promise<void> {
    while (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      this.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES
    ) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }

  private handleIncomingMessage(msg: PlugaMessage): void {
    switch (msg.type) {
      case 'PING': {
        this.send({
          id: generateId('pong'),
          type: 'PONG',
          timestamp: Date.now(),
          sender: 'panel',
        });
        break;
      }

      case 'PAIRING_OFFER': {
        this.statusCallback?.('waiting_browser', msg.pairingCode);
        break;
      }

      case 'PAIRING_SUCCESS': {
        saveSessionToken(msg.sessionToken);
        break;
      }

      case 'STATUS_UPDATE': {
        this.statusCallback?.(msg.state, undefined, msg.details);
        break;
      }

      case 'JOB_PROGRESS': {
        const cbs = this.activeJobCallbacks.get(msg.jobId);
        if (cbs) {
          cbs.onProgress(msg.stage, msg.progressPercent, msg.message);
        }
        break;
      }

      case 'JOB_RESULT': {
        const variants: JobResultVariant[] = (msg.variants || []).map((v, i) => ({
          mediaId: v.mediaId,
          previewBase64: v.previewBase64,
          variantIndex: i,
          tileIndex: v.tileIndex,
          width: v.width,
          height: v.height,
        }));

        const cbs = this.activeJobCallbacks.get(msg.jobId);
        if (cbs) {
          this.activeJobCallbacks.delete(msg.jobId);
          cbs.onResult(variants);
        } else {
          this.externalResultCallback?.(msg.jobId, variants);
        }
        break;
      }

      case 'JOB_ERROR': {
        const cbs = this.activeJobCallbacks.get(msg.jobId);
        if (cbs) {
          this.activeJobCallbacks.delete(msg.jobId);
          cbs.onError(msg.error);
        }
        break;
      }
    }
  }

  public async submitJob(
    job: Job,
    inputBase64: string,
    onProgress: ProviderProgressCallback,
    onResult: ProviderResultCallback,
    onError: ProviderErrorCallback
  ): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      onError({
        type: 'NETWORK_ERROR',
        message: 'Bridge offline. Check connection in settings.',
      });
      return;
    }

    this.activeJobCallbacks.set(job.id, { onProgress, onResult, onError });

    try {
      const hasInput = Boolean(inputBase64 && inputBase64.length > 0);
      const references = Array.isArray(job.references) ? job.references : [];
      const referenceCount = references.length;

      // Strip heavy base64 strings from JOB_SUBMIT metadata so references are only streamed once via JOB_CHUNK
      const lightweightReferences: ReferenceLayer[] = references.map((ref, idx) => {
        if (typeof ref === 'string') {
          return {
            id: `ref_${idx}`,
            layerName: `Reference ${idx + 1}`,
            base64: '',
            order: idx + 1,
          };
        }
        return {
          id: ref.id,
          layerId: ref.layerId,
          layerName: ref.layerName,
          base64: '',
          order: ref.order,
          ratio: ref.ratio,
        };
      });

      const submitMsg: JobSubmitMessage = {
        id: generateId('msg'),
        type: 'JOB_SUBMIT',
        timestamp: Date.now(),
        sender: 'panel',
        jobId: job.id,
        job: {
          ...job,
          references: lightweightReferences,
        },
        hasInputChunked: hasInput,
        referenceCount,
      };

      this.send(submitMsg);
      onProgress('uploading', 5, 'Sending to Chrome Side Panel...');

      if (hasInput) {
        const inputChunks = await chunkPayload(inputBase64, { resourceType: 'input' });
        for (let i = 0; i < inputChunks.length; i++) {
          await this.waitForSocketDrain();
          this.send({
            id: generateId('chunk'),
            type: 'JOB_CHUNK',
            timestamp: Date.now(),
            sender: 'panel',
            jobId: job.id,
            payload: inputChunks[i],
          });
          onProgress(
            'uploading',
            5 + Math.round(((i + 1) / inputChunks.length) * 25),
            'Uploading selection crop...'
          );
        }
      }

      if (referenceCount > 0) {
        for (let refIdx = 0; refIdx < referenceCount; refIdx++) {
          const ref = references[refIdx];
          const rawBase64 = typeof ref === 'string' ? ref : ref.base64;
          if (rawBase64 && rawBase64.length > 0) {
            const refChunks = await chunkPayload(rawBase64, {
              resourceType: 'reference',
              resourceIndex: refIdx,
            });
            for (let c = 0; c < refChunks.length; c++) {
              await this.waitForSocketDrain();
              this.send({
                id: generateId('chunk'),
                type: 'JOB_CHUNK',
                timestamp: Date.now(),
                sender: 'panel',
                jobId: job.id,
                payload: refChunks[c],
              });
            }
          }
        }
      }

      onProgress('generating', 50, 'Ready in Chrome Side Panel.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      onError({
        type: 'UNKNOWN',
        message: `Failed to stream job payload: ${message}`,
      });
      this.activeJobCallbacks.delete(job.id);
    }
  }

  public cancelJob(jobId: string): void {
    this.send({
      id: generateId('msg'),
      type: 'JOB_CANCEL',
      timestamp: Date.now(),
      sender: 'panel',
      jobId,
    });
    this.activeJobCallbacks.delete(jobId);
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, BRIDGE_RECONNECT_MS);
  }
}
