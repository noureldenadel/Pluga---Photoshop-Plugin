import {
  BRIDGE_KEEPALIVE_MS,
  BRIDGE_RECONNECT_MS,
  DEFAULT_BRIDGE_HTTP_URL,
  DEFAULT_BRIDGE_URL,
  PROTOCOL_VERSION,
  STORAGE_KEYS,
  SUPPORTED_IMAGE_EXTENSIONS,
  generateId,
  isPlugaMessage,
  ChunkReassembler,
  type ChunkPayload,
  type Job,
  type JobResultMessage,
  type JobErrorMessage,
  type PlugaMessage,
} from '@pluga/protocol';
import type { ManualReferenceItem, ManualSession, ManualVariation } from './session-types.js';
import { isUpscaleSession, placeVariationInTile } from './upscale-session.js';

let bridgeWs: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let keepAliveInterval: ReturnType<typeof setInterval> | null = null;
let wsMessageQueue: Promise<void> = Promise.resolve();

let currentJob: Job | null = null;
let activatedJobId: string | null = null;
let inputReassembler: ChunkReassembler | null = null;
const referenceReassemblers = new Map<number, ChunkReassembler>();
let expectedReferenceCount = 0;

export const SIDEPANEL_PATH = 'sidepanel/sidepanel.html';

let activeManualSession: ManualSession | null = null;
let autoInterceptEnabled = true;
let sidePanelAllPages = false;
const openedSidePanelTabIds = new Set<number>();
let storageInitialized = false;
let storageReady: Promise<void> = Promise.resolve();
const interceptedDownloadIds = new Set<number>();
const pendingCancels = new Map<number, Promise<void>>();

export function isImageDownload(
  item: Pick<chrome.downloads.DownloadItem, 'mime' | 'url' | 'filename'> & { finalUrl?: string }
): boolean {
  if (item.mime && item.mime.startsWith('image/')) return true;
  const url = (item.url || '').toLowerCase().split('?')[0];
  const finalUrl = (item.finalUrl || '').toLowerCase().split('?')[0];
  const filename = (item.filename || '').toLowerCase();
  return SUPPORTED_IMAGE_EXTENSIONS.some(
    (ext) => filename.endsWith(ext) || url.endsWith(ext) || finalUrl.endsWith(ext)
  );
}

function updateExtensionBadge(session: ManualSession | null): void {
  if (typeof chrome === 'undefined' || !chrome.action) return;
  if (!session) {
    chrome.action.setBadgeText({ text: '' }).catch(() => {});
    return;
  }
  const text = session.variations?.length ? String(session.variations.length) : 'MAN';
  chrome.action.setBadgeText({ text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: '#10b981' }).catch(() => {});
}

export interface SidePanelScopePlan {
  mode: 'global' | 'tab' | 'none';
  openOptions?: chrome.sidePanel.OpenOptions;
  enableTabId?: number;
}

export function getSidePanelScopePlan(
  allPages: boolean,
  tab?: { id?: number; windowId?: number }
): SidePanelScopePlan {
  if (allPages) {
    if (typeof tab?.windowId === 'number') {
      return { mode: 'global', openOptions: { windowId: tab.windowId } };
    }
    if (typeof tab?.id === 'number') {
      return { mode: 'global', openOptions: { tabId: tab.id } };
    }
    return { mode: 'none' };
  }

  if (typeof tab?.id !== 'number') {
    return { mode: 'none' };
  }

  return {
    mode: 'tab',
    openOptions: { tabId: tab.id },
    enableTabId: tab.id,
  };
}

function persistOpenedSidePanelTabs(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return Promise.resolve();
  const tabIds = Array.from(openedSidePanelTabIds);
  if (tabIds.length === 0) {
    return chrome.storage.local.remove(STORAGE_KEYS.SIDE_PANEL_TAB_IDS).catch(() => {});
  }
  return chrome.storage.local.set({ [STORAGE_KEYS.SIDE_PANEL_TAB_IDS]: tabIds }).catch(() => {});
}

