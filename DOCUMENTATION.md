# Pluga — Complete Product Guide & User Manual

> **"Plug Photoshop directly into any browser AI studio."**

Pluga bridges **Adobe Photoshop** and **Google Chrome** so you can use any AI image generator on the web without exporting temporary PNGs, juggling your Downloads folder, or risking anti-bot bans. Type prompts natively on your favorite platform while Pluga handles canvas cropping, reference packaging, 1K canvas tiling, zero-disk download capture, and non-destructive Photoshop compositing.

---

## Table of Contents
1. [Core Strengths & Feature Highlights](#1-core-strengths--feature-highlights)
2. [Installation & Setup Guide](#2-installation--setup-guide)
3. [Inpaint Workflow Guide](#3-inpaint-workflow-guide)
4. [Tiled Upscale Workflow Guide](#4-tiled-upscale-workflow-guide)
5. [Chrome Side Panel & Extension Popup](#5-chrome-side-panel--extension-popup)
6. [Settings & Platform Aspect Ratios](#6-settings--platform-aspect-ratios)
7. [Troubleshooting & Commands](#7-troubleshooting--commands)
8. [Technical Documentation Index](#8-technical-documentation-index)

---

## 1. Core Strengths & Feature Highlights

- **Universal Compatibility**: Works alongside Midjourney Web, ComfyUI, Civitai, Leonardo, Ideogram, Recraft, Krea, FLUX interfaces, or any custom web UI.
- **Anti-Bot Safe by Design**: Pluga never injects content scripts into external websites and never simulates clicks or typing. All transfers live inside Chrome's isolated Side Panel (`chrome.sidePanel`).
- **Zero-Dialog, Zero-Disk Interception**: When an active session is running with **Auto-intercept** on, clicking Download on any generated image captures the image bytes directly in memory and cancels Chrome's file download before an OS "Save As" dialog or disk file is created.
- **Non-Destructive Photoshop Placement**: Inpaint results land masked to your exact marquee selection with adjustable **Feather** and **Compare (`Hold O`)** inspection.
- **Smart 1K Canvas Upscaling**: Automatically divides large canvases into `1120×1120px` overlapping blocks (or a custom grid up to `6×6`) and stitches returned tiles back together with feathered seams.

---

## 2. Installation & Setup Guide

### Step 1: Requirements
- **Node.js 18+** & **npm**
- **Google Chrome** (v120 or newer)
- **Adobe Photoshop** (v24.0.0 / 2023 or newer)
- **Adobe UXP Developer Tool (UDT)**

### Step 2: Build the Workspace
```bash
npm install
npm run build
```

### Step 3: Start the Local Bridge
Run the local relay server (`127.0.0.1:49274`) using either:
- Double-clicking [`start-bridge.bat`](start-bridge.bat) on Windows, or
- Running `npm run start:bridge` in your terminal.

### Step 4: Load Pluga into Chrome
1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** in the upper-right corner.
3. Click **Load unpacked** and choose `packages/extension/dist`.
4. After future rebuilds, click **Reload** on the Pluga card here.

### Step 5: Load Pluga into Photoshop
1. Open **Adobe UXP Developer Tool (UDT)**.
2. Click **Add Plugin** and select [`packages/panel/manifest.json`](packages/panel/manifest.json).
3. Select **Pluga** and click **Load** (or **Reload** after updates).
4. In Photoshop, open **Plugins > Pluga**.

---

## 3. Inpaint Workflow Guide

### Choosing What to Export (`Target`)
- **Visible Layers**: Captures the flattened composite of all visible layers inside your padded crop box.
- **Active Layer**: Isolates and exports only the currently highlighted layer (handles layer groups cleanly).
- **Selected Only**: Exports all currently selected layers together while keeping unselected layers excluded.

### Adding Reference Layers (`References`)
- Click **Add layer** to attach any active Photoshop layer as a companion image (`#1`, `#2`, ...) alongside your main crop—ideal for style references, character sheets, outfits, or object inserts.

### Framing & Options (`Aspect Ratio`, `Options`)
- **Aspect Ratio**: Pick `Auto` (automatically picks the closest enabled ratio to your selection + context) or force a specific enabled ratio. Customize active ratios in **Settings**.
- **Options (`Context` & `Mask`)**: Expand the **Options** accordion to adjust surrounding canvas context (`None` `0%`, `Tight` `15%`, `Normal` `30%`, `Wide` `50%`), mask edge feathering (`0–50px`, updates live on active result layers), and boundary expansion (`-50` to `+50px`).

### Reviewing Variations in Photoshop
1. Click **Send inpaint** in Photoshop. Chrome's Side Panel opens automatically with your Selection Crop and Reference ingredients ready to drag or copy.
2. Generate on your browser studio and download (or drop/browse) your variations into Chrome's Side Panel, then click **Send (N)**.
3. Inside Photoshop's **Results** drawer:
   - **Click any thumbnail** to preview that variation live on canvas and mark it for acceptance. Click the **already-focused** thumbnail (or its **corner checkbox**) to exclude it.
   - Use **Select all** / **Clear** for batch control, or press keys **`1`–`9`** for quick variant switching.
   - Hold **Compare** (or hold **`O`** on the keyboard) to temporarily hide generated layers and inspect the original artwork underneath.
   - Click **Accept (N)** to keep all checked layers and clean up unselected ones, or **Discard** (with 1-click **Undo**) to remove them.

---

## 4. Tiled Upscale Workflow Guide

Switch to the **Upscale** tab to upscale full high-resolution canvases piece by piece without losing local detail:

1. **Source**: Choose **Visible Layers**, **Active Layer**, or **Selected Only**. Always exports the full document canvas (active marquee selections are ignored).
2. **Grid Mode**:
   - **Auto 1K**: Slices your canvas into fixed `1120×1120px` blocks stepping with overlap. If an edge block would be smaller than `1120px`, Pluga shifts it inward so it borrows neighbouring pixels and stays a full `1120×1120px`. Canvases smaller than `1120px` export as 1 tile.
   - **Custom**: Set **Cols × Rows** (`1` to `6` each) with interior edge overlap.
3. **Output**:
   - **New doc**: Automatically detects the upscale multiplier (`returned width / tile width`), creates a larger document matching the source document's bit depth (`8`/`16`/`32-bit`) and resolution, and places tiles `1:1`.
   - **Current canvas**: Places returned tiles aligned inside the active document bounds (as Smart Objects when enabled in Settings).
4. **Seam Blend**:
   - **Overlap**: `Tight` (`10%`), `Normal` (`15%`), or `Wide` (`25%`).
   - **Feather**: Edge blend ramp width (`0–200px`, capped cleanly to each overlap band). Outer canvas borders stay crisp and combined interior seam opacity stays solid (`100%`).
5. **Upscaling in Chrome**:
   - Click **Send tiles** to open the **Tiles** matrix in Chrome.
   - Click, **Copy**, or **drag** any tile to arm it, feed it to your AI upscaler, and download the result. Each intercepted download drops directly into the armed tile and automatically advances to the next empty tile.
   - You can also drag a file straight onto a specific tile cell, click **Clear** on a tile to revert it, or click **Stitch (done/total)** with only a **partial** subset of tiles finished (untouched tiles keep your original pixels in Current canvas mode).

---

## 5. Chrome Side Panel & Extension Popup

### Side Panel (`Alt + Shift + S`)
- **Ingredients**: Hover any crop or reference card to **Copy** a PNG bitmap directly to your clipboard (`Ctrl+V` into any web app) or drag the card directly into browser upload zones.
- **Auto-intercept Switch**: Toggle real-time `chrome.downloads` capture on or off at any time (`Auto-intercept` / `Paused`).
- **Manual Dropzone & File Picker**: Drag files from disk or web pages onto the dropzone, or click **browse** to queue variations manually.

### Toolbar Popup
- Displays live connection status to the Local Bridge (`127.0.0.1:49274`).
- Click **Reconnect** to re-establish WebSocket pairing and run a `/health` probe.
- Toggle **Panel on all pages** (`OFF` by default) to choose whether the Side Panel opens only on the tab(s) where you explicitly open it (staying hidden on other tabs) or runs across all tabs in the window.
- Click **Open panel** (`Alt+Shift+S`) or **New session** to start capturing images without first triggering a job from Photoshop.

---

## 6. Settings & Platform Aspect Ratios

Click the gear icon in Photoshop's header to configure persistent settings (`localStorage`):
- **Bridge**: Displays connection status (`Connected`, `Waiting Chrome`, or `Offline`) and **Reconnect** action.
- **Export Background**: Choose **Alpha** (transparent PNG) or **White matte** (flatten transparency over white before sending to studios that handle alpha poorly).
- **32-Bit Export**: Choose **Standard** (`0.0–1.0` linear → sRGB clamp, matching Photoshop's 0-exposure shadows/midtones for seamless blending on return) or **Tone-map** (hue-preserving highlight roll-off above `0.8` linear so bright HDR detail stays visible to the AI).
- **Export 16-bit PNG**: Opt-in toggle (`OFF` by default) to export true 16-bit sRGB PNGs from 16-bit and 32-bit Photoshop documents for local studios (such as ComfyUI) that preserve 16-bit precision. When `OFF`, 16-bit Photoshop documents automatically export color-managed 8-bit sRGB PNGs (the active mode displays in the panel banner, and **Copy** in Chrome's Side Panel falls back to 8-bit if the clipboard rejects 16-bit PNGs while drag-and-drop and Download preserve 16-bit).
- **Insert as Smart Objects**: Toggle whether placed Photoshop layers remain non-destructive Smart Objects or rasterized pixel layers.
- **Aspect Ratios (`N/14`)**: Toggle any subset of **`1:1`**, **`16:9`**, **`4:3`**, **`3:4`**, **`9:16`**, **`21:9`**, **`3:2`**, **`2:3`**, **`4:5`**, **`5:4`**, **`4:1`**, **`1:4`**, **`8:1`**, **`1:8`** (minimum 1 active; click **All** to re-enable all 14). Only active ratios appear in the **Inpaint** tab and participate in `Auto` selection—ideal for AI generators that only support specific ratios.

---

## 7. Troubleshooting & Commands

| Issue | Solution |
| :--- | :--- |
| Panel says **Offline** | Start the bridge via [`start-bridge.bat`](start-bridge.bat) or `npm run start:bridge`. |
| Panel says **Waiting Chrome** | Ensure Chrome is open with the Pluga extension enabled, or click **Reconnect** in the Extension Popup. |
| Chrome still asks **"Where to save"** after updating | Reload the unpacked extension in `chrome://extensions` so Chrome runs the updated service worker (`background.js`), and verify **Auto-intercept** is enabled in an active session. |
| Panel UI looks unstyled after editing code | Run `npm run build` cleanly and reload Pluga in **Adobe UXP Developer Tool**. |

### Useful Scripts
```bash
npm run build         # Typecheck & build all 4 packages
npm test              # Run all 4 Vitest suites (protocol, bridge, extension, panel)
npm run start:bridge  # Launch the local bridge on ws://127.0.0.1:49274
npm run clean         # Remove build artifacts (dist/, assets/, *.tsbuildinfo)
```

---

## 8. Technical Documentation Index

Technical internals live in `docs/`:
- **[Architecture & Package Internals](docs/ARCHITECTURE.md)** — Repository layout, protocol math, Chrome MV3 download interception, UXP CSS/IIFE constraints, and `photoshop.service.ts` modal lifecycle.
- **[Bridge & Security Protocol](docs/PROTOCOL.md)** — Loopback origin allowlisting, pairing tokens, backpressure limits, and `JOB_SUBMIT`/`JOB_CHUNK` schema.
