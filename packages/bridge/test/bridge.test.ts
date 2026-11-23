import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PlugaBridgeServer } from '../src/server.js';
import WebSocket from 'ws';

describe('Pluga Bridge Tests', () => {
  const TEST_PORT = 49298;
  let server: PlugaBridgeServer;

  beforeAll(async () => {
    server = new PlugaBridgeServer({ port: TEST_PORT });
    await server.start();
  });

  afterAll(async () => {
    await server.stop();
  });

  it('responds with online status on /health without leaking pairingCode', async () => {
    const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.status).toBe('online');
    expect(data.bridge).toBe('Pluga Local Bridge');
    expect(data.pairingCode).toBeUndefined();
  });

  it('allows client to connect over WebSocket and ping', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', (err) => reject(err));
    });

    const pongReceived = new Promise<boolean>((resolve) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string };
        if (msg.type === 'PONG') {
          resolve(true);
        }
      });
    });

    ws.send(
      JSON.stringify({
        id: 'test_ping',
        type: 'PING',
        timestamp: Date.now(),
        sender: 'panel',
      })
    );

    const result = await pongReceived;
    expect(result).toBe(true);

    ws.close();
  });

  it('allows Photoshop UXP client to connect with file://, uxp://, and serialized null origins', async () => {
    for (const origin of ['file://', 'uxp://uxp-internal', 'adobe-uxp://com.pluga.photoshop', 'null']) {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`, { origin });
      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => resolve());
        ws.on('error', (err) => reject(err));
      });
      expect(ws.readyState).toBe(WebSocket.OPEN);
      ws.close();
    }

    const healthRes = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
      headers: { Origin: 'null' },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('access-control-allow-origin')).toBe('null');
  });

  it('always sends PAIRING_SUCCESS on PANEL_HELLO initial and session reconnect', async () => {
    const connectPanel = async (sessionId?: string): Promise<string> => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`, { origin: 'null' });
      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => resolve());
        ws.on('error', (err) => reject(err));
      });

      const tokenPromise = new Promise<string>((resolve) => {
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; sessionToken?: string };
          if (msg.type === 'PAIRING_SUCCESS' && msg.sessionToken) {
            resolve(msg.sessionToken);
          }
        });
      });

      ws.send(
        JSON.stringify({
          id: 'hello_test',
          type: 'PANEL_HELLO',
          timestamp: Date.now(),
          sender: 'panel',
          version: '1.0.0',
          sessionId,
        })
      );

      const token = await tokenPromise;
      ws.close();
      return token;
    };

    const firstToken = await connectPanel();
    expect(firstToken).toBeTruthy();

    const reconnectToken = await connectPanel(firstToken);
    expect(reconnectToken).toBe(firstToken);
  });

  it('rejects connections from untrusted or spoofed web origins', async () => {
    const badOrigins = [
      'https://malicious-site.com',
      'https://evil-adobe-cdn.com',
      'https://my-photoshop-spoof.org',
      'http://localhost.evil.com',
    ];

    for (const origin of badOrigins) {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`, { origin });
      const errorCaught = await new Promise<boolean>((resolve) => {
        ws.on('error', () => resolve(true));
        ws.on('open', () => resolve(false));
      });
      expect(errorCaught).toBe(true);
    }
  });
});