function openSidePanelForTab(tab?: { id?: number; windowId?: number }): void {
  if (typeof chrome === 'undefined' || !chrome.sidePanel?.open) return;

  const plan = getSidePanelScopePlan(sidePanelAllPages, tab);
  if (plan.mode === 'none' || !plan.openOptions) return;

  if (plan.mode === 'tab' && typeof plan.enableTabId === 'number') {
    openedSidePanelTabIds.add(plan.enableTabId);
    void persistOpenedSidePanelTabs();
    chrome.sidePanel
      .setOptions?.({ tabId: plan.enableTabId, path: SIDEPANEL_PATH, enabled: true })
      .catch(() => {});
  } else if (plan.mode === 'global') {
    chrome.sidePanel.setOptions?.({ path: SIDEPANEL_PATH, enabled: true }).catch(() => {});
    if (typeof tab?.id === 'number') {
      chrome.sidePanel.setOptions?.({ tabId: tab.id, enabled: true }).catch(() => {});
    }
  }

  chrome.sidePanel.open(plan.openOptions).catch((err: unknown) => {
    console.warn('[Pluga BG] sidePanel.open notice:', err);
  });
}

async function applySidePanelScope(allPages: boolean, preferredTabId?: number | null): Promise<void> {
  sidePanelAllPages = allPages;
  if (typeof chrome === 'undefined' || !chrome.sidePanel?.setOptions) return;

  if (allPages) {
    openedSidePanelTabIds.clear();
    await persistOpenedSidePanelTabs();
    await chrome.sidePanel.setOptions({ path: SIDEPANEL_PATH, enabled: true }).catch(() => {});
    const tabs = await chrome.tabs?.query({}).catch(() => []);
    for (const tab of tabs) {
      if (typeof tab.id === 'number') {
        await chrome.sidePanel.setOptions({ tabId: tab.id, enabled: true }).catch(() => {});
      }
    }
    return;
  }

  if (typeof preferredTabId === 'number') {
    openedSidePanelTabIds.add(preferredTabId);
  }

  const tabs = await chrome.tabs?.query({}).catch(() => []);
  const liveTabIds = new Set(
    tabs.map((t) => t.id).filter((id): id is number => typeof id === 'number')
  );
  for (const id of Array.from(openedSidePanelTabIds)) {
    if (!liveTabIds.has(id)) {
      openedSidePanelTabIds.delete(id);
    }
  }
  await persistOpenedSidePanelTabs();

  await chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
  for (const tab of tabs) {
    if (typeof tab.id !== 'number') continue;
    if (openedSidePanelTabIds.has(tab.id)) {
      await chrome.sidePanel
        .setOptions({ tabId: tab.id, path: SIDEPANEL_PATH, enabled: true })
        .catch(() => {});
    } else {
      await chrome.sidePanel.setOptions({ tabId: tab.id, enabled: false }).catch(() => {});
    }
  }
}

function setupContextMenu(): void {
  if (typeof chrome === 'undefined' || !chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'open_pluga_sidepanel',
      title: 'Open Pluga Side Panel',
      contexts: ['all'],
    });
  });
}

// ================= WebSocket Client ================= //

function connectToBridge(): void {
  if (bridgeWs && (bridgeWs.readyState === WebSocket.OPEN || bridgeWs.readyState === WebSocket.CONNECTING)) {
    return;
  }

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  try {
    const socket = new WebSocket(DEFAULT_BRIDGE_URL);
    bridgeWs = socket;

    socket.onopen = () => {
      if (bridgeWs !== socket) return;
      chrome.storage.local.set({ bridgeConnected: true }).catch(() => {});

      sendToBridge({
        id: generateId('msg'),
        type: 'EXTENSION_HELLO',
        timestamp: Date.now(),
        sender: 'extension',
        version: PROTOCOL_VERSION,
        extensionId: chrome.runtime?.id || 'pluga-extension',
      });

      startKeepAlive();
    };

    socket.onmessage = (event: MessageEvent<string>) => {
      if (bridgeWs !== socket) return;
      wsMessageQueue = wsMessageQueue
        .then(async () => {
          const parsed: unknown = JSON.parse(String(event.data));
          if (!isPlugaMessage(parsed)) return;
          await handleBridgeMessage(parsed);
        })
        .catch((err: unknown) => {
          console.error('[Pluga BG] Error handling incoming message:', err);
        });
    };

    socket.onclose = () => {
      if (bridgeWs !== socket) return;
      bridgeWs = null;
      chrome.storage.local.set({ bridgeConnected: false }).catch(() => {});
      stopKeepAlive();
      scheduleReconnect();
    };

    socket.onerror = () => {
      if (bridgeWs !== socket) return;
      socket.close();
    };
  } catch (err: unknown) {
    console.error('[Pluga BG] Failed to create WebSocket:', err);
    scheduleReconnect();
  }
}

