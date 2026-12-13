# Pluga Architecture & Package Internals

Technical reference for the Pluga monorepo (`pluga-monorepo`), covering workspace boundaries, build constraints, Photoshop UXP integration, and the Chrome Extension MV3 pipeline.

For installation, user workflows, and troubleshooting, see [README.md](../README.md) and [DOCUMENTATION.md](../DOCUMENTATION.md). For WebSocket wire schemas and chunking specifications, see [PROTOCOL.md](PROTOCOL.md).

---

## 1. Repository Layout

```text
Pluga/
├── README.md                  # Product overview & Quick Start installation/run guide
├── DOCUMENTATION.md           # Full User Manual (Inpaint, Upscale, Side Panel, Settings)
├── start-bridge.bat           # Windows 1-click bridge launcher
├── package.json               # npm workspaces root (build, clean, test, start:bridge)
├── docs/
│   ├── ARCHITECTURE.md        # Package internals, UXP & MV3 technical architecture
│   └── PROTOCOL.md            # WebSocket message schema, origin security & chunking
└── packages/
    ├── protocol/              # @pluga/protocol — shared types, geometry, tiling, PNG & SHA-256
    ├── bridge/                # @pluga/bridge   — localhost WebSocket & HTTP broker
    ├── extension/             # @pluga/extension — Chrome MV3 Side Panel, Popup & Service Worker
    └── panel/                 # @pluga/panel     — Adobe Photoshop UXP plugin (React + Zustand)
```

---

## 2. Package Breakdown

### 2.1 `@pluga/protocol` (`packages/protocol`)
Zero-dependency shared library compiled with `tsc`:
- **Types & Constants** ([`src/types.ts`](../packages/protocol/src/types.ts), [`src/constants.ts`](../packages/protocol/src/constants.ts)):
  - Defines `Job`, `JobMode` (`'inpaint' | 'upscale'`), `AspectRatioType`, `StandardRatio`, `SourceType`, `ContextPreset`, `PlugaSettings`, `DEFAULT_SETTINGS`, `STORAGE_KEYS`, and `PlugaMessage`.
- **Inpaint Geometry** ([`src/geometry.ts`](../packages/protocol/src/geometry.ts)):
  - Context padding presets: `none` (`0%`), `tight` (`15%`), `normal` (`30%`), `wide` (`50%`) with `MIN_PADDING_PX = 64` and `MAX_INPUT_DIMENSION = 2048`.
  - `findClosestRatio` and `calculateCropBounds` match against the user's active `allowedRatios` (defaulting to the 14 `STANDARD_RATIOS`).
  - `generateLayerName(variantIndex)` outputs clean layer names (`Pluga Inpaint 1`, `Pluga Inpaint 2`, ...).
- **Tiled Upscale Math** ([`src/upscale.ts`](../packages/protocol/src/upscale.ts)):
  - `UPSCALE_AUTO_TILE_SIZE = 1120`, `UPSCALE_MAX_GRID = 6`, and overlap presets (`tight`: `0.1`, `normal`: `0.15`, `wide`: `0.25`).
  - `autoSpans`: steps by `tile - overlap` and shifts the final tile inward so edge tiles keep full `1120×1120` dimensions (falling back to single-tile mode when the canvas dimension is smaller than `1120px`).
  - `customSpans`: splits `1..6` columns/rows cleanly with half-overlap padding on interior seams.
  - `getTileSeamEdges`: computes feather ramp widths per edge (`0` on canvas borders, ramping only toward earlier index neighbours and unreturned neighbours so stacked alpha never dips below `1.0`).
