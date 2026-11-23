# Pluga Bridge & Security Protocol

Specification of the localhost transport, authentication, origin allowlisting, and chunked media streaming between `@pluga/panel`, `@pluga/bridge`, and `@pluga/extension`.

---

## 1. Transport & Addressing

- **Protocol**: JSON over WebSocket (`ws://127.0.0.1:49274` by default) + HTTP diagnostics (`http://127.0.0.1:49274/health`).
- **Loopback Isolation**: Listens strictly on `127.0.0.1` (no LAN/external network exposure).
- **Max WebSocket Frame**: `200 MB` (`BRIDGE_MAX_PAYLOAD_BYTES = 200 * 1024 * 1024`).
- **Panel Send Backpressure**: [`ExtensionBridgeProvider`](file:///c:/Users/noure/Desktop/Relayr/relayr-lite/packages/panel/src/services/providers/bridge.provider.ts) pauses between chunks when `ws.bufferedAmount > 2 MB` (`MAX_WS_BUFFERED_BYTES`).
- **Heartbeat & Reconnect**:
  - Bridge keepalive: `15000ms` (`BRIDGE_KEEPALIVE_MS`).
  - Client reconnect interval: `3000ms` (`BRIDGE_RECONNECT_MS`).

---

## 2. Security Model

### Origin Validation
Every HTTP and WebSocket upgrade request passes `isAllowedOrigin()` in [`PlugaBridgeServer`](file:///c:/Users/noure/Desktop/Relayr/relayr-lite/packages/bridge/src/server.ts):
- Allowed extension origin: `chrome-extension://*`
- Allowed UXP origins: `uxp://`, `uxp-internal://`, `adobe-uxp://`, `plugin://`, `plugin:`, `file://`, `file:`, and serialized UXP `Origin: null` / empty local IPC headers.
- Allowed HTTP loopback origins: exact `new URL(origin).hostname` match for `127.0.0.1`, `localhost`, `[::1]`, or `::1`.
- All external domains or subdomain spoofs (such as `http://localhost.evil.com`) are rejected with `403 Forbidden Origin`.

### Client Pairing & Telemetry
- Photoshop Panel authenticates via `PANEL_HELLO` (optionally re-submitting `pluga_session_token`) and receives `PAIRING_SUCCESS` with a server-issued token.
- Chrome Extension authenticates via `EXTENSION_HELLO` and receives `PAIRING_SUCCESS`.
- Only `authenticated` clients can route `JOB_*` messages.
- `GET /health` and `GET /status` expose live state (`bridge_offline`, `waiting_browser`, `connected`, `panelConnected`, `extensionConnected`) without exposing tokens or pairing codes.

---

## 3. Message Schema (`PlugaMessage`)

Every message includes `{ id, type, timestamp, sender }` where `sender` is `'panel' | 'bridge' | 'extension'`.

### Lifecycle & Control
| Message Type | Direction | Purpose |
| :--- | :--- | :--- |
| `PANEL_HELLO` / `EXTENSION_HELLO` | Client -> Bridge | Authenticates endpoint and supersedes stale sockets |
| `PAIRING_SUCCESS` / `PAIRING_OFFER` / `PAIRING_FAILED` | Bridge -> Client | Session token issuance and pairing negotiation |
| `STATUS_UPDATE` | Bridge -> Both | Broadcasts `state`, `extensionConnected`, `panelConnected` |
| `PING` / `PONG` | Bidirectional | Liveness heartbeat |

### Job Execution & Streaming
| Message Type | Direction | Payload & Purpose |
| :--- | :--- | :--- |
| `JOB_SUBMIT` | Panel -> Extension | Sends `Job` metadata (`mode`, `ratio`, `source`, `context`, `mask`, `selectionBounds`, `cropBounds`, optional `upscale` grid), stripping raw `base64` from `references` |
| `JOB_CHUNK` | Panel -> Extension | Streams `512 KB` chunks for `resourceType`: `'input'` (selection crop) and `'reference'` (reference layers or upscale tile `0..N-1`) with `chunkChecksum` and `fullChecksum` (SHA-256) |
| `JOB_PROGRESS` | Extension -> Panel | Reports stage (`'uploading' \| 'generating' \| 'downloading' \| 'inserting' \| 'done'`) and percentage |
| `JOB_RESULT` | Extension -> Panel | Returns `variants[]` (`mediaId`, `previewBase64`, optional `tileIndex`, `width`, `height`) |
| `JOB_CANCEL` | Panel -> Extension | Clears active `ManualSession` in extension storage & badge |
| `JOB_ERROR` | Extension / Bridge -> Panel | Surfaces structured `JobError` (`SESSION_EXPIRED`, `TIMEOUT`, `NETWORK_ERROR`, `NO_SELECTION`, `EXPORT_FAILED`, `UNKNOWN`) |
