import React from 'react';
import ReactDOM from 'react-dom/client';
import { encodeUtf8Direct } from '@pluga/protocol';
import { App } from './App.js';
import { connectBridge, disconnectBridge } from './store/app.store.js';

function decodeUtf8Safe(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 128) {
      chunks.push(String.fromCharCode(b));
    } else if (b > 191 && b < 224) {
      chunks.push(String.fromCharCode(((b & 31) << 6) | (bytes[++i] & 63)));
    } else if (b > 223 && b < 240) {
      chunks.push(
        String.fromCharCode(((b & 15) << 12) | ((bytes[++i] & 63) << 6) | (bytes[++i] & 63))
      );
    } else {
      const code =
        (((b & 7) << 18) |
          ((bytes[++i] & 63) << 12) |
          ((bytes[++i] & 63) << 6) |
          (bytes[++i] & 63)) -
        0x10000;
      chunks.push(String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff)));
    }
  }
  return chunks.join('');
}

declare const require: ((moduleName: string) => unknown) | undefined;

interface PolyfillTarget {
  TextEncoder?: unknown;
  TextDecoder?: unknown;
  require?: (moduleName: string) => unknown;
}

if (typeof globalThis !== 'undefined') {
  const g = globalThis as unknown as PolyfillTarget;
  if (!g.TextEncoder) {
    g.TextEncoder = class {
      encode(str: string): Uint8Array {
        return encodeUtf8Direct(str);
      }
    };
  }
  if (!g.TextDecoder) {
    g.TextDecoder = class {
      decode(bytes: Uint8Array): string {
        return decodeUtf8Safe(bytes);
      }
    };
  }
  if (typeof window !== 'undefined') {
    const w = window as unknown as PolyfillTarget;
    if (!w.TextEncoder) w.TextEncoder = g.TextEncoder;
    if (!w.TextDecoder) w.TextDecoder = g.TextDecoder;
  }
}

let isMounted = false;
let reactRoot: ReactDOM.Root | null = null;
let mountRetries = 0;

function isElementNode(candidate: unknown): candidate is HTMLElement {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'nodeType' in candidate &&
    (candidate as { nodeType: unknown }).nodeType === 1
  );
}

function resolveMountContainer(targetRoot?: unknown): HTMLElement | null {
  if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => disconnectBridge());
}

if (typeof document !== 'undefined') {
    const docRoot = document.getElementById('root');
    if (isElementNode(docRoot)) {
      return docRoot;
    }
  }

  if (isElementNode(targetRoot)) {
    return targetRoot;
  }

  if (typeof targetRoot === 'object' && targetRoot !== null && 'node' in targetRoot) {
    const unwrapped = (targetRoot as { node?: unknown }).node;
    if (isElementNode(unwrapped)) {
      return unwrapped;
    }
  }

  return null;
}

function mountApp(targetRoot?: unknown): void {
  if (isMounted) return;
  try {
    const rootEl = resolveMountContainer(targetRoot);
    if (rootEl) {
      if (!reactRoot) {
        reactRoot = ReactDOM.createRoot(rootEl);
      }
      reactRoot.render(
        <React.StrictMode>
          <App />
        </React.StrictMode>
      );
      isMounted = true;
    } else if (mountRetries < 40) {
      mountRetries += 1;
      setTimeout(() => mountApp(targetRoot), 50);
    }
  } catch (err: unknown) {
    reactRoot = null;
    isMounted = false;
    console.error('[Pluga] Mount error:', err);
  }
}

function unmountApp(): void {
  if (reactRoot) {
    try {
      reactRoot.unmount();
    } catch {
      // Ignore unmount errors during host teardown
    }
    reactRoot = null;
  }
  isMounted = false;
}

interface UxpEntrypointsModule {
  entrypoints?: {
    setup?: (config: {
      plugin: { create: () => void; destroy: () => void };
      panels: Record<
        string,
        {
          create: (rootNode?: unknown) => void;
          show: (rootNode?: unknown) => void;
          destroy: () => void;
        }
      >;
    }) => void;
  };
}

function loadUxpEntrypoints(): UxpEntrypointsModule | null {
  try {
    if (typeof require === 'function') {
      return require('uxp') as UxpEntrypointsModule | null;
    }
    const w = typeof window !== 'undefined' ? (window as unknown as PolyfillTarget) : null;
    if (typeof w?.require === 'function') {
      return w.require('uxp') as UxpEntrypointsModule | null;
    }
  } catch {
    // Running outside Adobe UXP
  }
  return null;
}

try {
  const uxp = loadUxpEntrypoints();
  const setupFn = uxp?.entrypoints?.setup;

  if (typeof setupFn === 'function') {
    setupFn({
      plugin: {
        create() {},
        destroy() {
          disconnectBridge();
        },
      },
      panels: {
        'pluga.panel': {
          create(rootNode) {
            mountApp(rootNode);
            connectBridge();
          },
          show(rootNode) {
            mountApp(rootNode);
            connectBridge();
          },
          destroy() {
            disconnectBridge();
            unmountApp();
          },
        },
      },
    });
  }
} catch {
  // Ignore standalone non-UXP environment notice
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => disconnectBridge());
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => mountApp());
  } else {
    mountApp();
  }
}