- **UXP-Compatible PNG, Bit-Depth & Binary Codec** ([`src/png.ts`](../packages/protocol/src/png.ts)):
  - Pure-TypeScript zlib/PNG encoder (`encodeRgbaToPngBase64` for 8-bit and `encodeRgba16ToPngBase64` for big-endian 16-bit RGBA, both emitting an `sRGB` chunk) using chunked Adler-32 (`NMAX = 5552`) and 8KB chunked Base64 helpers (`bytesToBase64`, `base64ToBytes`, `ensurePngDataUrl`) so raw pixel buffers encode reliably inside Adobe UXP without HTML5 canvas dependencies.
  - Pure pixel normalization & HDR transfer helpers (`normalizeToRgba8`, `normalizePhotoshop16ToRgba16` for Photoshop's `0..32768` range, `convertFloat32ToRgba8`/`16` for `standard` and C1 shoulder `tonemap` curves) plus `detectImageExtension` (`jpg`, `png`, `webp`, `gif`, `tif`, `exr`, `avif`).
- **Chunking & Integrity** ([`src/chunker.ts`](../packages/protocol/src/chunker.ts), [`src/crypto.ts`](../packages/protocol/src/crypto.ts)):
  - `chunkPayload` splits large images into `512 KB` (`DEFAULT_CHUNK_SIZE`) chunks with per-chunk and full-payload SHA-256 verification, using Web Crypto `crypto.subtle.digest` with deterministic synchronous fallback `sha256Sync`.

### 2.2 `@pluga/bridge` (`packages/bridge`)
Local Node.js WebSocket and HTTP broker (`PlugaBridgeServer` in [`src/server.ts`](../packages/bridge/src/server.ts)):
- Binds strictly to `127.0.0.1:49274` (`PLUGA_BRIDGE_HOST` / `PLUGA_BRIDGE_PORT` env overrides supported in [`src/cli.ts`](../packages/bridge/src/cli.ts)).
- Tracks at most one active `panel` socket and one `extension` socket (`pruneSupersededClients`), broadcasting `STATUS_UPDATE` transitions and running `PING`/`PONG` keepalives (`15000ms`).
- Exposes `GET /health` and `GET /status` telemetry (`panelConnected`, `extensionConnected`, `state`) without exposing pairing tokens.

### 2.3 `@pluga/extension` (`packages/extension`)
Chrome Manifest V3 extension compiled via `esbuild` ([`scripts/build.js`](../packages/extension/scripts/build.js)):
- **Anti-Bot Architecture** ([`src/manifest.json`](../packages/extension/src/manifest.json)):
  - Declares zero `content_scripts` and injects nothing into third-party websites.
  - Uses minimal permissions: `storage`, `unlimitedStorage`, `tabs`, `downloads`, `sidePanel`, `contextMenus`.
- **Background Service Worker** ([`src/background.ts`](../packages/extension/src/background.ts)):
  - Maintains a serialized incoming WebSocket queue (`wsMessageQueue`), reassembles `JOB_CHUNK` streams into `ManualSession` (`pluga_manual_session`), opens `chrome.sidePanel` (scoped to explicitly opened tabs by default, or window-wide when `pluga_side_panel_all_pages` is enabled), and synchronizes state via `chrome.storage.onChanged`.
  - **Zero-Disk Download Interception**:
    - Awaits `storageReady` inside `chrome.downloads.onDeterminingFilename` so MV3 cold service-worker wakeups never bypass active session checks.
    - Deduplicates across `onCreated` and `onDeterminingFilename` (`interceptedDownloadIds`) and inspects `mime`, `url`, `finalUrl`, and `filename` (`isImageDownload`).
    - Cancels and erases non-`blob:` downloads (`http`, `https`, `data`) immediately at `0ms` while fetching image bytes in memory; pauses `blob:` URLs, reads bytes into RAM, and immediately cancels/erases before releasing `suggest()`, preventing Chrome's OS "Save As" dialog and leaving zero files on disk.
- **Side Panel & Popup** ([`src/sidepanel/`](../packages/extension/src/sidepanel/), [`src/popup/`](../packages/extension/src/popup/)):
  - Side Panel renders ingredients (Selection Crop + Reference layers) or the interactive Upscale `Tiles` matrix (`renderTiles()`), synthesizes HTML5 `File` objects on `dragstart` (revoking temporary Blob URLs on `dragend`), and transcodes non-PNG images to `image/png` on an offscreen `<canvas>` for clipboard copy.
  - Popup provides bridge connectivity diagnostics, 1-click reconnect, a **Panel on all pages** scope toggle, Side Panel launcher, and freeform manual session creation.

### 2.4 `@pluga/panel` (`packages/panel`)
Adobe Photoshop UXP Plugin (`com.pluga.photoshop`, Manifest v5) built with React 18, Zustand, and Vite:
- **UXP Build Pipeline** ([`vite.config.ts`](../packages/panel/vite.config.ts)):
  - Emits an IIFE bundle (`PlugaApp`), strips external stylesheet `<link>` tags, validates `src/styles/index.css` brace/statement syntax via `validateUxpCss()` (preventing Photoshop's strict `torq` CSS engine from discarding styles), and inlines styles into `<style id="pluga-spectrum-styles">`.
  - Mirrors built assets (`assets/`, `dist/manifest.json`, `dist/icons/`) so both root `packages/panel/manifest.json` and packaged `packages/panel/dist/manifest.json` load identically in Adobe UXP Developer Tool.
- **UXP CSS Rules**:
  - 100% Flexbox layout (no CSS Grid, no CSS `gap` — uses explicit margins, e.g., `.sp-chips-grid` with `flex-wrap: wrap`).
  - `div`-based controls (`role="button"`) to avoid UXP native `<button>` style overrides.
- **Photoshop DOM & `batchPlay` Engine** ([`src/services/photoshop.service.ts`](../packages/panel/src/services/photoshop.service.ts)):
  - Subscribes to native notifications (`select`, `set`, `make`, `delete`, `crop`, `canvasSize`, `imageSize`) to keep selection dimensions live.
  - Supports `Visible Layers`, `Active Layer`, and `Selected Only` extraction (handling groups/multi-selection via temporary duplicate-and-merge inside deterministic `try/finally` blocks and restoring original layer selection).
  - Supports 8-bit, 16-bit, and 32-bit HDR documents (`getDocumentColorInfo`, sRGB profile conversion, 1–4 component normalization, `standard`/`tonemap` linear-to-sRGB transfer, opt-in 16-bit PNG export, and matching bit depth/DPI when creating Upscale `New doc` canvases).
  - Decodes returned images via magic-byte detection (`JPEG`, `PNG`, `WebP`, `GIF`, `TIFF`, `OpenEXR`, `AVIF`), places them in `core.executeAsModal`, cleans up temporary UXP storage files in `finally`, disposes `PhotoshopImageData` buffers immediately, attaches pixel-accurate user masks, and stitches upscale tiles with feathered edge masks grouped into `Pluga Upscale CxR`.