function forceReconnectBridge(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  stopKeepAlive();
  if (bridgeWs) {
    try {
      bridgeWs.onclose = null;
      bridgeWs.close();
    } catch {
      // Ignore socket close errors
    }
    bridgeWs = null;
  }
  connectToBridge();
}

function scheduleReconnect(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    connectToBridge();
  }, BRIDGE_RECONNECT_MS);
}

function startKeepAlive(): void {
  stopKeepAlive();
  keepAliveInterval = setInterval(() => {
    if (bridgeWs && bridgeWs.readyState === WebSocket.OPEN) {
      sendToBridge({
        id: generateId('ping'),
        type: 'PING',
        timestamp: Date.now(),
        sender: 'extension',
      });
    }
  }, BRIDGE_KEEPALIVE_MS);
}

function stopKeepAlive(): void {
  if (keepAliveInterval) {
    clearInterval(keepAliveInterval);
    keepAliveInterval = null;
  }
}

function sendToBridge(msg: PlugaMessage): void {
  if (bridgeWs && bridgeWs.readyState === WebSocket.OPEN) {
    bridgeWs.send(JSON.stringify(msg));
  }
}

// ================= Message Handling ================= //

async function handleBridgeMessage(msg: PlugaMessage): Promise<void> {
  switch (msg.type) {
    case 'PING': {
      sendToBridge({
        id: generateId('pong'),
        type: 'PONG',
        timestamp: Date.now(),
        sender: 'extension',
      });
      break;
    }

    case 'JOB_SUBMIT': {
      currentJob = msg.job;
      activatedJobId = null;
      inputReassembler = msg.hasInputChunked ? new ChunkReassembler('input') : null;
      referenceReassemblers.clear();
      expectedReferenceCount = msg.referenceCount || 0;

      for (let i = 0; i < expectedReferenceCount; i++) {
        referenceReassemblers.set(i, new ChunkReassembler('reference', i));
      }

      if (!msg.hasInputChunked && expectedReferenceCount === 0) {
        await activateManualSession(msg.jobId);
      }
      break;
    }

    case 'JOB_CHUNK': {
      await handleIncomingChunk(msg.jobId, msg.payload);
      break;
    }

    case 'JOB_CANCEL': {
      const cancelJobId = msg.jobId;
      if (currentJob?.id === cancelJobId) {
        currentJob = null;
        activatedJobId = null;
        inputReassembler = null;
        referenceReassemblers.clear();
        expectedReferenceCount = 0;
      }
      if (activeManualSession?.jobId === cancelJobId) {
        activeManualSession = null;
        chrome.storage.local.remove(STORAGE_KEYS.MANUAL_SESSION).catch(() => {});
        updateExtensionBadge(null);
        chrome.runtime.sendMessage({ type: 'MANUAL_SESSION_UPDATED', session: null }).catch(() => {});
      }
      break;
    }

    case 'JOB_ERROR': {
      chrome.runtime
        .sendMessage({
          type: 'MANUAL_JOB_ERROR',
          error: msg.error,
        })
        .catch(() => {});
      break;
    }
  }
}

async function handleIncomingChunk(jobId: string, payload: ChunkPayload): Promise<void> {
  if (!currentJob || currentJob.id !== jobId) return;

  let reassembler: ChunkReassembler | undefined;
  if (payload.resourceType === 'input') {
    reassembler = inputReassembler || undefined;
  } else if (payload.resourceType === 'reference') {
    const idx = payload.resourceIndex ?? 0;
    reassembler = referenceReassemblers.get(idx);
  }

  if (!reassembler) return;

  const result = await reassembler.addChunk(payload);
  if (!result.valid) {
    console.error('[Pluga BG] Invalid chunk checksum:', result.error, { jobId });
    return;
  }

  if (checkAllReassemblersComplete() && activatedJobId !== jobId) {
    await activateManualSession(jobId);
  }
}

