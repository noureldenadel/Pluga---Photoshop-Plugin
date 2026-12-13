import {
  STORAGE_KEYS,
  SUPPORTED_IMAGE_EXTENSIONS,
  base64ToBytes,
  ensurePngDataUrl,
  getAspectRatioString,
  type JobError,
} from '@pluga/protocol';
import type { ManualSession, ManualVariation } from '../session-types.js';
import { getTileResult, isUpscaleSession, placeVariationInTile } from '../upscale-session.js';

export { getAspectRatioString };

let activeSession: ManualSession | null = null;

const hasDom = typeof document !== 'undefined';

function getEl<T extends HTMLElement>(id: string): T | null {
  return hasDom ? (document.getElementById(id) as T | null) : null;
}

const idleView = getEl<HTMLDivElement>('idle-view');
const sessionView = getEl<HTMLElement>('session-view');
const statusDot = getEl<HTMLSpanElement>('status-dot');
const statusText = getEl<HTMLSpanElement>('status-text');

const ingredientsCard = getEl<HTMLElement>('ingredients-card');
const ingredientsStrip = getEl<HTMLDivElement>('ingredients-strip');

const variationsTitle = getEl<HTMLSpanElement>('variations-title');
const variationsCount = getEl<HTMLSpanElement>('variations-count');
const variationsEmpty = getEl<HTMLDivElement>('variations-empty');
const variationsGrid = getEl<HTMLDivElement>('variations-grid');
const tilesGrid = getEl<HTMLDivElement>('tiles-grid');

const btnSendPs = getEl<HTMLButtonElement>('btn-send-ps');
const btnSendPsLabel = getEl<HTMLSpanElement>('btn-send-ps-label');
const btnDiscard = getEl<HTMLButtonElement>('btn-discard');

const toggleAutoIntercept = getEl<HTMLInputElement>('toggle-auto-intercept');
const toggleInterceptLabel = getEl<HTMLSpanElement>('toggle-intercept-label');
const variationsDropzone = getEl<HTMLDivElement>('variations-dropzone');
const manualFileInput = getEl<HTMLInputElement>('manual-file-input');
const btnBrowseFiles = getEl<HTMLButtonElement>('btn-browse-files');
const emptyStateTitle = getEl<HTMLParagraphElement>('empty-state-title');
const emptyStateSub = getEl<HTMLSpanElement>('empty-state-sub');
const interceptSpinner = getEl<HTMLDivElement>('intercept-spinner');
const btnStartManualIdle = getEl<HTMLButtonElement>('btn-start-manual-idle');

interface SidePanelRuntimeMessage {
  type: string;
  session?: ManualSession | null;
  error?: JobError;
}

if (hasDom && typeof chrome !== 'undefined' && chrome.storage?.local) {
  void init();
}

async function init(): Promise<void> {
  setupEventListeners();
  await loadState();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[STORAGE_KEYS.MANUAL_SESSION]) {
      activeSession = (changes[STORAGE_KEYS.MANUAL_SESSION].newValue as ManualSession | undefined) ?? null;
      renderSession();
    }
    if (changes.bridgeConnected) {
      updateBridgeStatus(Boolean(changes.bridgeConnected.newValue));
    }
    if (changes[STORAGE_KEYS.AUTO_INTERCEPT]) {
      updateAutoInterceptUI(changes[STORAGE_KEYS.AUTO_INTERCEPT].newValue !== false);
    }
  });

  chrome.runtime.onMessage.addListener((msg: SidePanelRuntimeMessage) => {
    if (msg.type === 'MANUAL_SESSION_UPDATED') {
      activeSession = msg.session ?? null;
      renderSession();
    }
    if (msg.type === 'MANUAL_JOB_ERROR') {
      restoreSendButton();
      alert(msg.error?.message || 'Failed to deliver generations to Photoshop.');
    }
  });
}

async function loadState(): Promise<void> {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.MANUAL_SESSION,
    'bridgeConnected',
    STORAGE_KEYS.AUTO_INTERCEPT,
  ]);
  activeSession = (data[STORAGE_KEYS.MANUAL_SESSION] as ManualSession | undefined) ?? null;
  updateBridgeStatus(Boolean(data.bridgeConnected));
  updateAutoInterceptUI(data[STORAGE_KEYS.AUTO_INTERCEPT] !== false);
  renderSession();
}

