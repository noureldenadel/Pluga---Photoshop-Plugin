import {
  base64ToBytes,
  bytesToBase64,
  calculateCropBounds,
  convertFloat32ToRgba16,
  convertFloat32ToRgba8,
  detectImageExtension,
  encodeRgba16ToPngBase64,
  encodeRgbaToPngBase64,
  ensurePngDataUrl,
  generateLayerName,
  getTileSeamEdges,
  MIN_IMAGE_BASE64_LENGTH,
  normalizePhotoshop16ToRgba16,
  normalizePhotoshop16ToRgba8,
  normalizeToRgba8,
  type AspectRatioType,
  type BoundingBox,
  type ContextPreset,
  type CropResult,
  type DocumentBitDepth,
  type DocumentDimensions,
  type ExportAlphaMode,
  type HdrExportMode,
  type Job,
  type JobResultVariant,
  type ReferenceLayer,
  type SeamEdges,
  type SourceType,
  type UpscaleTile,
} from '@pluga/protocol';

// ================= Structural UXP & Photoshop Interfaces ================= //

type PsUnitValue = number | { value?: number; _value?: number };

interface PsBounds {
  left?: PsUnitValue;
  top?: PsUnitValue;
  right?: PsUnitValue;
  bottom?: PsUnitValue;
}

interface PsLayer {
  id: number;
  name: string;
  bounds?: PsBounds;
  layers?: PsLayer[];
  scale?: (scaleX: number, scaleY: number, anchor: unknown) => Promise<void>;
  translate?: (deltaX: number, deltaY: number) => Promise<void>;
}

interface PsDocument {
  id: number;
  title?: string;
  width?: number;
  height?: number;
  resolution?: PsUnitValue;
  bitsPerChannel?: number | string;
  activeLayers?: PsLayer[];
  layers?: PsLayer[];
}

interface PsDocumentsCollection extends Iterable<PsDocument> {
  add: (options: {
    width: number;
    height: number;
    resolution: number;
    name: string;
  }) => Promise<PsDocument>;
}

interface PsApp {
  activeDocument: PsDocument | null;
  documents?: PsDocumentsCollection;
}

interface PsCore {
  executeAsModal: <T>(
    targetFunction: () => Promise<T>,
    options: { commandName: string }
  ) => Promise<T>;
}

interface BatchPlayResult {
  bounds?: PsBounds;
  selection?: PsBounds;
  layerID?: number;
  depth?: number;
  resolution?: PsUnitValue;
  [key: string]: unknown;
}

interface PsAction {
  batchPlay: (
    descriptors: Record<string, unknown>[],
    options: { synchronousExecution?: boolean }
  ) => Promise<BatchPlayResult[]>;
  addNotificationListener?: (events: string[], listener: () => void) => void;
  removeNotificationListener?: (events: string[], listener: () => void) => void;
}

interface PsImageData {
  width?: number;
  height?: number;
  components?: number;
  componentSize?: number;
  getData: () => Promise<Uint8Array | Uint16Array | Float32Array>;
  dispose: () => void;
}

interface PsPixelsResult {
  imageData: PsImageData;
  sourceBounds?: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  };
}

interface PsImaging {
  getPixels: (options: Record<string, unknown>) => Promise<PsPixelsResult>;
  encodeImageData: (options: {
    imageData: PsImageData;
    base64?: boolean;
  }) => Promise<string | Uint8Array>;
  decodeImageData: (options: { data: string }) => Promise<{ imageData: PsImageData }>;
  putPixels: (options: Record<string, unknown>) => Promise<void>;
}

interface PsConstants {
  AnchorPosition?: {
    TOPLEFT?: unknown;
  };
}

interface PsModule {
  app?: PsApp;
  core?: PsCore;
  action?: PsAction;
  imaging?: PsImaging;
  constants?: PsConstants;
}

interface UxpFileEntry {
  name: string;
  nativePath?: string;
  write: (data: ArrayBufferLike, options?: { format?: unknown }) => Promise<void>;
  read: (options: { format: unknown }) => Promise<ArrayBuffer>;
  delete: () => Promise<void>;
}

interface UxpFolderEntry {
  nativePath: string;
  createFile: (name: string, options?: { overwrite?: boolean }) => Promise<UxpFileEntry>;
  getEntries: () => Promise<UxpFileEntry[]>;
}

interface UxpModule {
  storage?: {
    formats?: {
      binary?: unknown;
    };
    localFileSystem?: {
      getTemporaryFolder: () => Promise<UxpFolderEntry>;
      createSessionToken: (file: UxpFileEntry) => Promise<string>;
    };
  };
}

declare const require: ((moduleName: string) => unknown) | undefined;

interface RequireHost {
  require?: (moduleName: string) => unknown;
}

function loadRuntimeModule<T>(moduleName: 'photoshop' | 'uxp'): T | null {
  try {
    if (typeof require === 'function') {
      return require(moduleName) as T;
    }
    if (typeof window !== 'undefined') {
      const winReq = (window as unknown as RequireHost).require;
      if (typeof winReq === 'function') {
        return winReq(moduleName) as T;
      }
    }
    if (typeof globalThis !== 'undefined') {
      const globReq = (globalThis as unknown as RequireHost).require;
      if (typeof globReq === 'function') {
        return globReq(moduleName) as T;
      }
    }
  } catch {
    // Module unavailable outside Adobe UXP
  }
  return null;
}

let psApp: PsApp | null = null;
let psCore: PsCore | null = null;
let psAction: PsAction | null = null;
let psImaging: PsImaging | null = null;
let psConstants: PsConstants | null = null;

function initPhotoshop(): void {
  if (psApp) return;
  const ps = loadRuntimeModule<PsModule>('photoshop');
  if (ps?.app) {
    psApp = ps.app;
    psCore = ps.core ?? null;
    psAction = ps.action ?? null;
    psImaging = ps.imaging ?? null;
    psConstants = ps.constants ?? null;
  }
}

initPhotoshop();

export interface SelectionExportResult {
  docId: number;
  docDimensions: DocumentDimensions;
  selectionBounds: BoundingBox;
  cropResult: CropResult;
  inputBase64: string;
}

export interface CanvasSelectionInfo {
  hasDocument: boolean;
  docId?: number;
  docTitle?: string;
  hasSelection: boolean;
  docDimensions?: DocumentDimensions;
  selectionBounds?: BoundingBox;
  activeLayerName?: string;
  bitDepth?: DocumentBitDepth;
}

export interface DocumentColorInfo {
  bitDepth: DocumentBitDepth;
  resolution: number;
}

type ExtractedRgbaBuffer =
  | { bitDepth: 8; data: Uint8Array }
  | { bitDepth: 16; data: Uint16Array };

const SRGB_COLOR_PROFILE = 'sRGB IEC61966-2.1';

interface PixelBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  w: number;
  h: number;
}

const FALLBACK_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function parseUnitValue(v: PsUnitValue | undefined, fallback = 0): number {
  if (typeof v === 'number') return v;
  if (!v) return fallback;
  if (typeof v.value === 'number') return v.value;
  if (typeof v._value === 'number') return v._value;
  return fallback;
}

export function parseBitDepth(raw: unknown): DocumentBitDepth {
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as { _value?: unknown; value?: unknown };
    if (obj._value !== undefined) return parseBitDepth(obj._value);
    if (obj.value !== undefined) return parseBitDepth(obj.value);
    return 8;
  }
  if (raw === 32) return 32;
  if (raw === 16) return 16;
  if (raw === 8) return 8;
  if (typeof raw === 'string') {
    const normalized = raw.toLowerCase();
    if (normalized.includes('32') || normalized.includes('thirtytwo')) return 32;
    if (normalized.includes('16') || normalized.includes('sixteen')) return 16;
  }
  return 8;
}

function applyWhiteMatteInPlace(rgba: Uint8Array): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a === 255) continue;
    if (a === 0) {
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
      rgba[i + 3] = 255;
    } else {
      const alpha = a / 255;
      const inv = 255 * (1 - alpha);
      rgba[i] = Math.round(rgba[i] * alpha + inv);
      rgba[i + 1] = Math.round(rgba[i + 1] * alpha + inv);
      rgba[i + 2] = Math.round(rgba[i + 2] * alpha + inv);
      rgba[i + 3] = 255;
    }
  }
}