function checkAllReassemblersComplete(): boolean {
  if (inputReassembler && !inputReassembler.isComplete()) return false;
  for (let i = 0; i < expectedReferenceCount; i++) {
    const r = referenceReassemblers.get(i);
    if (!r || !r.isComplete()) return false;
  }
  return true;
}

async function activateManualSession(jobId: string): Promise<void> {
  if (!currentJob || activatedJobId === jobId) return;
  activatedJobId = jobId;

  let inputData: string | undefined;
  if (inputReassembler) {
    const assembled = await inputReassembler.assemble();
    if (assembled.valid) inputData = assembled.data;
  }

  const resolvedRefs: ManualReferenceItem[] = [];
  const rawRefs = Array.isArray(currentJob.references) ? currentJob.references : [];

  for (let i = 0; i < expectedReferenceCount; i++) {
    const reassembler = referenceReassemblers.get(i);
    const existingRef = rawRefs[i];
    let refBase64: string | undefined;
    if (reassembler) {
      const assembled = await reassembler.assemble();
      if (assembled.valid) refBase64 = assembled.data;
    }

    if (typeof existingRef === 'object' && existingRef !== null) {
      resolvedRefs.push({
        id: existingRef.id || `ref_${i}`,
        layerName: existingRef.layerName || `Reference ${i + 1}`,
        order: existingRef.order ?? i + 1,
        ratio: existingRef.ratio,
        base64: refBase64 || existingRef.base64,
      });
    } else if (refBase64 || typeof existingRef === 'string') {
      resolvedRefs.push({
        id: `ref_${i}`,
        layerName: `Reference ${i + 1}`,
        order: i + 1,
        base64: refBase64 || (typeof existingRef === 'string' ? existingRef : undefined),
      });
    }
  }

  // Release chunk buffers now that session data is assembled
  inputReassembler = null;
  referenceReassemblers.clear();

  activeManualSession = {
    jobId,
    job: { ...currentJob, references: [] },
    mode: currentJob.mode,
    ratio: currentJob.ratio || undefined,
    inputBase64: inputData,
    references: resolvedRefs,
    variations: [],
    startTime: Date.now(),
  };

  await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: activeManualSession });
  updateExtensionBadge(activeManualSession);

  try {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    openSidePanelForTab(activeTab);
  } catch {
    // Side panel can still be opened manually via shortcut or popup
  }

  sendToBridge({
    id: generateId('prog'),
    type: 'JOB_PROGRESS',
    jobId,
    stage: 'generating',
    progressPercent: 50,
    message: 'Manual Studio ready in Chrome Side Panel.',
    timestamp: Date.now(),
    sender: 'extension',
  });

  chrome.runtime.sendMessage({ type: 'MANUAL_SESSION_UPDATED', session: activeManualSession }).catch(() => {});
}

// ================= Zero-Disk Download Interception ================= //

function shouldInterceptDownload(item: chrome.downloads.DownloadItem): boolean {
  if (!isImageDownload(item)) return false;
  return Boolean(activeManualSession && autoInterceptEnabled !== false);
}

async function extractImageDataUrl(item: chrome.downloads.DownloadItem): Promise<string | null> {
  const primaryUrl = item.finalUrl || item.url;
  if (primaryUrl && primaryUrl.startsWith('data:image/')) {
    return primaryUrl;
  }
  if (item.url && item.url.startsWith('data:image/')) {
    return item.url;
  }

  const urlsToTry =
    item.finalUrl && item.finalUrl !== item.url ? [item.finalUrl, item.url] : [item.url];

  for (const targetUrl of urlsToTry) {
    if (!targetUrl) continue;
    try {
      const resp = await fetch(
        targetUrl,
        targetUrl.startsWith('http') ? { credentials: 'include' } : undefined
      );
      if (!resp.ok) continue;
      const blob = await resp.blob();
      const result = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      if (result) return result;
    } catch (fetchErr: unknown) {
      console.warn('[Pluga BG] Could not fetch download URL directly:', fetchErr);
    }
  }
  return null;
}

function cancelAndEraseDownload(downloadId: number): Promise<void> {
  return new Promise((resolve) => {
    try {
      chrome.downloads.cancel(downloadId, () => {
        void chrome.runtime.lastError;
        chrome.downloads
          .erase({ id: downloadId })
          .catch(() => {})
          .finally(resolve);
      });
    } catch {
      // Ignore already-cancelled download notices
      resolve();
    }
  });
}