function restoreSendButton(): void {
  if (!btnSendPs || !btnSendPsLabel) return;
  if (isUpscaleSession(activeSession)) {
    const tiles = activeSession?.job?.upscale?.tiles ?? [];
    const doneCount = tiles.filter((t) => getTileResult(activeSession!, t.index)).length;
    btnSendPs.disabled = doneCount === 0;
    btnSendPsLabel.textContent = `Stitch (${doneCount}/${tiles.length})`;
  } else {
    const count = activeSession?.variations.length || 0;
    btnSendPs.disabled = count === 0;
    btnSendPsLabel.textContent = `Send (${count})`;
  }
}

function updateAutoInterceptUI(enabled: boolean): void {
  if (toggleAutoIntercept) {
    toggleAutoIntercept.checked = enabled;
  }
  if (toggleInterceptLabel) {
    toggleInterceptLabel.textContent = enabled ? 'Auto-intercept' : 'Paused';
    toggleInterceptLabel.classList.toggle('active', enabled);
  }
  if (interceptSpinner) {
    interceptSpinner.style.display = enabled ? 'block' : 'none';
  }
  if (emptyStateTitle && emptyStateSub) {
    emptyStateTitle.textContent = enabled
      ? 'Awaiting downloads or dropped images.'
      : 'Auto-intercept paused.';
    emptyStateSub.textContent = '';
  }
}

function updateBridgeStatus(connected: boolean): void {
  if (!statusDot || !statusText) return;
  statusDot.classList.toggle('offline', !connected);
  statusText.textContent = connected ? 'Connected' : 'Offline';
}

function renderSession(): void {
  if (!idleView || !sessionView) return;

  if (!activeSession) {
    idleView.style.display = 'flex';
    sessionView.style.display = 'none';
    return;
  }

  idleView.style.display = 'none';
  sessionView.style.display = 'flex';

  const isUpscale = isUpscaleSession(activeSession);
  if (variationsTitle) {
    variationsTitle.textContent = isUpscale ? 'Tiles' : 'Variations';
  }

  renderIngredients();
  renderVariations();
}

function renderIngredients(): void {
  if (!ingredientsStrip || !ingredientsCard) return;
  ingredientsStrip.innerHTML = '';

  if (isUpscaleSession(activeSession)) {
    ingredientsCard.style.display = 'none';
    return;
  }

  const hasCrop = Boolean(activeSession?.inputBase64);
  const refs = activeSession?.references ?? [];

  if (!hasCrop && refs.length === 0) {
    ingredientsCard.style.display = 'none';
    return;
  }

  ingredientsCard.style.display = 'flex';

  if (activeSession?.inputBase64) {
    const cropRatio = activeSession.ratio || activeSession.job?.ratio;
    const item = createIngredientElement({
      id: 'crop',
      label: 'Selection Crop',
      badge: 'Crop #0',
      base64: activeSession.inputBase64,
      filename: `crop_${activeSession.jobId || Date.now()}.png`,
      ratio: cropRatio,
    });
    ingredientsStrip.appendChild(item);
  }

  for (const ref of refs) {
    if (ref.base64) {
      const item = createIngredientElement({
        id: ref.id || `ref_${ref.order}`,
        label: ref.layerName,
        badge: `#${ref.order}`,
        base64: ref.base64,
        filename: `${ref.layerName || 'reference'}.png`,
        ratio: ref.ratio,
      });
      ingredientsStrip.appendChild(item);
    }
  }
}

interface IngredientParams {
  id: string;
  label: string;
  badge: string;
  base64: string;
  filename: string;
  ratio?: string;
}

