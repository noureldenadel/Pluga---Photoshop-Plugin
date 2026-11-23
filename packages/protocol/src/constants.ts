import type { AspectRatioType, StandardRatio } from './types.js';

export const DEFAULT_BRIDGE_PORT = 49274;
export const DEFAULT_BRIDGE_HOST = '127.0.0.1';
export const DEFAULT_BRIDGE_URL = `ws://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;
export const DEFAULT_BRIDGE_HTTP_URL = `http://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;

export const PROTOCOL_VERSION = '1.0.0';

export const BRIDGE_RECONNECT_MS = 3000;
export const BRIDGE_KEEPALIVE_MS = 15000;
export const BRIDGE_MAX_PAYLOAD_BYTES = 200 * 1024 * 1024;
export const MIN_IMAGE_BASE64_LENGTH = 50;

export const STORAGE_KEYS = {
  SETTINGS: 'pluga_settings',
  SESSION_TOKEN: 'pluga_session_token',
  MANUAL_SESSION: 'pluga_manual_session',
  AUTO_INTERCEPT: 'pluga_auto_intercept',
} as const;

export interface PlugaSettings {
  sourceDefault: 'visible' | 'activeLayer' | 'selectedLayers';
  contextDefault: 'none' | 'tight' | 'normal' | 'wide';
  ratioDefault: AspectRatioType;
  enabledRatios: StandardRatio[];
  bridgeUrl: string;
  insertAsSmartObject: boolean;
  exportAlphaMode: 'alpha' | 'white_matte';
}

export const DEFAULT_SETTINGS: PlugaSettings = {
  sourceDefault: 'visible',
  contextDefault: 'none',
  ratioDefault: 'auto',
  enabledRatios: ['1:1', '16:9', '4:3', '3:4', '9:16', '21:9', '3:2', '2:3', '4:5', '5:4'],
  bridgeUrl: DEFAULT_BRIDGE_URL,
  insertAsSmartObject: true,
  exportAlphaMode: 'alpha',
};