/**
 * Cancels the browser download before filename determination can open a "Save As" dialog,
 * while reading the image bytes directly into extension memory.
 */
async function interceptDownloadOnce(item: chrome.downloads.DownloadItem): Promise<void> {
  if (interceptedDownloadIds.has(item.id)) return;
  interceptedDownloadIds.add(item.id);
  if (interceptedDownloadIds.size > 200) {
    const oldest = interceptedDownloadIds.values().next().value;
    if (oldest !== undefined) {
      interceptedDownloadIds.delete(oldest);
      pendingCancels.delete(oldest);
    }
  }

  let resolveCancelGate: () => void = () => {};
  const cancelGate = new Promise<void>((resolve) => {
    resolveCancelGate = resolve;
  });
  pendingCancels.set(item.id, cancelGate);

  const isBlobUrl = Boolean(item.url && item.url.startsWith('blob:'));
  let immediateCancel: Promise<void> | null = null;

  if (isBlobUrl) {
    try {
      chrome.downloads.pause(item.id, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Ignore pause errors on in-memory blobs
    }
  } else {
    immediateCancel = cancelAndEraseDownload(item.id).finally(resolveCancelGate);
  }

  try {
    const dataUrl = await extractImageDataUrl(item);

    if (isBlobUrl) {
      await cancelAndEraseDownload(item.id).finally(resolveCancelGate);
    }

    if (!dataUrl || !activeManualSession) return;

    const session = activeManualSession;
    if (!Array.isArray(session.variations)) session.variations = [];

    const isDuplicate = session.variations.some(
      (v) => v.base64 === dataUrl || (v.url && v.url === item.url)
    );
    if (isDuplicate) return;

    const newVar: ManualVariation = {
      id: generateId('var'),
      url: item.url,
      base64: dataUrl,
      timestamp: Date.now(),
    };

    if (isUpscaleSession(session)) {
      placeVariationInTile(session, newVar);
    } else {
      session.variations.push(newVar);
    }
    activeManualSession = session;
    await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: session });
    chrome.runtime.sendMessage({ type: 'MANUAL_SESSION_UPDATED', session }).catch(() => {});
    updateExtensionBadge(session);

    sendToBridge({
      id: generateId('prog'),
      type: 'JOB_PROGRESS',
      jobId: session.jobId,
      stage: 'generating',
      progressPercent: 50 + Math.min(45, session.variations.length * 10),
      message: `Captured ${session.variations.length} variation(s) in memory.`,
      timestamp: Date.now(),
      sender: 'extension',
    });
  } catch (err: unknown) {
    console.warn('[Pluga BG] Error handling download interception:', err);
  } finally {
    try {
      if (immediateCancel) {
        await immediateCancel;
      }
      await cancelAndEraseDownload(item.id);
    } finally {
      resolveCancelGate();
      pendingCancels.delete(item.id);
    }
  }
}

// ================= Runtime Initialization ================= //

interface RuntimeMessageRequest {
  type: string;
  jobId?: string;
  variations?: ManualVariation[];
  variationId?: string;
  tabId?: number;
  allPages?: boolean;
  activeTabId?: number;
}

