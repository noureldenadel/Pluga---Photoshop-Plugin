<div align="center">

<img src="packages/panel/icons/pluga-logo.svg" alt="Pluga Logo" width="76" height="76" />

# Pluga

**Plug Adobe Photoshop directly into any AI studio in Chrome.**  
*Zero temporary PNGs. Zero DOM injection. Zero "Save As" popups. Full creative control.*

[![Photoshop UXP](https://img.shields.io/badge/Adobe_Photoshop-UXP_v24+-31A8FF?style=for-the-badge&logo=adobephotoshop&logoColor=white)](DOCUMENTATION.md)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest_V3-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](DOCUMENTATION.md)
[![Node.js](https://img.shields.io/badge/Node.js-18+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](#quick-start)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](docs/ARCHITECTURE.md)

[Quick Start](#quick-start) • [How It Works](#workflow-architecture) • [User Manual](DOCUMENTATION.md) • [Architecture](docs/ARCHITECTURE.md) • [Protocol](docs/PROTOCOL.md)

</div>

---

## Why Creators Use Pluga

Most AI integrations either lock you into one API or try to hijack websites with fragile DOM automation scripts that trigger Cloudflare Turnstile and anti-bot bans. **Pluga takes the opposite path**: your browser stays 100% yours, while Photoshop gains a zero-latency pipeline straight into any web AI generator.

| Feature | What It Does for You |
| :--- | :--- |
| **Universal Web Studio Support** | Works side by side with Midjourney Web, ComfyUI, Civitai, Leonardo, Ideogram, Recraft, Krea, FLUX, or any local UI—type prompts directly on the platform you love. |
| **100% Anti-Bot Immunity** | Zero content scripts, zero DOM injection, zero synthetic clicks or typing. Pluga operates strictly inside Chrome's native **Side Panel (`chrome.sidePanel`)**. |
| **Zero-Disk Download Interception** | Click **Download** on any generated image—Pluga captures the image in memory, suppresses Chrome's OS **"Save As"** dialog, and leaves zero clutter in your `Downloads` folder. |
| **Precision Inpaint & References** | Export **Visible Layers**, **Active Layer**, or **Selected Only** with extra **Reference Layers**, context padding (`None` / `Tight` / `Normal` / `Wide`), live mask feathering, `Hold O` before/after comparison, and full **8/16/32-bit** Photoshop color-managed round-trips. |
| **Custom Platform Aspect Ratios** | Activate only the ratios your AI tool supports (`1:1`, `16:9`, `4:3`, `3:4`, `9:16`, `21:9`, `3:2`, `2:3`, `4:5`, `5:4`, `4:1`, `1:4`, `8:1`, `1:8`) in Settings so `Auto` ratio matching always hits valid dimensions. |
| **1K Tiled Canvas Upscaler** | Split full high-res canvases into overlapping `1120×1120px` (`Auto 1K`) or `Custom` (`1×1`–`6×6`) grids, upscale any subset of tiles in Chrome, and stitch them back with seamless feathered edges. |

---

## Workflow Architecture

```mermaid
flowchart LR
    PS["Photoshop UXP Panel<br/>(Inpaint / References / 1K Tiles)"] -->|"ws://127.0.0.1:49274<br/>512 KB SHA-256 Chunks"| BR["Pluga Local Bridge<br/>(Loopback Relay)"]
    BR -->|"Chrome Extension<br/>Zero DOM Injection"| SP["Chrome Side Panel<br/>(Drag, PNG Copy & Intercept)"]
    SP -.->|"1. Drag or Paste Image"| WEB["Any Web AI Studio<br/>(Midjourney, ComfyUI, Krea...)"]
    WEB -.->|"2. Click Download<br/>(Captured in RAM)"| SP
    SP -->|"3. Masked Layers or<br/>Feathered Tile Stitch"| BR
    BR -->|"Non-Destructive<br/>Smart Objects / Masks"| PS
```

---

## Quick Start

### 1. Prerequisites
- **Node.js 18+** & **npm**
- **Google Chrome** (v120+)
- **Adobe Photoshop** (v24.0.0 / 2023 or later)
- **Adobe UXP Developer Tool (UDT)**

### 2. Install & Build
```bash
npm install
npm run build
```

### 3. Start the Local Bridge
Keep the local WebSocket broker (`ws://127.0.0.1:49274`) running while using Pluga:

- **Windows (1-click):** Double-click [`start-bridge.bat`](start-bridge.bat)
- **Terminal:**
  ```bash
  npm run start:bridge
  ```

### 4. Load Chrome Extension & Photoshop Plugin

<table>
<tr>
<td width="50%" valign="top">

#### Chrome Extension
1. Open **`chrome://extensions`**.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and pick **`packages/extension/dist`**.
4. Pin **Pluga** or toggle the Side Panel anytime via **`Alt + Shift + S`**.

</td>
<td width="50%" valign="top">

#### Photoshop UXP Panel
1. Open **Adobe UXP Developer Tool (UDT)**.
2. Click **Add Plugin** and select **`packages/panel/manifest.json`**.
3. Select **Pluga** and click **Load**.
4. In Photoshop, open **Plugins > Pluga**.

</td>
</tr>
</table>

> [!TIP]
> After rebuilding (`npm run build`), click **Reload** in **`chrome://extensions`** and **Reload** in **Adobe UXP Developer Tool** so both run the latest bundle.

---

## Using Pluga in 4 Steps

1. **Frame in Photoshop** — Draw a marquee selection in **Inpaint** (with optional **Add layer** references and active aspect ratios) or switch to **Upscale** for full-canvas tiling.
2. **Send to Chrome** — Click **Send inpaint** or **Send tiles**. Chrome's Side Panel opens automatically beside your active tab.
3. **Create & Download** — Drag crops, references, or tiles straight from the Side Panel into your web generator (or click **Copy** for instant PNG clipboard paste), type your prompt on the platform, and click **Download**.
4. **Apply Back to Canvas** — Click **Send (N)** or **Stitch** in Chrome. Preview variants live on your canvas (`1`–`9`), hold **`O`** to compare original vs. result, and click **Accept (N)** or **Discard** (with 1-click **Undo**).

> [!IMPORTANT]
> **Inpaint vs. Upscale:** **Inpaint** crops around your marquee selection with configurable aspect ratios and non-destructive user masks. **Upscale** always operates on the full document canvas and stacks returned tiles with feathered interior seams (`New doc` or `Current canvas`).

---

## Project Layout & Documentation

```text
Pluga/
├── README.md                 # Product overview & Quick-Start installation
├── DOCUMENTATION.md          # Complete User Manual (Inpaint, Upscale, Side Panel, Settings)
├── start-bridge.bat          # Windows 1-click bridge launcher
├── docs/
│   ├── ARCHITECTURE.md       # Package internals, UXP & Chrome MV3 architecture
│   └── PROTOCOL.md           # WebSocket schema, origin security & chunking
└── packages/
    ├── protocol/             # @pluga/protocol  — types, geometry, tiling, PNG & SHA-256
    ├── bridge/               # @pluga/bridge    — localhost WebSocket & HTTP broker (:49274)
    ├── extension/            # @pluga/extension — Chrome MV3 Side Panel, Popup & Service Worker
    └── panel/                # @pluga/panel     — Adobe Photoshop UXP panel (React + Zustand)
```

| Document | Audience | Contents |
| :--- | :--- | :--- |
| **[User Manual](DOCUMENTATION.md)** | Creators & Artists | Step-by-step Inpaint, Tiled Upscale, Side Panel, Settings & Troubleshooting |
| **[Architecture Guide](docs/ARCHITECTURE.md)** | Developers | Monorepo internals, UXP CSS/IIFE rules, MV3 download pipeline & tiling math |
| **[Protocol Spec](docs/PROTOCOL.md)** | Developers | Loopback origin allowlisting, pairing tokens & `512 KB` SHA-256 chunk streaming |
| **Root Commands** | Developers | `npm run build` · `npm test` · `npm run start:bridge` · `npm run clean` |
