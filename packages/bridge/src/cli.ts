#!/usr/bin/env node

import { PlugaBridgeServer } from './server.js';
import { DEFAULT_BRIDGE_PORT, DEFAULT_BRIDGE_HOST } from '@pluga/protocol';

const port = process.env.PLUGA_BRIDGE_PORT
  ? parseInt(process.env.PLUGA_BRIDGE_PORT, 10)
  : DEFAULT_BRIDGE_PORT;

const host = process.env.PLUGA_BRIDGE_HOST || DEFAULT_BRIDGE_HOST;

console.log('--------------------------------------------------');
console.log('   Pluga — Local WebSocket Bridge');
console.log('   Photoshop Manual Studio Chrome Connector');
console.log('--------------------------------------------------');

const server = new PlugaBridgeServer({ port, host });

async function run(): Promise<void> {
  try {
    await server.start();
    console.log(`[Bridge:INFO] Bridge is running on ws://${host}:${port}`);
    console.log(`[Bridge:INFO] Health check available at http://${host}:${port}/health`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[Bridge:FATAL] Failed to start server: ${message}`);
    process.exit(1);
  }
}

const shutdown = async (): Promise<void> => {
  console.log('\n[Bridge:INFO] Shutting down Pluga Bridge...');
  await server.stop();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

void run();