if (typeof chrome !== 'undefined' && chrome.storage?.local) {
  storageReady = chrome.storage.local
    .get([
      STORAGE_KEYS.MANUAL_SESSION,
      STORAGE_KEYS.AUTO_INTERCEPT,
      STORAGE_KEYS.SIDE_PANEL_ALL_PAGES,
      STORAGE_KEYS.SIDE_PANEL_TAB_IDS,
    ])
    .then(async (data) => {
      if (data?.[STORAGE_KEYS.MANUAL_SESSION]) {
        activeManualSession = data[STORAGE_KEYS.MANUAL_SESSION] as ManualSession;
        updateExtensionBadge(activeManualSession);
      }
      if (data?.[STORAGE_KEYS.AUTO_INTERCEPT] === false) {
        autoInterceptEnabled = false;
      }
      sidePanelAllPages = data?.[STORAGE_KEYS.SIDE_PANEL_ALL_PAGES] === true;
      openedSidePanelTabIds.clear();
      const storedTabIds = data?.[STORAGE_KEYS.SIDE_PANEL_TAB_IDS];
      if (Array.isArray(storedTabIds)) {
        for (const id of storedTabIds) {
          if (typeof id === 'number') openedSidePanelTabIds.add(id);
        }
      }
      await applySidePanelScope(sidePanelAllPages);
    })
    .catch(() => {})
    .finally(() => {
      storageInitialized = true;
    });

  setupContextMenu();

  chrome.runtime?.onInstalled?.addListener(() => {
    setupContextMenu();
    void storageReady.then(() => applySidePanelScope(sidePanelAllPages));
  });

  chrome.contextMenus?.onClicked?.addListener((info, tab) => {
    if (info.menuItemId === 'open_pluga_sidepanel') {
      openSidePanelForTab(tab);
    }
  });

  chrome.commands?.onCommand?.addListener((command, tab) => {
    if (command === 'open_side_panel') {
      openSidePanelForTab(tab);
    }
  });

  chrome.tabs?.onActivated?.addListener((activeInfo) => {
    if (sidePanelAllPages || !chrome.sidePanel?.setOptions) return;
    if (!openedSidePanelTabIds.has(activeInfo.tabId)) {
      chrome.sidePanel.setOptions({ tabId: activeInfo.tabId, enabled: false }).catch(() => {});
    }
  });

  chrome.tabs?.onRemoved?.addListener((tabId) => {
    if (openedSidePanelTabIds.delete(tabId)) {
      void persistOpenedSidePanelTabs();
    }
  });

  chrome.downloads?.onCreated?.addListener((item) => {
    const handleCreated = () => {
      if (shouldInterceptDownload(item)) {
        void interceptDownloadOnce(item);
      }
    };

    if (storageInitialized) {
      handleCreated();
    } else {
      void storageReady.then(handleCreated);
    }
  });

  chrome.downloads?.onDeterminingFilename?.addListener((item, suggest) => {
    if (!isImageDownload(item)) return;

    const interceptAndSuppressDialog = () => {
      void interceptDownloadOnce(item);
      const cancelDone = pendingCancels.get(item.id) ?? Promise.resolve();
      void cancelDone.finally(() => {
        pendingCancels.delete(item.id);
        try {
          suggest();
        } catch {
          // Download already cancelled/erased
        }
      });
    };

    if (storageInitialized) {
      if (!activeManualSession || !autoInterceptEnabled) return;
      interceptAndSuppressDialog();
      return true;
    }

    // Service worker woke up cold: hold filename determination until session state loads.
    void storageReady.then(() => {
      if (!activeManualSession || !autoInterceptEnabled) {
        try {
          suggest();
        } catch {
          // Ignore if already handled
        }
        return;
      }
      interceptAndSuppressDialog();
    });
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[STORAGE_KEYS.AUTO_INTERCEPT]) {
      autoInterceptEnabled = changes[STORAGE_KEYS.AUTO_INTERCEPT].newValue !== false;
    }
    if (changes[STORAGE_KEYS.MANUAL_SESSION]) {
      activeManualSession = (changes[STORAGE_KEYS.MANUAL_SESSION].newValue as ManualSession | undefined) ?? null;
      updateExtensionBadge(activeManualSession);
    }
    if (changes[STORAGE_KEYS.SIDE_PANEL_ALL_PAGES]) {
      const nextAllPages = changes[STORAGE_KEYS.SIDE_PANEL_ALL_PAGES].newValue === true;
      if (nextAllPages !== sidePanelAllPages) {
        void applySidePanelScope(nextAllPages);
      }
    }
  });

  chrome.runtime.onMessage.addListener((request: RuntimeMessageRequest, _sender, sendResponse) => {
    if (request.type === 'RECONNECT_BRIDGE') {
      (async () => {
        forceReconnectBridge();
        try {
          const res = await fetch(`${DEFAULT_BRIDGE_HTTP_URL}/health`, { method: 'GET' });
          const online = res.ok;
          await chrome.storage.local.set({ bridgeConnected: online }).catch(() => {});
          sendResponse({ success: online });
        } catch {
          await chrome.storage.local.set({ bridgeConnected: false }).catch(() => {});
          sendResponse({ success: false });
        }
      })();
      return true;
    }

    if (request.type === 'MANUAL_FINISH_JOB') {
      const variations = request.variations ?? [];
      if (variations.length === 0) {
        sendResponse({ success: false, error: 'No variations selected.' });
        return false;
      }

      if (!bridgeWs || bridgeWs.readyState !== WebSocket.OPEN) {
        sendResponse({
          success: false,
          error: `Bridge offline (${DEFAULT_BRIDGE_URL}). Start the local bridge first.`,
        });
        return false;
      }

      (async () => {
        try {
          const targetJobId = request.jobId || activeManualSession?.jobId || `manual_${Date.now()}`;

          const variantsPayload = await Promise.all(
            variations.map(async (v, idx) => {
              let b64 = v.base64 || '';
              if (
                (!b64 || !b64.startsWith('data:')) &&
                v.url &&
                (v.url.startsWith('http') || v.url.startsWith('blob'))
              ) {
                try {
                  const resp = await fetch(v.url);
                  const blob = await resp.blob();
                  b64 = await new Promise<string>((resolve) => {
                    const reader = new FileReader();
                    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
                    reader.readAsDataURL(blob);
                  });
                } catch (fetchErr: unknown) {
                  console.warn('[Pluga BG] Error resolving variation URL to base64:', fetchErr);
                }
              }
              return {
                mediaId: v.id || `manual_${Date.now()}_${idx}`,
                previewBase64: b64 || v.url,
                previewChecksum: '',
                tileIndex: v.tileIndex,
                width: v.width,
                height: v.height,
              };
            })
          );

          const resultMsg: JobResultMessage = {
            id: generateId('res'),
            type: 'JOB_RESULT',
            jobId: targetJobId,
            variants: variantsPayload,
            timestamp: Date.now(),
            sender: 'extension',
          };
          sendToBridge(resultMsg);

          activeManualSession = null;
          await chrome.storage.local.remove(STORAGE_KEYS.MANUAL_SESSION).catch(() => {});
          updateExtensionBadge(null);
          sendResponse({ success: true });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to dispatch variations';
          sendResponse({ success: false, error: message });
        }
      })();
      return true;
    }

    if (request.type === 'MANUAL_DISCARD_SESSION') {
      if (activeManualSession) {
        const errorMsg: JobErrorMessage = {
          id: generateId('err'),
          type: 'JOB_ERROR',
          jobId: activeManualSession.jobId,
          error: {
            type: 'UNKNOWN',
            message: 'Manual session discarded in Chrome Side Panel.',
          },
          timestamp: Date.now(),
          sender: 'extension',
        };
        sendToBridge(errorMsg);

        activeManualSession = null;
        chrome.storage.local.remove(STORAGE_KEYS.MANUAL_SESSION).catch(() => {});
        updateExtensionBadge(null);
      }
      sendResponse({ success: true });
      return false;
    }

    if (request.type === 'MANUAL_VARIATION_REMOVED') {
      if (activeManualSession && request.variationId) {
        activeManualSession.variations = activeManualSession.variations.filter(
          (v) => v.id !== request.variationId
        );
        chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: activeManualSession }).catch(() => {});
        updateExtensionBadge(activeManualSession);
      }
      sendResponse({ success: true });
      return false;
    }

    if (request.type === 'SIDEPANEL_TAB_SELECTED') {
      if (!sidePanelAllPages && typeof request.tabId === 'number') {
        openedSidePanelTabIds.add(request.tabId);
        void persistOpenedSidePanelTabs();
        chrome.sidePanel
          ?.setOptions?.({ tabId: request.tabId, path: SIDEPANEL_PATH, enabled: true })
          .catch(() => {});
      }
      sendResponse({ success: true });
      return false;
    }

    if (request.type === 'SET_SIDE_PANEL_ALL_PAGES') {
      const nextAllPages = Boolean(request.allPages);
      (async () => {
        sidePanelAllPages = nextAllPages;
        await chrome.storage.local.set({ [STORAGE_KEYS.SIDE_PANEL_ALL_PAGES]: nextAllPages }).catch(() => {});
        await applySidePanelScope(nextAllPages, request.activeTabId);
        sendResponse({ success: true });
      })();
      return true;
    }

    if (request.type === 'OPEN_SIDE_PANEL') {
      chrome.tabs
        .query({ active: true, lastFocusedWindow: true })
        .then(([tab]) => openSidePanelForTab(tab))
        .catch(() => {});
      sendResponse({ success: true });
      return false;
    }

    return false;
  });

  connectToBridge();
}