function applyWhiteMatte16InPlace(rgba16: Uint16Array): void {
  for (let i = 0; i < rgba16.length; i += 4) {
    const a = rgba16[i + 3];
    if (a === 65535) continue;
    if (a === 0) {
      rgba16[i] = 65535;
      rgba16[i + 1] = 65535;
      rgba16[i + 2] = 65535;
      rgba16[i + 3] = 65535;
    } else {
      const alpha = a / 65535;
      const inv = 65535 * (1 - alpha);
      rgba16[i] = Math.round(rgba16[i] * alpha + inv);
      rgba16[i + 1] = Math.round(rgba16[i + 1] * alpha + inv);
      rgba16[i + 2] = Math.round(rgba16[i + 2] * alpha + inv);
      rgba16[i + 3] = 65535;
    }
  }
}

function encodeExtractedRgba(
  buf: ExtractedRgbaBuffer,
  width: number,
  height: number,
  exportAlphaMode: ExportAlphaMode
): string {
  if (buf.bitDepth === 16) {
    if (exportAlphaMode === 'white_matte') {
      applyWhiteMatte16InPlace(buf.data);
    }
    return encodeRgba16ToPngBase64(buf.data, width, height);
  }
  if (exportAlphaMode === 'white_matte') {
    applyWhiteMatteInPlace(buf.data);
  }
  return encodeRgbaToPngBase64(buf.data, width, height);
}