function createIngredientElement(params: IngredientParams): HTMLDivElement {
  const container = document.createElement('div');
  container.className = 'sp-ingredient-item';

  const box = document.createElement('div');
  box.className = 'sp-ingredient-thumb-box';
  box.title = `Drag ${params.label}`;

  const img = document.createElement('img');
  img.className = 'sp-ingredient-img';
  img.src = ensurePngDataUrl(params.base64);
  img.alt = params.label;

  const badge = document.createElement('span');
  badge.className = 'sp-ingredient-badge';
  badge.textContent = params.badge;

  const copyBtn = document.createElement('button');
  copyBtn.className = 'sp-ingredient-copy-btn';
  copyBtn.textContent = 'Copy';
  copyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    void copyImageToClipboard(params.base64, copyBtn);
  });

  box.appendChild(img);
  box.appendChild(badge);
  box.appendChild(copyBtn);

  makeElementDraggable(box, params.base64, params.filename);

  const label = document.createElement('div');
  label.className = 'sp-ingredient-label';
  label.title = params.label;
  label.textContent = params.label;

  const ratioPill = document.createElement('span');
  ratioPill.className = 'sp-ingredient-ratio-pill';

  const updateRatioBadge = () => {
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width && !height && (!params.ratio || params.ratio === 'auto')) return;
    const ratioStr = getAspectRatioString(width, height, params.ratio);
    if (ratioStr) {
      ratioPill.textContent = ratioStr;
      const dimInfo = width && height ? ` (${width}×${height}px)` : '';
      ratioPill.title = `${ratioStr}${dimInfo}`;
      ratioPill.style.display = 'inline-flex';
    }
  };

  if (params.ratio && params.ratio !== 'auto') {
    ratioPill.textContent = params.ratio;
    ratioPill.style.display = 'inline-flex';
  } else {
    ratioPill.style.display = 'none';
  }

  if (img.complete && img.naturalWidth) {
    updateRatioBadge();
  } else {
    img.addEventListener('load', updateRatioBadge, { once: true });
  }

  container.appendChild(box);
  container.appendChild(label);
  container.appendChild(ratioPill);
  return container;
}

function detectMimeType(base64OrDataUrl: string): string {
  const match = /^data:(image\/[\w+.-]+);base64,/i.exec(base64OrDataUrl);
  return match ? match[1].toLowerCase() : 'image/png';
}

function makeElementDraggable(box: HTMLElement, base64: string, filename: string): void {
  box.draggable = true;
  box.addEventListener('dragstart', (e) => {
    if (!e.dataTransfer) return;
    try {
      const mime = detectMimeType(base64);
      const bytes = base64ToBytes(base64);
      const buffer = new Uint8Array(bytes.byteLength);
      buffer.set(bytes);
      const blob = new Blob([buffer], { type: mime });
      const file = new File([blob], filename, { type: mime });

      e.dataTransfer.items.add(file);
      e.dataTransfer.effectAllowed = 'copy';

      const blobUrl = URL.createObjectURL(blob);
      e.dataTransfer.setData('text/uri-list', blobUrl);
      e.dataTransfer.setData('DownloadURL', `${mime}:${filename}:${blobUrl}`);

      let revoked = false;
      const cleanup = () => {
        if (revoked) return;
        revoked = true;
        URL.revokeObjectURL(blobUrl);
      };
      box.addEventListener('dragend', cleanup, { once: true });
      setTimeout(cleanup, 60_000);
    } catch (err: unknown) {
      console.warn('[Pluga SidePanel] Drag synthesis notice:', err);
    }
  });
}

async function rasterizeTo8BitPngBlob(
  base64OrDataUrl: string,
  fallbackBytes: Uint8Array<ArrayBuffer>
): Promise<Blob> {
  const dataUrl = ensurePngDataUrl(base64OrDataUrl);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 1;
  canvas.height = img.naturalHeight || 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new Blob([fallbackBytes], { type: 'image/png' });
  }
  ctx.drawImage(img, 0, 0);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG blob conversion failed'));
    }, 'image/png');
  });
}

async function toPngBlob(base64OrDataUrl: string): Promise<Blob> {
  const mime = detectMimeType(base64OrDataUrl);
  const bytes = base64ToBytes(base64OrDataUrl);
  const buffer = new Uint8Array(bytes.byteLength);
  buffer.set(bytes);

  if (mime === 'image/png') {
    return new Blob([buffer], { type: 'image/png' });
  }

  return rasterizeTo8BitPngBlob(base64OrDataUrl, buffer);
}

async function copyImageToClipboard(base64: string, btnElement?: HTMLButtonElement): Promise<void> {
  try {
    const pngBlob = await toPngBlob(base64);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    } catch (clipErr) {
      if (detectMimeType(base64) !== 'image/png') {
        throw clipErr;
      }
      // Chromium clipboard rejects 16-bit PNGs in some builds; retry with an 8-bit canvas raster
      const bytes = base64ToBytes(base64);
      const buffer = new Uint8Array(bytes.byteLength);
      buffer.set(bytes);
      const fallbackBlob = await rasterizeTo8BitPngBlob(base64, buffer);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': fallbackBlob })]);
    }

    if (btnElement) {
      const originalText = btnElement.textContent;
      btnElement.textContent = 'Copied';
      setTimeout(() => {
        btnElement.textContent = originalText;
      }, 1500);
    }
  } catch (err: unknown) {
    console.warn('[Pluga SidePanel] Failed to copy image to clipboard:', err);
  }
}

