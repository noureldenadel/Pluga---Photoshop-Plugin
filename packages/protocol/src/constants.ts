import type { AspectRatioType, HdrExportMode, StandardRatio } from './types.js';
import { STANDARD_RATIOS } from './geometry.js';

export const DEFAULT_BRIDGE_PORT = 49274;
export const DEFAULT_BRIDGE_HOST = '127.0.0.1';
export const DEFAULT_BRIDGE_URL = `ws://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;
export const DEFAULT_BRIDGE_HTTP_URL = `http://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;

export const PROTOCOL_VERSION = '1.0.0';

export const BRIDGE_RECONNECT_MS = 3000;
export const BRIDGE_KEEPALIVE_MS = 15000;
export const BRIDGE_MAX_PAYLOAD_BYTES = 200 * 1024 * 1024;
export const MIN_IMAGE_BASE64_LENGTH = 50;

export const SUPPORTED_IMAGE_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.tiff',
  '.tif',
  '.avif',
  '.jfif',
  '.exr',
  '.hdr',
] as const;

export const STORAGE_KEYS = {
  SETTINGS: 'pluga_settings',
  SESSION_TOKEN: 'pluga_session_token',
  MANUAL_SESSION: 'pluga_manual_session',
  AUTO_INTERCEPT: 'pluga_auto_intercept',
  SIDE_PANEL_ALL_PAGES: 'pluga_side_panel_all_pages',
  SIDE_PANEL_TAB_IDS: 'pluga_side_panel_tab_ids',
} as const;

export interface PlugaSettings {
  sourceDefault: 'visible' | 'activeLayer' | 'selectedLayers';
  contextDefault: 'none' | 'tight' | 'normal' | 'wide';
  ratioDefault: AspectRatioType;
  enabledRatios: StandardRatio[];
  bridgeUrl: string;
  insertAsSmartObject: boolean;
  exportAlphaMode: 'alpha' | 'white_matte';
  hdrExportMode: HdrExportMode;
  export16BitPng: boolean;
}

export const DEFAULT_SETTINGS: PlugaSettings = {
  sourceDefault: 'visible',
  contextDefault: 'none',
  ratioDefault: 'auto',
  enabledRatios: [...STANDARD_RATIOS],
  bridgeUrl: DEFAULT_BRIDGE_URL,
  insertAsSmartObject: true,
  exportAlphaMode: 'alpha',
  hdrExportMode: 'standard',
  export16BitPng: false,
};