function resampleRgbaBilinear<T extends Uint8Array | Uint16Array>(
  src: T,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): T {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = (
    src instanceof Uint16Array
      ? new Uint16Array(dstW * dstH * 4)
      : new Uint8Array(dstW * dstH * 4)
  ) as T;
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const srcY = Math.min(srcH - 1, Math.max(0, (y + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(srcY);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const wy = srcY - y0;

    for (let x = 0; x < dstW; x++) {
      const srcX = Math.min(srcW - 1, Math.max(0, (x + 0.5) * xRatio - 0.5));
      const x0 = Math.floor(srcX);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const wx = srcX - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const dstIdx = (y * dstW + x) * 4;

      for (let c = 0; c < 4; c++) {
        const topVal = src[i00 + c] * (1 - wx) + src[i10 + c] * wx;
        const botVal = src[i01 + c] * (1 - wx) + src[i11 + c] * wx;
        dst[dstIdx + c] = Math.round(topVal * (1 - wy) + botVal * wy);
      }
    }
  }
  return dst;
}

export class PhotoshopService {
  public static isUxp(): boolean {
    initPhotoshop();
    return Boolean(psApp);
  }

  /**
   * Writes raw base64 data to UXP temporary storage, places it via placeEvent,
   * optionally rasterizes it, and deterministically removes the temporary file.
   */
  private static async placeBase64ImageAsLayer(
    rawBase64: string,
    filenamePrefix: string,
    asSmartObject = false
  ): Promise<boolean> {
    if (!rawBase64 || typeof rawBase64 !== 'string') return false;

    const cleanBase64 = rawBase64
      .replace(/^data:.*?;base64,/, '')
      .replace(/[\r\n\s]/g, '');

    if (cleanBase64.length < MIN_IMAGE_BASE64_LENGTH) return false;

    const uxp = loadRuntimeModule<UxpModule>('uxp');
    const fs = uxp?.storage?.localFileSystem;
    if (!fs || !psAction) return false;

    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(cleanBase64);
    } catch (decodeErr: unknown) {
      console.warn(`[PhotoshopService] Base64 decode failed for ${filenamePrefix}:`, decodeErr);
      return false;
    }

    if (bytes.byteLength < MIN_IMAGE_BASE64_LENGTH) return false;

    const ext = detectImageExtension(bytes);

    let tempFile: UxpFileEntry | null = null;
    try {
      const tempFolder = await fs.getTemporaryFolder();
      tempFile = await tempFolder.createFile(`${filenamePrefix}_${Date.now()}.${ext}`, {
        overwrite: true,
      });
      await tempFile.write(bytes.buffer, {
        format: uxp?.storage?.formats?.binary || 'binary',
      });
      const token = await fs.createSessionToken(tempFile);

      await psAction.batchPlay(
        [
          {
            _obj: 'placeEvent',
            null: { _path: token, _kind: 'local' },
            linked: false,
          },
        ],
        { synchronousExecution: true }
      );

      if (!asSmartObject) {
        try {
          await psAction.batchPlay(
            [
              {
                _obj: 'rasterizeLayer',
                _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
              },
            ],
            { synchronousExecution: true }
          );
        } catch {
          // Ignore if layer is already rasterized
        }
      }
      return true;
    } catch (err: unknown) {
      console.warn(`[PhotoshopService] placeBase64ImageAsLayer failed for ${filenamePrefix}:`, err);
      return false;
    } finally {
      if (tempFile) {
        await tempFile.delete().catch(() => {});
      }
    }
  }

  public static async getActiveLayerBounds(): Promise<PixelBounds | null> {
    if (!this.isUxp()) return null;

    try {
      const activeLayer = psApp?.activeDocument?.activeLayers?.[0];
      if (activeLayer?.bounds) {
        const b = activeLayer.bounds;
        const left = parseUnitValue(b.left);
        const top = parseUnitValue(b.top);
        const right = parseUnitValue(b.right);
        const bottom = parseUnitValue(b.bottom);
        const w = Math.max(0, Math.round(right - left));
        const h = Math.max(0, Math.round(bottom - top));
        if (w > 0 && h > 0) {
          return {
            left: Math.round(left),
            top: Math.round(top),
            right: Math.round(right),
            bottom: Math.round(bottom),
            w,
            h,
          };
        }
      }
    } catch (e: unknown) {
      console.warn('[PhotoshopService] DOM bounds query notice:', e);
    }

    if (psAction) {
      try {
        const result = await psAction.batchPlay(
          [
            {
              _obj: 'get',
              _target: [
                { _property: 'bounds' },
                { _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' },
              ],
            },
          ],
          { synchronousExecution: true }
        );

        const boundsObj = result[0]?.bounds;
        if (boundsObj) {
          const left = parseUnitValue(boundsObj.left);
          const top = parseUnitValue(boundsObj.top);
          const right = parseUnitValue(boundsObj.right);
          const bottom = parseUnitValue(boundsObj.bottom);
          return {
            left: Math.round(left),
            top: Math.round(top),
            right: Math.round(right),
            bottom: Math.round(bottom),
            w: Math.max(0, Math.round(right - left)),
            h: Math.max(0, Math.round(bottom - top)),
          };
        }
      } catch (err: unknown) {
        console.warn('[PhotoshopService] batchPlay bounds query notice:', err);
      }
    }

    return null;
  }

  private static async getDocumentColorInfo(doc?: PsDocument | null): Promise<DocumentColorInfo> {
    const targetDoc = doc ?? psApp?.activeDocument;
    if (!targetDoc) return { bitDepth: 8, resolution: 72 };

    let bitDepth: DocumentBitDepth =
      targetDoc.bitsPerChannel !== undefined ? parseBitDepth(targetDoc.bitsPerChannel) : 8;
    let resolution = parseUnitValue(targetDoc.resolution, 72);

    if (psAction && (targetDoc.bitsPerChannel === undefined || targetDoc.resolution === undefined)) {
      try {
        const docRef = { _ref: 'document', _id: targetDoc.id };
        const res = await psAction.batchPlay(
          [
            { _obj: 'get', _target: [{ _property: 'depth' }, docRef] },
            { _obj: 'get', _target: [{ _property: 'resolution' }, docRef] },
          ],
          { synchronousExecution: true }
        );
        if (targetDoc.bitsPerChannel === undefined && res[0]?.depth !== undefined) {
          bitDepth = parseBitDepth(res[0].depth);
        }
        if (targetDoc.resolution === undefined && res[1]?.resolution !== undefined) {
          resolution = parseUnitValue(res[1].resolution, 72);
        }
      } catch {
        // Use DOM or default metadata if batchPlay query is unavailable
      }
    }

    return {
      bitDepth,
      resolution: resolution > 0 ? Math.round(resolution) : 72,
    };
  }

  private static async extractLayerPixelsBase64(
    doc: PsDocument,
    layerId: number,
    bounds: PixelBounds,
    exportAlphaMode: ExportAlphaMode = 'alpha',
    hdrExportMode: HdrExportMode = 'standard',
    export16BitPng = false
  ): Promise<string> {
    const { bitDepth } = await this.getDocumentColorInfo(doc);
    const shouldSkipQuickExport =
      exportAlphaMode === 'white_matte' || bitDepth >= 16;

    if (!shouldSkipQuickExport) {
      try {
        const uxp = loadRuntimeModule<UxpModule>('uxp');
        const fs = uxp?.storage?.localFileSystem;
        if (fs && psAction) {
          const tempFolder = await fs.getTemporaryFolder();
          const filesBefore = await tempFolder.getEntries();
          const namesBefore = new Set(filesBefore.map((f) => f.name));

          await psAction.batchPlay(
            [
              {
                _obj: 'exportSelectionAsFileTypePressed',
                null: {
                  _ref: 'layer',
                  _enum: 'ordinal',
                  _value: 'targetEnum',
                },
                fileType: 'png',
                quality: 32,
                metadata: 0,
                destFolder: tempFolder.nativePath,
                sRGB: true,
                openWindow: false,
              },
            ],
            { synchronousExecution: true }
          );

          const filesAfter = await tempFolder.getEntries();
          const newFile = filesAfter.find(
            (f) => !namesBefore.has(f.name) && f.name.toLowerCase().endsWith('.png')
          );

          if (newFile) {
            try {
              const buffer = await newFile.read({
                format: uxp?.storage?.formats?.binary || 'binary',
              });
              const bytes = new Uint8Array(buffer);
              return `data:image/png;base64,${bytesToBase64(bytes)}`;
            } finally {
              await newFile.delete().catch(() => {});
            }
          }
        }
      } catch (batchPlayErr: unknown) {
        console.warn('[PhotoshopService] Quick export notice:', batchPlayErr);
      }
    }

    if (psImaging && bounds.w > 0 && bounds.h > 0) {
      const extracted = await this.extractCropRgba(
        doc.id,
        { x: bounds.left, y: bounds.top, w: bounds.w, h: bounds.h },
        bounds.w,
        bounds.h,
        bitDepth,
        hdrExportMode,
        export16BitPng,
        layerId
      );
      if (extracted) {
        return encodeExtractedRgba(extracted, bounds.w, bounds.h, exportAlphaMode);
      }
    }

    return '';
  }

  public static async exportActiveLayerAsReference(
    order: number,
    exportAlphaMode: ExportAlphaMode = 'alpha',
    hdrExportMode: HdrExportMode = 'standard',
    export16BitPng = false
  ): Promise<ReferenceLayer> {
    initPhotoshop();

    if (!this.isUxp() || !psApp?.activeDocument) {
      return {
        id: `ref_${Date.now()}_${order}`,
        layerName: `Ref_Layer_${order}`,
        base64: FALLBACK_PNG_BASE64,
        order,
      };
    }

    const doc = psApp.activeDocument;
    const activeLayer = doc.activeLayers?.[0];
    if (!activeLayer) {
      throw new Error('Select a layer in Photoshop first.');
    }

    const rawLayerName = (activeLayer.name || `Layer_${order}`).trim();
    const layerId = activeLayer.id;
    const bounds = await this.getActiveLayerBounds();

    if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
      throw new Error(`Layer "${rawLayerName}" has empty bounds.`);
    }

    const exportedBase64 = psCore?.executeAsModal
      ? await psCore.executeAsModal(
          () =>
            this.extractLayerPixelsBase64(
              doc,
              layerId,
              bounds,
              exportAlphaMode,
              hdrExportMode,
              export16BitPng
            ),
          { commandName: `Export Reference: ${rawLayerName}` }
        )
      : await this.extractLayerPixelsBase64(
          doc,
          layerId,
          bounds,
          exportAlphaMode,
          hdrExportMode,
          export16BitPng
        );

    if (!exportedBase64 || exportedBase64.length < MIN_IMAGE_BASE64_LENGTH) {
      throw new Error(`Failed to extract pixels for "${rawLayerName}".`);
    }

    return {
      id: `ref_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      layerId,
      layerName: rawLayerName,
      base64: ensurePngDataUrl(exportedBase64),
      order,
    };
  }

  public static async alignActiveLayerToBounds(target: {
    left: number;
    top: number;
    w: number;
    h: number;
  }): Promise<{ left: number; top: number; w: number; h: number } | null> {
    if (!this.isUxp()) return target;

    try {
      const doc = psApp?.activeDocument;
      const activeLayer = doc?.activeLayers?.[0];
      if (!doc || !activeLayer) return null;

      const initialBounds = await this.getActiveLayerBounds();
      if (!initialBounds || initialBounds.w <= 0 || initialBounds.h <= 0) {
        return null;
      }

      const scaleX = (target.w / initialBounds.w) * 100;
      const scaleY = (target.h / initialBounds.h) * 100;

      if (Math.abs(scaleX - 100) > 0.05 || Math.abs(scaleY - 100) > 0.05) {
        let scaled = false;
        if (typeof activeLayer.scale === 'function') {
          try {
            const anchor = psConstants?.AnchorPosition?.TOPLEFT ?? 'topLeft';
            await activeLayer.scale(scaleX, scaleY, anchor);
            scaled = true;
          } catch (domScaleErr: unknown) {
            console.warn('[PhotoshopService] DOM layer.scale notice:', domScaleErr);
          }
        }

        if (!scaled && psAction) {
          try {
            await psAction.batchPlay(
              [
                {
                  _obj: 'transform',
                  _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
                  freeTransformCenterState: { _enum: 'quadCenterState', _value: 'QCSAverage' },
                  width: { _unit: 'percentUnit', _value: scaleX },
                  height: { _unit: 'percentUnit', _value: scaleY },
                  interpolation: { _enum: 'interpolationType', _value: 'bicubic' },
                },
              ],
              { synchronousExecution: true }
            );
          } catch (bpScaleErr: unknown) {
            console.warn('[PhotoshopService] batchPlay transform scale notice:', bpScaleErr);
          }
        }
      }

      const scaledBounds = await this.getActiveLayerBounds();
      if (!scaledBounds) return null;

      const deltaX = Math.round(target.left - scaledBounds.left);
      const deltaY = Math.round(target.top - scaledBounds.top);

      if (Math.abs(deltaX) > 0 || Math.abs(deltaY) > 0) {
        let translated = false;
        if (typeof activeLayer.translate === 'function') {
          try {
            await activeLayer.translate(deltaX, deltaY);
            translated = true;
          } catch (domErr: unknown) {
            console.warn('[PhotoshopService] DOM layer.translate notice:', domErr);
          }
        }

        if (!translated && psAction) {
          try {
            await psAction.batchPlay(
              [
                {
                  _obj: 'move',
                  _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
                  to: {
                    _obj: 'offset',
                    horizontal: { _unit: 'pixelsUnit', _value: deltaX },
                    vertical: { _unit: 'pixelsUnit', _value: deltaY },
                  },
                },
              ],
              { synchronousExecution: true }
            );
          } catch (bpErr: unknown) {
            console.warn('[PhotoshopService] batchPlay move notice:', bpErr);
          }
        }
      }

      let finalBounds = await this.getActiveLayerBounds();
      if (finalBounds && psAction) {
        const deltaX2 = Math.round(target.left - finalBounds.left);
        const deltaY2 = Math.round(target.top - finalBounds.top);
        if (Math.abs(deltaX2) > 0 || Math.abs(deltaY2) > 0) {
          try {
            await psAction.batchPlay(
              [
                {
                  _obj: 'move',
                  _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
                  to: {
                    _obj: 'offset',
                    horizontal: { _unit: 'pixelsUnit', _value: deltaX2 },
                    vertical: { _unit: 'pixelsUnit', _value: deltaY2 },
                  },
                },
              ],
              { synchronousExecution: true }
            );
            finalBounds = await this.getActiveLayerBounds();
          } catch {
            // Secondary subpixel nudge optional
          }
        }
      }

      return finalBounds;
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Error aligning layer:', err);
      return null;
    }
  }

  public static async applyMaskToActiveLayer(
    maskRect: { left: number; top: number; right: number; bottom: number },
    featherPx: number,
    expandPx = 0
  ): Promise<void> {
    if (!this.isUxp() || !psAction) return;

    try {
      await psAction.batchPlay(
        [
          {
            _obj: 'set',
            _target: [{ _ref: 'channel', _property: 'selection' }],
            to: {
              _obj: 'rectangle',
              top: { _unit: 'pixelsUnit', _value: maskRect.top },
              left: { _unit: 'pixelsUnit', _value: maskRect.left },
              bottom: { _unit: 'pixelsUnit', _value: maskRect.bottom },
              right: { _unit: 'pixelsUnit', _value: maskRect.right },
            },
          },
        ],
        { synchronousExecution: true }
      );

      if (expandPx !== 0) {
        try {
          await psAction.batchPlay(
            [
              {
                _obj: expandPx > 0 ? 'expand' : 'contract',
                by: { _unit: 'pixelsUnit', _value: Math.abs(expandPx) },
              },
            ],
            { synchronousExecution: true }
          );
        } catch (expErr: unknown) {
          console.warn('[PhotoshopService] Expand/contract selection notice:', expErr);
        }
      }

      const maskDescriptors: Record<string, unknown>[] = [
        {
          _obj: 'make',
          new: { _class: 'channel' },
          at: { _ref: 'channel', _enum: 'channel', _value: 'mask' },
          using: { _enum: 'userMaskEnabled', _value: 'revealSelection' },
        },
      ];

      if (featherPx > 0) {
        maskDescriptors.push({
          _obj: 'set',
          _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
          to: {
            _obj: 'layer',
            userMaskFeather: { _unit: 'pixelsUnit', _value: featherPx },
          },
        });
      }

      await psAction.batchPlay(maskDescriptors, { synchronousExecution: true });
      await this.deselectCanvasSelection();
    } catch (maskErr: unknown) {
      console.warn('[PhotoshopService] Notice applying layer mask:', maskErr);
    }
  }

  public static async deselectCanvasSelection(): Promise<void> {
    if (!this.isUxp() || !psAction) return;

    try {
      await psAction.batchPlay(
        [
          {
            _obj: 'set',
            _target: [{ _ref: 'channel', _property: 'selection' }],
            to: { _enum: 'ordinal', _value: 'none' },
          },
        ],
        { synchronousExecution: true }
      );
    } catch {
      // Safely ignore if no selection exists
    }
  }

  public static async getActiveSelection(): Promise<{
    docId: number;
    docDimensions: DocumentDimensions;
    selectionBounds: BoundingBox;
  } | null> {
    initPhotoshop();

    if (!psApp?.activeDocument) {
      if (!this.isUxp()) {
        return {
          docId: 1,
          docDimensions: { width: 1024, height: 1024 },
          selectionBounds: { x: 0, y: 0, w: 1024, h: 1024 },
        };
      }
      return null;
    }

    try {
      const doc = psApp.activeDocument;
      const docDimensions: DocumentDimensions = {
        width: Math.round(doc.width || 1024),
        height: Math.round(doc.height || 1024),
      };

      if (!psAction) {
        return {
          docId: doc.id,
          docDimensions,
          selectionBounds: { x: 0, y: 0, w: docDimensions.width, h: docDimensions.height },
        };
      }

      const result = await psAction.batchPlay(
        [
          {
            _obj: 'get',
            _target: [
              { _property: 'selection' },
              { _ref: 'document', _enum: 'ordinal', _value: 'targetEnum' },
            ],
          },
        ],
        { synchronousExecution: true }
      );

      const sel = result[0]?.selection;
      if (!sel) {
        return {
          docId: doc.id,
          docDimensions,
          selectionBounds: {
            x: 0,
            y: 0,
            w: docDimensions.width,
            h: docDimensions.height,
          },
        };
      }

      const top = parseUnitValue(sel.top, 0);
      const left = parseUnitValue(sel.left, 0);
      const bottom = parseUnitValue(sel.bottom, docDimensions.height);
      const right = parseUnitValue(sel.right, docDimensions.width);

      return {
        docId: doc.id,
        docDimensions,
        selectionBounds: {
          x: Math.round(left),
          y: Math.round(top),
          w: Math.max(1, Math.round(right - left)),
          h: Math.max(1, Math.round(bottom - top)),
        },
      };
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Failed to query selection via batchPlay:', err);
      const doc = psApp?.activeDocument;
      if (doc) {
        const w = doc.width || 1024;
        const h = doc.height || 1024;
        return {
          docId: doc.id,
          docDimensions: { width: w, height: h },
          selectionBounds: { x: 0, y: 0, w, h },
        };
      }
      return null;
    }
  }

  public static async getCanvasSelectionInfo(): Promise<CanvasSelectionInfo> {
    initPhotoshop();

    if (!psApp?.activeDocument) {
      if (!this.isUxp()) {
        return {
          hasDocument: true,
          docId: 1,
          docTitle: 'Demo_Retouch.psd',
          hasSelection: true,
          docDimensions: { width: 1920, height: 1080 },
          selectionBounds: { x: 420, y: 280, w: 640, h: 640 },
          activeLayerName: 'Layer 1',
        };
      }
      return { hasDocument: false, hasSelection: false };
    }

    try {
      const doc = psApp.activeDocument;
      const docDimensions: DocumentDimensions = {
        width: Math.round(doc.width || 1024),
        height: Math.round(doc.height || 1024),
      };
      const docTitle = doc.title || 'Untitled';
      const activeLayerName = doc.activeLayers?.[0]?.name || undefined;

      let hasSelection = false;
      let selectionBounds: BoundingBox = {
        x: 0,
        y: 0,
        w: docDimensions.width,
        h: docDimensions.height,
      };

      if (psAction) {
        const result = await psAction.batchPlay(
          [
            {
              _obj: 'get',
              _target: [
                { _property: 'selection' },
                { _ref: 'document', _enum: 'ordinal', _value: 'targetEnum' },
              ],
            },
          ],
          { synchronousExecution: false }
        );

        const sel = result[0]?.selection;
        if (sel && sel.top !== undefined && sel.left !== undefined && sel.bottom !== undefined && sel.right !== undefined) {
          hasSelection = true;
          const top = parseUnitValue(sel.top, 0);
          const left = parseUnitValue(sel.left, 0);
          const bottom = parseUnitValue(sel.bottom, docDimensions.height);
          const right = parseUnitValue(sel.right, docDimensions.width);
          selectionBounds = {
            x: Math.round(left),
            y: Math.round(top),
            w: Math.max(0, Math.round(right - left)),
            h: Math.max(0, Math.round(bottom - top)),
          };
        }
      }

      const { bitDepth } = await this.getDocumentColorInfo(doc);

      return {
        hasDocument: true,
        docId: doc.id,
        docTitle,
        hasSelection,
        docDimensions,
        selectionBounds,
        activeLayerName,
        bitDepth,
      };
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Notice fetching canvas selection info:', err);
      return {
        hasDocument: true,
        docTitle: psApp?.activeDocument?.title || 'Active Document',
        hasSelection: false,
        docDimensions: { width: 1024, height: 1024 },
        selectionBounds: { x: 0, y: 0, w: 1024, h: 1024 },
      };
    }
  }

  public static subscribeToCanvasChanges(onChange: () => void): () => void {
    initPhotoshop();
    let unsubListener: (() => void) | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackInterval: ReturnType<typeof setInterval> | null = null;

    const events = [
      'set',
      'select',
      'open',
      'close',
      'make',
      'delete',
      'convertMode',
      'crop',
      'canvasSize',
      'imageSize',
    ];

    if (psAction && typeof psAction.addNotificationListener === 'function') {
      try {
        const listener = () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            try {
              onChange();
            } catch {
              // Ignore listener callback error
            }
          }, 250);
        };
        psAction.addNotificationListener(events, listener);
        unsubListener = () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          try {
            psAction?.removeNotificationListener?.(events, listener);
          } catch {
            // Ignore cleanup notice
          }
        };
      } catch (e: unknown) {
        console.warn('[PhotoshopService] Could not register action notification listener:', e);
      }
    }

    // Only poll when native Photoshop notification listener is unavailable
    if (!unsubListener && this.isUxp()) {
      fallbackInterval = setInterval(() => {
        try {
          onChange();
        } catch {
          // Ignore fallback poll error
        }
      }, 2000);
    }

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (unsubListener) unsubListener();
      if (fallbackInterval) clearInterval(fallbackInterval);
    };
  }

  private static async fetchPixelsWithProfileFallback(
    options: Record<string, unknown>,
    useSrgbProfile: boolean
  ): Promise<PsPixelsResult> {
    if (!psImaging) {
      throw new Error('Photoshop Imaging API unavailable.');
    }
    const imaging = psImaging;
    const tryGet = async (opts: Record<string, unknown>): Promise<PsPixelsResult> => {
      if (!useSrgbProfile) {
        return imaging.getPixels(opts);
      }
      try {
        return await imaging.getPixels({
          ...opts,
          colorProfile: SRGB_COLOR_PROFILE,
        });
      } catch {
        // Retry without explicit profile if the active document mode rejects sRGB conversion
        return imaging.getPixels(opts);
      }
    };

    try {
      return await tryGet(options);
    } catch (firstErr) {
      if (options.componentSize !== undefined && options.componentSize !== -1) {
        return tryGet({ ...options, componentSize: -1 });
      }
      throw firstErr;
    }
  }

  /**
   * Extracts normalized RGBA pixels (8-bit or opt-in 16-bit) for either the full composite
   * (`layerId === undefined`) or a specific layer (`layerId !== undefined`), handling 1–4
   * component buffers, wide-gamut sRGB conversion, and 32-bit HDR transfer curves.
   */
  private static async extractCropRgba(
    docId: number,
    crop: BoundingBox,
    finalWidth: number,
    finalHeight: number,
    docBitDepth: DocumentBitDepth = 8,
    hdrExportMode: HdrExportMode = 'standard',
    export16BitPng = false,
    layerId?: number
  ): Promise<ExtractedRgbaBuffer | null> {
    if (!psImaging) return null;

    const want16BitOutput = export16BitPng && docBitDepth >= 16;
    const emptyOutput = (): ExtractedRgbaBuffer =>
      want16BitOutput
        ? { bitDepth: 16, data: new Uint16Array(finalWidth * finalHeight * 4) }
        : { bitDepth: 8, data: new Uint8Array(finalWidth * finalHeight * 4) };

    const requestComponentSize: DocumentBitDepth = docBitDepth;
    const useSrgbProfile = requestComponentSize !== 32;

    let pixels: PsPixelsResult | null = null;
    try {
      const options: Record<string, unknown> = {
        documentID: docId,
        sourceBounds: {
          left: crop.x,
          top: crop.y,
          right: crop.x + crop.w,
          bottom: crop.y + crop.h,
        },
        colorSpace: 'RGB',
        componentSize: requestComponentSize,
      };

      if (layerId !== undefined) {
        options.layerID = layerId;
      } else {
        options.targetSize = { width: finalWidth, height: finalHeight };
      }

      pixels = await this.fetchPixelsWithProfileFallback(options, useSrgbProfile);
      const rawBuffer = await pixels.imageData.getData();
      if (!rawBuffer || rawBuffer.length === 0) {
        return emptyOutput();
      }

      const sb = pixels.sourceBounds;
      const srcLeft = sb ? Math.round(sb.left) : crop.x;
      const srcTop = sb ? Math.round(sb.top) : crop.y;
      const fallbackW =
        layerId === undefined
          ? finalWidth
          : sb
          ? Math.max(0, Math.round(sb.right - sb.left))
          : crop.w;
      const fallbackH =
        layerId === undefined
          ? finalHeight
          : sb
          ? Math.max(0, Math.round(sb.bottom - sb.top))
          : crop.h;
      const srcW = pixels.imageData.width || fallbackW;
      const srcH = pixels.imageData.height || fallbackH;

      if (srcW <= 0 || srcH <= 0) {
        return emptyOutput();
      }

      const inferredComponents = Math.round(rawBuffer.length / (srcW * srcH));
      const components = pixels.imageData.components || inferredComponents;
      if (components < 1 || components > 4 || rawBuffer.length < srcW * srcH * components) {
        return emptyOutput();
      }

      let normalized: ExtractedRgbaBuffer;
      if (rawBuffer instanceof Float32Array) {
        normalized = want16BitOutput
          ? {
              bitDepth: 16,
              data: convertFloat32ToRgba16(rawBuffer, srcW, srcH, components, hdrExportMode),
            }
          : {
              bitDepth: 8,
              data: convertFloat32ToRgba8(rawBuffer, srcW, srcH, components, hdrExportMode),
            };
      } else if (rawBuffer instanceof Uint16Array) {
        normalized = want16BitOutput
          ? {
              bitDepth: 16,
              data: normalizePhotoshop16ToRgba16(rawBuffer, srcW, srcH, components),
            }
          : {
              bitDepth: 8,
              data: normalizePhotoshop16ToRgba8(rawBuffer, srcW, srcH, components),
            };
      } else {
        normalized = {
          bitDepth: 8,
          data: normalizeToRgba8(rawBuffer, srcW, srcH, components),
        };
      }

      const isExactTargetBuffer =
        layerId === undefined &&
        srcW === finalWidth &&
        srcH === finalHeight &&
        (!sb ||
          (Math.round(sb.left) === crop.x &&
            Math.round(sb.top) === crop.y &&
            Math.round(sb.right - sb.left) === crop.w &&
            Math.round(sb.bottom - sb.top) === crop.h));

      if (isExactTargetBuffer) {
        return normalized;
      }

      const offsetX = srcLeft - crop.x;
      const offsetY = srcTop - crop.y;
      if (normalized.bitDepth === 16) {
        const unscaledCrop = this.blitIntoCrop(
          normalized.data,
          new Uint16Array(crop.w * crop.h * 4),
          srcW,
          srcH,
          crop.w,
          crop.h,
          offsetX,
          offsetY
        );
        return {
          bitDepth: 16,
          data: resampleRgbaBilinear(unscaledCrop, crop.w, crop.h, finalWidth, finalHeight),
        };
      }

      const unscaledCrop = this.blitIntoCrop(
        normalized.data,
        new Uint8Array(crop.w * crop.h * 4),
        srcW,
        srcH,
        crop.w,
        crop.h,
        offsetX,
        offsetY
      );

      return {
        bitDepth: 8,
        data: resampleRgbaBilinear(unscaledCrop, crop.w, crop.h, finalWidth, finalHeight),
      };
    } catch {
      // Layer may have zero pixels intersecting crop bounds; return transparent crop buffer
      if (layerId !== undefined) {
        return emptyOutput();
      }
      return null;
    } finally {
      pixels?.imageData.dispose();
    }
  }

  private static blitIntoCrop<T extends Uint8Array | Uint16Array>(
    src: T,
    dst: T,
    srcW: number,
    srcH: number,
    cropW: number,
    cropH: number,
    offsetX: number,
    offsetY: number
  ): T {
    for (let sy = 0; sy < srcH; sy++) {
      const dy = sy + offsetY;
      if (dy < 0 || dy >= cropH) continue;
      const copyStartX = Math.max(0, -offsetX);
      const copyEndX = Math.min(srcW, cropW - offsetX);
      if (copyEndX <= copyStartX) continue;
      const srcStart = (sy * srcW + copyStartX) * 4;
      const srcEnd = (sy * srcW + copyEndX) * 4;
      const dstStart = (dy * cropW + (copyStartX + offsetX)) * 4;
      if (src instanceof Uint16Array && dst instanceof Uint16Array) {
        dst.set(src.subarray(srcStart, srcEnd), dstStart);
      } else if (src instanceof Uint8Array && dst instanceof Uint8Array) {
        dst.set(src.subarray(srcStart, srcEnd), dstStart);
      }
    }
    return dst;
  }

  private static async restoreSelectedLayerIds(layerIds: number[]): Promise<void> {
    if (!psAction || layerIds.length === 0) return;
    try {
      await psAction.batchPlay(
        [
          {
            _obj: 'select',
            _target: [{ _ref: 'layer', _id: layerIds[0] }],
            makeVisible: false,
          },
        ],
        { synchronousExecution: true }
      );
      for (let i = 1; i < layerIds.length; i++) {
        await psAction.batchPlay(
          [
            {
              _obj: 'select',
              _target: [{ _ref: 'layer', _id: layerIds[i] }],
              selectionModifier: {
                _enum: 'selectionModifierType',
                _value: 'addToSelection',
              },
              makeVisible: false,
            },
          ],
          { synchronousExecution: true }
        );
      }
    } catch {
      // Ignore selection restoration notice
    }
  }

  private static async extractMergedSelectionLayersRgba(
    doc: PsDocument,
    originalLayerIds: number[],
    crop: BoundingBox,
    finalWidth: number,
    finalHeight: number,
    docBitDepth: DocumentBitDepth,
    hdrExportMode: HdrExportMode,
    export16BitPng: boolean
  ): Promise<ExtractedRgbaBuffer | null> {
    if (!psAction) return null;
    let tempLayerId = 0;

    try {
      await psAction.batchPlay(
        [
          {
            _obj: 'duplicate',
            _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
          },
        ],
        { synchronousExecution: true }
      );

      const activeAfterDup = doc.activeLayers ?? [];
      if (activeAfterDup.length > 1 || Boolean(activeAfterDup[0]?.layers)) {
        await psAction.batchPlay([{ _obj: 'mergeLayersNew' }], { synchronousExecution: true });
      }

      tempLayerId = doc.activeLayers?.[0]?.id ?? 0;
      if (!tempLayerId) {
        const res = await psAction.batchPlay(
          [
            {
              _obj: 'get',
              _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
              _property: 'layerID',
            },
          ],
          { synchronousExecution: true }
        );
        tempLayerId = res[0]?.layerID ?? 0;
      }

      if (!tempLayerId) return null;
      return await this.extractCropRgba(
        doc.id,
        crop,
        finalWidth,
        finalHeight,
        docBitDepth,
        hdrExportMode,
        export16BitPng,
        tempLayerId
      );
    } finally {
      if (tempLayerId > 0) {
        await psAction
          .batchPlay([{ _obj: 'delete', _target: [{ _ref: 'layer', _id: tempLayerId }] }], {
            synchronousExecution: true,
          })
          .catch(() => {});
      }
      await this.restoreSelectedLayerIds(originalLayerIds);
    }
  }

  private static async extractSourceRgba(
    doc: PsDocument,
    source: SourceType,
    crop: BoundingBox,
    outW: number,
    outH: number,
    docBitDepth: DocumentBitDepth,
    hdrExportMode: HdrExportMode,
    export16BitPng: boolean
  ): Promise<ExtractedRgbaBuffer | null> {
    if (source === 'visible') {
      return this.extractCropRgba(
        doc.id,
        crop,
        outW,
        outH,
        docBitDepth,
        hdrExportMode,
        export16BitPng
      );
    }

    if (source === 'activeLayer') {
      const activeLayer = doc.activeLayers?.[0];
      if (!activeLayer) return null;
      if (!activeLayer.layers) {
        return this.extractCropRgba(
          doc.id,
          crop,
          outW,
          outH,
          docBitDepth,
          hdrExportMode,
          export16BitPng,
          activeLayer.id
        );
      }
      return this.extractMergedSelectionLayersRgba(
        doc,
        [activeLayer.id],
        crop,
        outW,
        outH,
        docBitDepth,
        hdrExportMode,
        export16BitPng
      );
    }

    const selected = doc.activeLayers ?? [];
    if (selected.length === 1 && !selected[0].layers) {
      return this.extractCropRgba(
        doc.id,
        crop,
        outW,
        outH,
        docBitDepth,
        hdrExportMode,
        export16BitPng,
        selected[0].id
      );
    }
    if (selected.length > 0) {
      return this.extractMergedSelectionLayersRgba(
        doc,
        selected.map((l) => l.id),
        crop,
        outW,
        outH,
        docBitDepth,
        hdrExportMode,
        export16BitPng
      );
    }
    return null;
  }

  /**
   * Exports every upscale tile of the full canvas at native size, honoring `source`,
   * `exportAlphaMode`, `hdrExportMode`, and `export16BitPng`. One modal covers all tiles.
   */
  public static async exportUpscaleTiles(
    tiles: UpscaleTile[],
    source: SourceType = 'visible',
    exportAlphaMode: ExportAlphaMode = 'alpha',
    hdrExportMode: HdrExportMode = 'standard',
    export16BitPng = false
  ): Promise<string[]> {
    initPhotoshop();

    if (!this.isUxp() || !psApp?.activeDocument || !psCore) {
      return tiles.map(() => FALLBACK_PNG_BASE64);
    }

    const activeDoc = psApp.activeDocument;
    if (source !== 'visible' && (!activeDoc.activeLayers || activeDoc.activeLayers.length === 0)) {
      throw new Error('Select a layer in Photoshop first.');
    }

    return await psCore.executeAsModal(
      async () => {
        const doc = psApp?.activeDocument;
        if (!doc) {
          throw new Error('No active document open in Photoshop.');
        }

        const { bitDepth } = await this.getDocumentColorInfo(doc);
        const images: string[] = [];
        for (const tile of tiles) {
          const rgba = await this.extractSourceRgba(
            doc,
            source,
            { x: tile.x, y: tile.y, w: tile.w, h: tile.h },
            tile.w,
            tile.h,
            bitDepth,
            hdrExportMode,
            export16BitPng
          );
          if (!rgba || rgba.data.length < tile.w * tile.h * 4) {
            throw new Error(`Failed to export tile ${tile.index + 1}.`);
          }
          images.push(encodeExtractedRgba(rgba, tile.w, tile.h, exportAlphaMode));
        }
        return images;
      },
      { commandName: 'Pluga: Export Upscale Tiles' }
    );
  }

  /**
   * Places returned upscale tiles (in index order) into the current canvas or a new
   * document, masking interior seams, and groups them into one layer group.
   */
  public static async stitchUpscaleTiles(
    job: Job,
    variants: JobResultVariant[],
    asSmartObject = false
  ): Promise<number> {
    initPhotoshop();
    const upscale = job.upscale;
    if (!upscale || !this.isUxp() || !psCore || !psApp || !psAction) return 0;

    const tilesByIndex = new Map(upscale.tiles.map((t) => [t.index, t]));
    const returned = variants
      .filter((v) => v.tileIndex !== undefined && tilesByIndex.has(v.tileIndex) && v.previewBase64)
      .sort((a, b) => (a.tileIndex ?? 0) - (b.tileIndex ?? 0));
    if (returned.length === 0) return 0;

    const returnedIndices = new Set(returned.map((v) => v.tileIndex as number));
    const measured = returned.find((v) => v.width);
    const scale =
      upscale.output === 'new' && measured?.width
        ? measured.width / (tilesByIndex.get(measured.tileIndex as number)?.w ?? measured.width)
        : 1;

    const openDocs = psApp.documents ? Array.from(psApp.documents) : [];
    const sourceDoc =
      (job.docId ? openDocs.find((d) => d.id === job.docId) : undefined) ?? psApp.activeDocument;
    if (upscale.output === 'current' && !sourceDoc) return 0;

    const action = psAction;
    const docs = psApp.documents;
    const app = psApp;

    return await psCore.executeAsModal(
      async () => {
        let targetDoc = sourceDoc;
        if (upscale.output === 'new') {
          if (!docs) return 0;
          const sourceColorInfo = await this.getDocumentColorInfo(sourceDoc);
          targetDoc = await docs.add({
            width: Math.round(upscale.docWidth * scale),
            height: Math.round(upscale.docHeight * scale),
            resolution: sourceColorInfo.resolution,
            name: `Pluga Upscale ${upscale.cols}x${upscale.rows}`,
          });
          if (sourceColorInfo.bitDepth === 16 || sourceColorInfo.bitDepth === 32) {
            try {
              await action.batchPlay(
                [
                  {
                    _obj: 'convertMode',
                    depth: sourceColorInfo.bitDepth,
                    _options: { dialogOptions: 'dontDisplay' },
                  },
                ],
                { synchronousExecution: true }
              );
            } catch (depthErr: unknown) {
              console.warn('[PhotoshopService] Notice matching new doc bit depth:', depthErr);
            }
          }
        } else if (targetDoc && app.activeDocument?.id !== targetDoc.id) {
          app.activeDocument = targetDoc;
        }
        if (!targetDoc) return 0;

        const layerIds: number[] = [];
        for (const variant of returned) {
          const tile = tilesByIndex.get(variant.tileIndex as number);
          if (!tile || !variant.previewBase64) continue;

          const placed = await this.placeBase64ImageAsLayer(
            variant.previewBase64,
            `pluga_tile_${tile.index}`,
            asSmartObject
          );
          if (!placed) continue;

          const rect = {
            left: Math.round(tile.x * scale),
            top: Math.round(tile.y * scale),
            w: Math.round(tile.w * scale),
            h: Math.round(tile.h * scale),
          };
          await this.alignActiveLayerToBounds(rect);

          const layer = targetDoc.activeLayers?.[0];
          if (layer) {
            layerIds.push(layer.id);
            try {
              layer.name = `Tile ${tile.index + 1}`;
            } catch {
              // Ignore locked layer rename notice
            }
          }

          const edges = getTileSeamEdges(upscale.tiles, tile.index, returnedIndices, upscale.feather);
          await this.applySeamMask(
            { left: rect.left, top: rect.top, right: rect.left + rect.w, bottom: rect.top + rect.h },
            {
              left: Math.round(edges.left * scale),
              top: Math.round(edges.top * scale),
              right: Math.round(edges.right * scale),
              bottom: Math.round(edges.bottom * scale),
            }
          );
        }

        if (layerIds.length > 0) {
          await this.restoreSelectedLayerIds(layerIds);
          try {
            await action.batchPlay(
              [
                {
                  _obj: 'make',
                  _target: [{ _ref: 'layerSection' }],
                  from: { _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' },
                  name: `Pluga Upscale ${upscale.cols}x${upscale.rows}`,
                },
              ],
              { synchronousExecution: true }
            );
          } catch (groupErr: unknown) {
            console.warn('[PhotoshopService] Notice grouping upscale tiles:', groupErr);
          }
        }
        return layerIds.length;
      },
      { commandName: 'Pluga: Stitch Upscale Tiles' }
    );
  }

  /**
   * Masks one tile so only the edges with a non-zero ramp fade out. Hard edges are
   * pushed outside the layer so the feather never softens them.
   */
  private static async applySeamMask(
    rect: { left: number; top: number; right: number; bottom: number },
    edges: SeamEdges
  ): Promise<void> {
    if (!psAction) return;
    const ramps = [edges.left, edges.top, edges.right, edges.bottom].filter((r) => r > 0);
    if (ramps.length === 0) return;

    const radius = Math.max(1, Math.round(Math.min(...ramps) / 2));
    const outside = radius * 3;

    try {
      await psAction.batchPlay(
        [
          {
            _obj: 'set',
            _target: [{ _ref: 'channel', _property: 'selection' }],
            to: {
              _obj: 'rectangle',
              left: { _unit: 'pixelsUnit', _value: rect.left + (edges.left > 0 ? radius : -outside) },
              top: { _unit: 'pixelsUnit', _value: rect.top + (edges.top > 0 ? radius : -outside) },
              right: { _unit: 'pixelsUnit', _value: rect.right - (edges.right > 0 ? radius : -outside) },
              bottom: { _unit: 'pixelsUnit', _value: rect.bottom - (edges.bottom > 0 ? radius : -outside) },
            },
          },
          { _obj: 'feather', radius: { _unit: 'pixelsUnit', _value: radius } },
          {
            _obj: 'make',
            new: { _class: 'channel' },
            at: { _ref: 'channel', _enum: 'channel', _value: 'mask' },
            using: { _enum: 'userMaskEnabled', _value: 'revealSelection' },
          },
        ],
        { synchronousExecution: true }
      );
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Notice applying seam mask:', err);
    } finally {
      await this.deselectCanvasSelection();
    }
  }

  /**
   * Exports selection crop honoring `source` (`visible`, `activeLayer`, `selectedLayers`),
   * `exportAlphaMode`, `hdrExportMode`, and `export16BitPng`.
   */
  public static async exportSelection(
    source: SourceType = 'visible',
    context: ContextPreset = 'none',
    ratio: AspectRatioType = 'auto',
    allowedRatios?: Exclude<AspectRatioType, 'auto'>[],
    exportAlphaMode: ExportAlphaMode = 'alpha',
    hdrExportMode: HdrExportMode = 'standard',
    export16BitPng = false
  ): Promise<SelectionExportResult> {
    initPhotoshop();

    const selInfo = await this.getActiveSelection();
    if (!selInfo) {
      throw new Error('Open a document in Photoshop first.');
    }

    const cropResult = calculateCropBounds(
      selInfo.selectionBounds,
      selInfo.docDimensions,
      context,
      ratio,
      allowedRatios
    );

    if (!this.isUxp() || !psApp?.activeDocument || !psCore) {
      return {
        docId: selInfo.docId,
        docDimensions: selInfo.docDimensions,
        selectionBounds: selInfo.selectionBounds,
        cropResult,
        inputBase64: FALLBACK_PNG_BASE64,
      };
    }

    const activeDoc = psApp.activeDocument;
    if (source === 'activeLayer' && (!activeDoc.activeLayers || activeDoc.activeLayers.length === 0)) {
      throw new Error('Select an active layer in Photoshop first.');
    }
    if (source === 'selectedLayers' && (!activeDoc.activeLayers || activeDoc.activeLayers.length === 0)) {
      throw new Error('Select one or more layers in Photoshop first.');
    }

    return await psCore.executeAsModal(
      async () => {
        const doc = psApp?.activeDocument;
        if (!doc) {
          throw new Error('No active document open in Photoshop.');
        }

        const { bitDepth } = await this.getDocumentColorInfo(doc);
        const crop = cropResult.cropBox;
        const outW = cropResult.finalWidth;
        const outH = cropResult.finalHeight;
        const rgbaBuffer = await this.extractSourceRgba(
          doc,
          source,
          crop,
          outW,
          outH,
          bitDepth,
          hdrExportMode,
          export16BitPng
        );

        let inputBase64 = '';
        if (rgbaBuffer && rgbaBuffer.data.length >= outW * outH * 4) {
          inputBase64 = encodeExtractedRgba(rgbaBuffer, outW, outH, exportAlphaMode);
        } else if (psImaging && source === 'visible') {
          // Secondary fallback via psImaging.encodeImageData
          let pixels: PsPixelsResult | null = null;
          try {
            pixels = await this.fetchPixelsWithProfileFallback(
              {
                documentID: doc.id,
                sourceBounds: {
                  left: crop.x,
                  top: crop.y,
                  right: crop.x + crop.w,
                  bottom: crop.y + crop.h,
                },
                targetSize: { width: outW, height: outH },
                colorSpace: 'RGB',
                componentSize: -1,
              },
              bitDepth !== 32
            );
            const encoded = await psImaging.encodeImageData({
              imageData: pixels.imageData,
              base64: true,
            });
            if (typeof encoded === 'string') {
              inputBase64 = ensurePngDataUrl(encoded);
            } else if (encoded) {
              inputBase64 = `data:image/png;base64,${bytesToBase64(new Uint8Array(encoded))}`;
            }
          } catch (encErr: unknown) {
            console.warn('[PhotoshopService] Fallback encodeImageData notice:', encErr);
          } finally {
            pixels?.imageData.dispose();
          }
        }

        return {
          docId: doc.id,
          docDimensions: selInfo.docDimensions,
          selectionBounds: selInfo.selectionBounds,
          cropResult,
          inputBase64: inputBase64 || FALLBACK_PNG_BASE64,
        };
      },
      { commandName: 'Pluga: Export Selection' }
    );
  }

  public static async insertGenerationLayers(
    job: Job,
    selectedVariantIndex = 0,
    asSmartObject = false
  ): Promise<{ layerIds: number[] }> {
    initPhotoshop();

    if (!this.isUxp() || !psCore || !psApp) {
      return { layerIds: [101, 102, 103, 104] };
    }

    const openDocs = psApp.documents ? Array.from(psApp.documents) : [];
    let targetDoc =
      (job.docId ? openDocs.find((d) => d.id === job.docId) : undefined) || psApp.activeDocument;

    if (!targetDoc && psApp.documents) {
      const docsCollection = psApp.documents;
      try {
        await psCore.executeAsModal(
          async () => {
            targetDoc = await docsCollection.add({
              width: job.cropBounds?.w || 2048,
              height: job.cropBounds?.h || 2048,
              resolution: 72,
              name: 'Pluga Inpaint',
            });
          },
          { commandName: 'Pluga: Create Document' }
        );
      } catch (docErr: unknown) {
        console.warn('[PhotoshopService] Could not auto-create document in modal:', docErr);
      }
    }

    if (!targetDoc) {
      return { layerIds: [] };
    }

    const resolvedTargetDoc = targetDoc;
    const currentActiveDoc = psApp.activeDocument;
    const shouldRestoreActiveTab = Boolean(
      currentActiveDoc && currentActiveDoc.id !== resolvedTargetDoc.id
    );

    try {
      return await psCore.executeAsModal(
        async () => {
          if (shouldRestoreActiveTab && psApp) {
            psApp.activeDocument = resolvedTargetDoc;
          }

          try {
            const doc = resolvedTargetDoc;
            const { bitDepth: targetDocBitDepth } = await this.getDocumentColorInfo(doc);
            const docW = doc.width || 4096;
            const docH = doc.height || 4096;
            const crop = job.cropBounds || { x: 0, y: 0, w: docW, h: docH };
            const layerIds: number[] = [];

            const targetLeft = Math.max(0, Math.round(crop.x));
            const targetTop = Math.max(0, Math.round(crop.y));
            const targetW = Math.max(1, Math.min(Math.round(crop.w || 1024), docW - targetLeft));
            const targetH = Math.max(1, Math.min(Math.round(crop.h || 1024), docH - targetTop));

            const selBounds = job.selectionBounds || crop;
            const maskLeft = Math.max(0, Math.round(selBounds.x));
            const maskTop = Math.max(0, Math.round(selBounds.y));
            const maskW = Math.max(1, Math.min(Math.round(selBounds.w || targetW), docW - maskLeft));
            const maskH = Math.max(1, Math.min(Math.round(selBounds.h || targetH), docH - maskTop));
            const maskRight = maskLeft + maskW;
            const maskBottom = maskTop + maskH;

            for (let i = 0; i < job.results.length; i++) {
              const variant = job.results[i];
              const layerName = generateLayerName(i);
              const isVisible = i === selectedVariantIndex;

              let currentLayerId = 0;
              let layerCreated = false;

              if (variant.previewBase64 && variant.previewBase64.length > MIN_IMAGE_BASE64_LENGTH) {
                const placedSuccess = await this.placeBase64ImageAsLayer(
                  variant.previewBase64,
                  `pluga_var_${i}`,
                  asSmartObject
                );
                if (placedSuccess) {
                  layerCreated = true;
                } else if (psAction) {
                  const layerResult = await psAction.batchPlay(
                    [
                      {
                        _obj: 'make',
                        _target: [{ _ref: 'layer' }],
                        name: layerName,
                      },
                    ],
                    { synchronousExecution: true }
                  );
                  currentLayerId = layerResult[0]?.layerID || doc.activeLayers?.[0]?.id || 0;
                  layerCreated = currentLayerId > 0;

                  // decodeImageData produces 8-bit buffers; only use putPixels fallback on 8-bit documents
                  if (psImaging && currentLayerId && targetDocBitDepth === 8) {
                    try {
                      const cleanB64 = variant.previewBase64
                        .replace(/^data:.*?;base64,/, '')
                        .replace(/[\r\n\s]/g, '');
                      const decoded = await psImaging.decodeImageData({ data: cleanB64 });
                      try {
                        await psImaging.putPixels({
                          documentID: doc.id,
                          layerID: currentLayerId,
                          imageData: decoded.imageData,
                          replace: true,
                          targetBounds: {
                            left: targetLeft,
                            top: targetTop,
                            right: targetLeft + targetW,
                            bottom: targetTop + targetH,
                          },
                        });
                      } finally {
                        decoded.imageData.dispose();
                      }
                    } catch (putErr: unknown) {
                      console.error(`[PhotoshopService] psImaging failed for variant ${i + 1}:`, putErr);
                    }
                  }
                }
              }

              if (!layerCreated) {
                continue;
              }

              const activeLayer = doc.activeLayers?.[0];
              if (activeLayer) {
                currentLayerId = activeLayer.id;
                try {
                  activeLayer.name = layerName;
                } catch {
                  // Ignore locked layer rename notice
                }
              }
              if (!currentLayerId && psAction) {
                try {
                  const getLayerRes = await psAction.batchPlay(
                    [
                      {
                        _obj: 'get',
                        _target: [{ _ref: 'layer', _enum: 'ordinal', _value: 'targetEnum' }],
                        _property: 'layerID',
                      },
                    ],
                    { synchronousExecution: true }
                  );
                  currentLayerId = getLayerRes[0]?.layerID || 0;
                } catch {
                  // Ignore fallback ID query notice
                }
              }

              if (currentLayerId) {
                layerIds.push(currentLayerId);
              }

              await this.alignActiveLayerToBounds({
                left: targetLeft,
                top: targetTop,
                w: targetW,
                h: targetH,
              });

              await this.applyMaskToActiveLayer(
                { left: maskLeft, top: maskTop, right: maskRight, bottom: maskBottom },
                job.mask?.feather || 0,
                job.mask?.expand || 0
              );

              if (currentLayerId > 0 && psAction) {
                try {
                  await psAction.batchPlay(
                    [
                      {
                        _obj: isVisible ? 'show' : 'hide',
                        _target: [{ _ref: 'layer', _id: currentLayerId }],
                      },
                    ],
                    { synchronousExecution: true }
                  );
                } catch {
                  // Ignore initial visibility toggle notice
                }
              }
            }

            if (layerIds[selectedVariantIndex] && psAction) {
              try {
                await psAction.batchPlay(
                  [{ _obj: 'select', _target: [{ _ref: 'layer', _id: layerIds[selectedVariantIndex] }] }],
                  { synchronousExecution: true }
                );
              } catch {
                // Ignore final selection notice
              }
            }

            return { layerIds };
          } finally {
            if (
              shouldRestoreActiveTab &&
              currentActiveDoc &&
              psApp?.documents &&
              Array.from(psApp.documents).some((d) => d.id === currentActiveDoc.id)
            ) {
              psApp.activeDocument = currentActiveDoc;
            }
          }
        },
        { commandName: 'Pluga: Apply Generation' }
      );
    } catch (modalErr: unknown) {
      console.warn('[PhotoshopService] Layer insertion modal error:', modalErr);
      return { layerIds: [] };
    }
  }

  public static async setVariantVisibility(layerIds: number[], activeIndex: number): Promise<void> {
    if (!this.isUxp() || !psCore || !psAction || layerIds.length === 0) return;

    const action = psAction;
    try {
      await psCore.executeAsModal(
        async () => {
          const descriptors: Record<string, unknown>[] = layerIds
            .filter((id) => id > 0)
            .map((id, i) => ({
              _obj: i === activeIndex ? 'show' : 'hide',
              _target: [{ _ref: 'layer', _id: id }],
            }));

          if (layerIds[activeIndex] && layerIds[activeIndex] > 0) {
            descriptors.push({
              _obj: 'select',
              _target: [{ _ref: 'layer', _id: layerIds[activeIndex] }],
            });
          }

          if (descriptors.length > 0) {
            await action.batchPlay(descriptors, { synchronousExecution: true });
          }
        },
        { commandName: 'Pluga: Switch Variant' }
      );
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Notice switching variant visibility:', err);
    }
  }

  public static async setLayersVisibility(layerIds: number[], isVisible: boolean): Promise<void> {
    if (!this.isUxp() || !psCore || !psAction || layerIds.length === 0) return;

    const action = psAction;
    try {
      await psCore.executeAsModal(
        async () => {
          const descriptors = layerIds
            .filter((id) => id > 0)
            .map((id) => ({
              _obj: isVisible ? 'show' : 'hide',
              _target: [{ _ref: 'layer', _id: id }],
            }));
          if (descriptors.length > 0) {
            await action.batchPlay(descriptors, { synchronousExecution: true });
          }
        },
        { commandName: 'Pluga: Toggle Layers Visibility' }
      );
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Notice setting layers visibility:', err);
    }
  }

  public static async deleteLayers(layerIds: number[]): Promise<void> {
    if (!this.isUxp() || !psCore || !psAction || layerIds.length === 0) return;

    const action = psAction;
    try {
      await psCore.executeAsModal(
        async () => {
          const descriptors = layerIds
            .filter((id) => id > 0)
            .map((id) => ({
              _obj: 'delete',
              _target: [{ _ref: 'layer', _id: id }],
            }));
          if (descriptors.length > 0) {
            await action.batchPlay(descriptors, { synchronousExecution: true });
          }
        },
        { commandName: 'Pluga: Discard Generation Layers' }
      );
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Notice deleting generation layers:', err);
    }
  }

  public static async setMaskFeather(layerIds: number[], featherPx: number): Promise<void> {
    if (!this.isUxp() || !psCore || !psAction || layerIds.length === 0) return;

    const action = psAction;
    try {
      await psCore.executeAsModal(
        async () => {
          const descriptors = layerIds
            .filter((id) => id > 0)
            .map((id) => ({
              _obj: 'set',
              _target: [{ _ref: 'layer', _id: id }],
              to: {
                _obj: 'layer',
                userMaskFeather: { _unit: 'pixelsUnit', _value: featherPx },
              },
            }));
          if (descriptors.length > 0) {
            await action.batchPlay(descriptors, { synchronousExecution: true });
          }
        },
        { commandName: 'Pluga: Adjust Feather' }
      );
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Notice adjusting mask feather:', err);
    }
  }

  public static async finalizeAcceptedLayers(
    activeLayerIds: number[],
    acceptedIndices: number[] = [0]
  ): Promise<void> {
    initPhotoshop();
    if (!this.isUxp() || !psApp?.activeDocument || !psCore || !psAction) return;
    if (activeLayerIds.length === 0) return;

    const action = psAction;
    try {
      await psCore.executeAsModal(
        async () => {
          const chosenLayerIds = acceptedIndices
            .map((idx) => activeLayerIds[Math.min(Math.max(0, idx), activeLayerIds.length - 1)])
            .filter((id): id is number => typeof id === 'number' && id > 0);

          if (chosenLayerIds.length === 0 && activeLayerIds[0] > 0) {
            chosenLayerIds.push(activeLayerIds[0]);
          }

          const chosenSet = new Set(chosenLayerIds);
          const unselectedLayerIds = activeLayerIds.filter((id) => id > 0 && !chosenSet.has(id));

          const descriptors: Record<string, unknown>[] = [];
          for (const id of unselectedLayerIds) {
            descriptors.push({ _obj: 'delete', _target: [{ _ref: 'layer', _id: id }] });
          }
          for (const id of chosenLayerIds) {
            descriptors.push({ _obj: 'show', _target: [{ _ref: 'layer', _id: id }] });
          }
          if (chosenLayerIds[0]) {
            descriptors.push({ _obj: 'select', _target: [{ _ref: 'layer', _id: chosenLayerIds[0] }] });
          }

          if (descriptors.length > 0) {
            await action.batchPlay(descriptors, { synchronousExecution: true });
          }
        },
        { commandName: 'Pluga: Accept Generation' }
      );
    } catch (err: unknown) {
      console.warn('[PhotoshopService] Notice finalizing accepted layers:', err);
    }
  }

  public static selectVariantLayer = PhotoshopService.setVariantVisibility;
}