function renderVariations(): void {
  if (!variationsCount || !variationsEmpty || !variationsGrid || !btnSendPs || !btnSendPsLabel) return;

  if (isUpscaleSession(activeSession)) {
    renderTiles();
    return;
  }
  if (tilesGrid) tilesGrid.style.display = 'none';

  const variations = activeSession?.variations ?? [];
  variationsCount.textContent = String(variations.length);

  if (variations.length === 0) {
    variationsEmpty.style.display = 'flex';
    variationsGrid.style.display = 'none';
    btnSendPs.disabled = true;
    btnSendPsLabel.textContent = 'Send (0)';
    return;
  }

  variationsEmpty.style.display = 'none';
  variationsGrid.style.display = 'grid';
  variationsGrid.innerHTML = '';
  btnSendPs.disabled = false;
  btnSendPsLabel.textContent = `Send (${variations.length})`;

  variations.forEach((v, idx) => {
    const item = document.createElement('div');
    item.className = 'sp-variation-item';

    const img = document.createElement('img');
    img.className = 'sp-variation-img';
    img.src = ensurePngDataUrl(v.base64 || v.thumbnail || '');
    img.alt = `Variation ${idx + 1}`;

    const badge = document.createElement('span');
    badge.className = 'sp-variation-badge';
    badge.textContent = `#${idx + 1}`;

    const delBtn = document.createElement('button');
    delBtn.className = 'sp-variation-del-btn';
    delBtn.innerHTML = `
      <svg width="8" height="8" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
        <line x1="3" y1="3" x2="13" y2="13"/>
        <line x1="13" y1="3" x2="3" y2="13"/>
      </svg>
    `;
    delBtn.title = 'Remove';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void removeVariation(v.id);
    });

    item.appendChild(img);
    item.appendChild(badge);
    item.appendChild(delBtn);
    variationsGrid.appendChild(item);
  });
}

function renderTiles(): void {
  const session = activeSession;
  const upscale = session?.job?.upscale;
  if (
    !session ||
    !upscale ||
    !tilesGrid ||
    !variationsCount ||
    !variationsEmpty ||
    !variationsGrid ||
    !btnSendPs ||
    !btnSendPsLabel
  ) {
    return;
  }

  const refs = session.references ?? [];
  const doneCount = upscale.tiles.filter((t) => getTileResult(session, t.index)).length;
  const armedIndex =
    session.armedTile ?? upscale.tiles.findIndex((t) => !getTileResult(session, t.index));

  variationsCount.textContent = `${doneCount}/${upscale.tiles.length}`;
  variationsEmpty.style.display = 'none';
  variationsGrid.style.display = 'none';
  tilesGrid.style.display = 'grid';
  tilesGrid.style.gridTemplateColumns = `repeat(${upscale.cols}, minmax(0, 1fr))`;
  tilesGrid.innerHTML = '';

  btnSendPs.disabled = doneCount === 0;
  btnSendPsLabel.textContent = `Stitch (${doneCount}/${upscale.tiles.length})`;

  for (const tile of upscale.tiles) {
    const result = getTileResult(session, tile.index);
    const sourceBase64 = refs.find((r) => r.order === tile.index + 1)?.base64;
    const shownBase64 = result?.base64 || sourceBase64;

    const cell = document.createElement('div');
    cell.className = 'sp-tile';
    if (tile.index === armedIndex) cell.classList.add('armed');
    if (result) cell.classList.add('done');
    cell.title = result ? `Tile ${tile.index + 1} upscaled` : `Tile ${tile.index + 1}`;

    if (shownBase64) {
      const img = document.createElement('img');
      img.className = 'sp-tile-img';
      img.src = ensurePngDataUrl(shownBase64);
      img.alt = `Tile ${tile.index + 1}`;
      cell.appendChild(img);
    }

    const badge = document.createElement('span');
    badge.className = 'sp-tile-badge';
    badge.textContent = `#${tile.index + 1}`;
    cell.appendChild(badge);

    if (result) {
      const clearBtn = document.createElement('button');
      clearBtn.className = 'sp-tile-clear-btn';
      clearBtn.textContent = 'Clear';
      clearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void clearTile(tile.index);
      });
      cell.appendChild(clearBtn);
    } else if (sourceBase64) {
      const copyBtn = document.createElement('button');
      copyBtn.className = 'sp-tile-copy-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void armTile(tile.index);
        void copyImageToClipboard(sourceBase64, copyBtn);
      });
      cell.appendChild(copyBtn);

      makeElementDraggable(cell, sourceBase64, `tile_${tile.index + 1}.png`);
      cell.addEventListener('dragstart', () => {
        void armTile(tile.index);
      });
    }

    cell.addEventListener('click', () => void armTile(tile.index));
    cell.addEventListener('dragenter', () => cell.classList.add('drag-over'));
    cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
    cell.addEventListener('drop', (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      cell.classList.remove('drag-over');
      void armTile(tile.index).then(() => handleDataTransferDrop(e.dataTransfer));
    });

    tilesGrid.appendChild(cell);
  }
}

async function armTile(tileIndex: number): Promise<void> {
  if (!activeSession || activeSession.armedTile === tileIndex) return;
  activeSession.armedTile = tileIndex;
  renderTiles();
  await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: activeSession }).catch(() => {});
}

async function clearTile(tileIndex: number): Promise<void> {
  if (!activeSession) return;
  const result = getTileResult(activeSession, tileIndex);
  if (!result) return;
  activeSession.armedTile = tileIndex;
  await removeVariation(result.id);
}

function addVariation(session: ManualSession, dataUrl: string): boolean {
  if (session.variations.some((v) => v.base64 === dataUrl)) return false;
  const variation: ManualVariation = {
    id: `var_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    base64: dataUrl,
    timestamp: Date.now(),
  };
  if (isUpscaleSession(session)) {
    placeVariationInTile(session, variation);
  } else {
    session.variations.push(variation);
  }
  return true;
}

function measureVariations(variations: ManualVariation[]): Promise<ManualVariation[]> {
  return Promise.all(
    variations.map(
      (v) =>
        new Promise<ManualVariation>((resolve) => {
          const img = new Image();
          img.onload = () => resolve({ ...v, width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => resolve(v);
          img.src = ensurePngDataUrl(v.base64 || '');
        })
    )
  );
}

async function removeVariation(variationId: string): Promise<void> {
  if (!activeSession) return;
  activeSession.variations = activeSession.variations.filter((v) => v.id !== variationId);
  await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: activeSession });
  renderVariations();
  chrome.runtime.sendMessage({ type: 'MANUAL_VARIATION_REMOVED', variationId }).catch(() => {});
}

function setupEventListeners(): void {
  btnSendPs?.addEventListener('click', async () => {
    const session = activeSession;
    if (!session || session.variations.length === 0 || !btnSendPs || !btnSendPsLabel) return;
    btnSendPs.disabled = true;
    btnSendPsLabel.textContent = 'Sending...';

    const variations = isUpscaleSession(session)
      ? await measureVariations(session.variations)
      : session.variations;

    chrome.runtime.sendMessage(
      {
        type: 'MANUAL_FINISH_JOB',
        jobId: session.jobId,
        variations,
      },
      (res?: { success?: boolean; error?: string }) => {
        if (res?.success) {
          activeSession = null;
          renderSession();
        } else {
          restoreSendButton();
          if (res?.error) {
            alert(res.error);
          }
        }
      }
    );
  });

  btnDiscard?.addEventListener('click', () => {
    if (!confirm('Discard session?')) return;
    chrome.runtime.sendMessage({ type: 'MANUAL_DISCARD_SESSION' }, () => {
      activeSession = null;
      renderSession();
    });
  });

  btnStartManualIdle?.addEventListener('click', () => {
    void ensureActiveSession();
  });

  setupDropzoneAndUpload();
}

async function ensureActiveSession(): Promise<ManualSession> {
  if (!activeSession) {
    activeSession = {
      jobId: `manual_${Date.now()}`,
      mode: 'inpaint',
      variations: [],
      startTime: Date.now(),
    };
    renderSession();
    await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: activeSession }).catch(() => {});
  }
  return activeSession;
}

function handleDataTransferDrop(dt: DataTransfer | null): void {
  if (!dt) return;
  const files = dt.files;
  if (files && files.length > 0) {
    void processUploadedFiles(Array.from(files));
    return;
  }

  const uriList = dt.getData('text/uri-list');
  const url = uriList || dt.getData('URL') || dt.getData('text/plain');
  if (
    url &&
    (url.startsWith('data:') ||
      url.startsWith('http://') ||
      url.startsWith('https://') ||
      url.startsWith('blob:'))
  ) {
    void processDroppedUrl(url);
  }
}

function setupDropzoneAndUpload(): void {
  toggleAutoIntercept?.addEventListener('change', async () => {
    const enabled = toggleAutoIntercept.checked;
    await chrome.storage.local.set({ [STORAGE_KEYS.AUTO_INTERCEPT]: enabled });
    updateAutoInterceptUI(enabled);
  });

  btnBrowseFiles?.addEventListener('click', (e) => {
    e.stopPropagation();
    manualFileInput?.click();
  });

  variationsDropzone?.addEventListener('click', (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (!target?.closest('#btn-browse-files')) {
      manualFileInput?.click();
    }
  });

  manualFileInput?.addEventListener('change', () => {
    if (manualFileInput.files && manualFileInput.files.length > 0) {
      void processUploadedFiles(Array.from(manualFileInput.files));
      manualFileInput.value = '';
    }
  });

  variationsDropzone?.addEventListener('dragenter', () => {
    variationsDropzone.classList.add('drag-over');
  });

  variationsDropzone?.addEventListener('dragleave', (e) => {
    const related = e.relatedTarget instanceof Node ? e.relatedTarget : null;
    if (!related || !variationsDropzone.contains(related)) {
      variationsDropzone.classList.remove('drag-over');
    }
  });

  window.addEventListener('dragover', (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  });

  window.addEventListener('drop', (e: DragEvent) => {
    e.preventDefault();
    variationsDropzone?.classList.remove('drag-over');
    handleDataTransferDrop(e.dataTransfer);
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      let res = typeof reader.result === 'string' ? reader.result : '';
      if (res.startsWith('data:application/octet-stream;base64,')) {
        res = res.replace('data:application/octet-stream;base64,', 'data:image/png;base64,');
      }
      resolve(res);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function processUploadedFiles(files: File[]): Promise<void> {
  const session = await ensureActiveSession();

  const imageFiles = files.filter((f) => {
    const lowerName = f.name.toLowerCase();
    return (
      f.type.startsWith('image/') ||
      SUPPORTED_IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext)) ||
      (!f.type && f.size > 0)
    );
  });

  if (imageFiles.length === 0) {
    return;
  }

  if (!Array.isArray(session.variations)) {
    session.variations = [];
  }

  let addedCount = 0;
  for (const file of imageFiles) {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (dataUrl.startsWith('data:')) {
        const cleanDataUrl = dataUrl.startsWith('data:image/')
          ? dataUrl
          : dataUrl.replace(/^data:[^;]+;base64,/, 'data:image/png;base64,');

        if (addVariation(session, cleanDataUrl)) addedCount++;
      }
    } catch (err: unknown) {
      console.warn('[Pluga SidePanel] Failed reading uploaded file:', file.name, err);
    }
  }

  if (addedCount > 0) {
    activeSession = session;
    renderVariations();
    await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: activeSession }).catch(() => {});
  }
}

async function processDroppedUrl(url: string): Promise<void> {
  const session = await ensureActiveSession();
  try {
    if (url.startsWith('data:')) {
      if (!Array.isArray(session.variations)) session.variations = [];
      const cleanDataUrl = url.startsWith('data:image/')
        ? url
        : url.replace(/^data:[^;]+;base64,/, 'data:image/png;base64,');
      if (addVariation(session, cleanDataUrl)) {
        activeSession = session;
        renderVariations();
        await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: activeSession }).catch(() => {});
      }
      return;
    }

    const resp = await fetch(url);
    const blob = await resp.blob();
    const file = new File([blob], 'dropped_image.png', { type: blob.type || 'image/png' });
    await processUploadedFiles([file]);
  } catch (err: unknown) {
    console.warn('[Pluga SidePanel] Failed processing dropped image URL:', err);
  }
}
