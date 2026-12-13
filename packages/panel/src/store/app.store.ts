import { create } from 'zustand';
import {
  calculateUpscaleTiles,
  DEFAULT_SETTINGS,
  DEFAULT_UPSCALE_SETTINGS,
  generateId,
  STANDARD_RATIOS,
  STORAGE_KEYS,
  type AspectRatioType,
  type BoundingBox,
  type ConnectionState,
  type ContextPreset,
  type Job,
  type JobError,
  type JobMode,
  type JobProgressStage,
  type JobResultVariant,
  type PlugaSettings,
  type ReferenceLayer,
  type SourceType,
  type StandardRatio,
  type UpscaleSettings,
} from '@pluga/protocol';
import { ExtensionBridgeProvider } from '../services/providers/bridge.provider.js';
import type { IPlugaProvider } from '../services/providers/provider.interface.js';
import { PhotoshopService, type CanvasSelectionInfo } from '../services/photoshop.service.js';

export type AppTab = 'main' | 'settings';

export interface AppState {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;

  canvasInfo: CanvasSelectionInfo | null;
  refreshCanvasInfo: () => Promise<void>;

  isPeekingOriginal: boolean;
  togglePeekOriginal: (peek: boolean) => Promise<void>;
  lastDiscardedJob: Job | null;
  undoToastMessage: string | null;
  undoDiscard: () => Promise<void>;
  dismissUndoToast: () => void;

  connectionState: ConnectionState;
  statusDetails: string | null;
  reconnect: () => void;

  mode: JobMode;
  setMode: (mode: JobMode) => void;
  ratio: AspectRatioType;
  setRatio: (ratio: AspectRatioType) => void;
  source: SourceType;
  setSource: (s: SourceType) => void;
  context: ContextPreset;
  setContext: (c: ContextPreset) => void;
  references: ReferenceLayer[];
  addReference: (ref: ReferenceLayer) => void;
  removeReference: (index: number) => void;
  maskFeather: number;
  setMaskFeather: (f: number) => Promise<void>;
  maskExpand: number;
  setMaskExpand: (e: number) => void;
  upscale: UpscaleSettings;
  setUpscale: (partial: Partial<UpscaleSettings>) => void;

  isGenerating: boolean;
  currentJob: Job | null;
  progressStage: JobProgressStage | null;
  progressPercent: number;
  progressMessage: string;
  selectedVariantIndex: number;
  focusedVariantIndex: number;
  selectedVariantIndices: number[];
  activeLayerIds: number[];
  lastError: JobError | null;

  generate: () => Promise<void>;
  cancelGeneration: () => void;
  selectVariant: (index: number) => Promise<void>;
  toggleVariantSelection: (index: number) => void;
  selectAllVariants: () => void;
  clearVariantSelection: () => void;
  acceptGeneration: () => Promise<void>;
  discardGeneration: () => void;
  handleExternalResult: (jobId: string, variants: JobResultVariant[]) => Promise<void>;
  clearError: () => void;

  settings: PlugaSettings;
  updateSettings: (partial: Partial<PlugaSettings>) => void;
}

function sanitizeEnabledRatios(ratios: unknown): StandardRatio[] {
  if (!Array.isArray(ratios)) return [...STANDARD_RATIOS];
  const validSet = new Set(ratios);
  const filtered = STANDARD_RATIOS.filter((r) => validSet.has(r));
  return filtered.length > 0 ? filtered : [...STANDARD_RATIOS];
}

function loadPersistedSettings(): PlugaSettings {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PlugaSettings>;
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          enabledRatios: sanitizeEnabledRatios(parsed.enabledRatios),
          hdrExportMode: parsed.hdrExportMode === 'tonemap' ? 'tonemap' : 'standard',
          export16BitPng: Boolean(parsed.export16BitPng),
        };
      }
    }
  } catch {
    // Ignore storage read errors in restricted hosts
  }
  return { ...DEFAULT_SETTINGS, enabledRatios: [...DEFAULT_SETTINGS.enabledRatios] };
}

function savePersistedSettings(settings: PlugaSettings): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    }
  } catch {
    // Ignore storage write errors in restricted hosts
  }
}

function isSameBox(
  a: BoundingBox | null | undefined,
  b: BoundingBox | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function isSameCanvasInfo(a: CanvasSelectionInfo | null, b: CanvasSelectionInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.hasDocument === b.hasDocument &&
    a.docId === b.docId &&
    a.docTitle === b.docTitle &&
    a.docDimensions?.width === b.docDimensions?.width &&
    a.docDimensions?.height === b.docDimensions?.height &&
    a.hasSelection === b.hasSelection &&
    a.bitDepth === b.bitDepth &&
    a.activeLayerName === b.activeLayerName &&
    isSameBox(a.selectionBounds, b.selectionBounds)
  );
}

const initialSettings = loadPersistedSettings();
const bridgeProviderInstance = new ExtensionBridgeProvider(initialSettings.bridgeUrl);
const activeProvider: IPlugaProvider = bridgeProviderInstance;
let featherDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let isRestoringUndo = false;

export const useAppStore = create<AppState>((set, get) => {
  const finishUpscale = async (job: Job, variants: JobResultVariant[]): Promise<void> => {
    let placed = 0;
    let failure: JobError | null = null;
    try {
      placed = await PhotoshopService.stitchUpscaleTiles(
        job,
        variants,
        get().settings.insertAsSmartObject
      );
    } catch (err: unknown) {
      failure = {
        type: 'UNKNOWN',
        message: err instanceof Error ? err.message : 'Stitching failed',
      };
    }
    if (!failure && placed === 0) {
      failure = { type: 'EXPORT_FAILED', message: 'No tiles were placed.' };
    }

    set((s) => ({
      isGenerating: false,
      currentJob: null,
      progressStage: 'done',
      progressPercent: 100,
      progressMessage: failure ? '' : `${placed} tile(s) stitched.`,
      lastError: failure ?? s.lastError,
    }));
  };

  return {
    activeTab: 'main',
    setActiveTab: (activeTab) => set({ activeTab }),

    canvasInfo: null,
    refreshCanvasInfo: async () => {
      try {
        const info = await PhotoshopService.getCanvasSelectionInfo();
        if (!isSameCanvasInfo(get().canvasInfo, info)) {
          set({ canvasInfo: info });
        }
      } catch {
        if (get().canvasInfo !== null) {
          set({ canvasInfo: null });
        }
      }
    },

    isPeekingOriginal: false,
    togglePeekOriginal: async (peek: boolean) => {
      const state = get();
      if (state.isPeekingOriginal === peek) return;
      set({ isPeekingOriginal: peek });
      if (state.activeLayerIds.length > 0) {
        if (peek) {
          await PhotoshopService.setLayersVisibility(state.activeLayerIds, false);
        } else {
          const activeIndex = state.focusedVariantIndex ?? state.selectedVariantIndex;
          await PhotoshopService.setVariantVisibility(state.activeLayerIds, activeIndex);
        }
      }
    },

    lastDiscardedJob: null,
    undoToastMessage: null,
    undoDiscard: async () => {
      if (isRestoringUndo) return;
      const state = get();
      const lastJob = state.lastDiscardedJob;
      if (!lastJob || lastJob.results.length === 0) return;

      isRestoringUndo = true;
      try {
        const restoredJob: Job = { ...lastJob, status: 'done' };
        const inserted = await PhotoshopService.insertGenerationLayers(
          restoredJob,
          0,
          state.settings.insertAsSmartObject
        );
        set({
          currentJob: restoredJob,
          selectedVariantIndex: 0,
          focusedVariantIndex: 0,
          selectedVariantIndices: [0],
          activeLayerIds: inserted.layerIds,
          lastDiscardedJob: null,
          undoToastMessage: null,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to restore discarded layers';
        set({ lastError: { type: 'UNKNOWN', message } });
      } finally {
        isRestoringUndo = false;
      }
    },
    dismissUndoToast: () => set({ undoToastMessage: null, lastDiscardedJob: null }),

    connectionState: 'bridge_offline',
    statusDetails: null,

    reconnect: () => {
      activeProvider.disconnect();
      void activeProvider.connect();
    },

    mode: 'inpaint',
    setMode: (mode) => set({ mode }),
    ratio:
      initialSettings.ratioDefault === 'auto'
        ? 'auto'
        : initialSettings.enabledRatios.includes(initialSettings.ratioDefault)
        ? initialSettings.ratioDefault
        : 'auto',
    setRatio: (ratio) => set({ ratio }),
    source: initialSettings.sourceDefault,
    setSource: (source) => set({ source }),
    context: initialSettings.contextDefault,
    setContext: (context) => set({ context }),
    references: [],
    addReference: (ref) =>
      set((s) => ({
        references: [...s.references, { ...ref, order: s.references.length + 1 }],
      })),
    removeReference: (index) =>
      set((s) => ({
        references: s.references
          .filter((_, i) => i !== index)
          .map((r, idx) => ({ ...r, order: idx + 1 })),
      })),
    maskFeather: 12,
    setMaskFeather: async (maskFeather) => {
      set({ maskFeather });
      if (featherDebounceTimer) {
        clearTimeout(featherDebounceTimer);
      }
      featherDebounceTimer = setTimeout(() => {
        featherDebounceTimer = null;
        const state = get();
        if (state.mode === 'inpaint' && state.activeLayerIds.length > 0) {
          void PhotoshopService.setMaskFeather(state.activeLayerIds, state.maskFeather);
        }
      }, 100);
    },
    maskExpand: 0,
    setMaskExpand: (maskExpand) => set({ maskExpand }),
    upscale: { ...DEFAULT_UPSCALE_SETTINGS },
    setUpscale: (partial) => set((s) => ({ upscale: { ...s.upscale, ...partial } })),

    isGenerating: false,
    currentJob: null,
    progressStage: null,
    progressPercent: 0,
    progressMessage: '',
    selectedVariantIndex: 0,
    focusedVariantIndex: 0,
    selectedVariantIndices: [0],
    activeLayerIds: [],
    lastError: null,

    generate: async () => {
      const state = get();

      set({
        isGenerating: true,
        progressStage: 'uploading',
        progressPercent: 10,
        progressMessage:
          state.mode === 'upscale'
            ? 'Exporting tiles for Chrome...'
            : 'Exporting selection for Chrome...',
        lastError: null,
      });

      try {
        let newJob: Job;
        let inputBase64 = '';

        if (state.mode === 'upscale') {
          const doc = await PhotoshopService.getActiveSelection();
          if (!doc) {
            throw new Error('Open a document in Photoshop first.');
          }
          const { width, height } = doc.docDimensions;
          const grid = calculateUpscaleTiles(width, height, state.upscale);
          const images = await PhotoshopService.exportUpscaleTiles(
            grid.tiles,
            state.source,
            state.settings.exportAlphaMode,
            state.settings.hdrExportMode,
            state.settings.export16BitPng
          );
          const docBounds: BoundingBox = { x: 0, y: 0, w: width, h: height };

          newJob = {
            id: generateId('job'),
            mode: 'upscale',
            ratio: 'auto',
            source: state.source,
            context: 'none',
            references: grid.tiles.map((tile, i) => ({
              id: `tile_${tile.index}`,
              layerName: `Tile ${tile.index + 1}`,
              base64: images[i],
              order: tile.index + 1,
            })),
            mask: { feather: 0, expand: 0 },
            docId: doc.docId,
            selectionBounds: docBounds,
            cropBounds: docBounds,
            platform: 'manual',
            status: 'running',
            results: [],
            createdAt: Date.now(),
            upscale: {
              docWidth: width,
              docHeight: height,
              cols: grid.cols,
              rows: grid.rows,
              output: state.upscale.output,
              feather: state.upscale.feather,
              tiles: grid.tiles,
            },
          };
        } else {
          const allowedRatios =
            state.settings.enabledRatios.length > 0
              ? state.settings.enabledRatios
              : STANDARD_RATIOS;

          const exportRes = await PhotoshopService.exportSelection(
            state.source,
            state.context,
            state.ratio,
            allowedRatios,
            state.settings.exportAlphaMode,
            state.settings.hdrExportMode,
            state.settings.export16BitPng
          );

          inputBase64 = exportRes.inputBase64;
          const resolvedRatio =
            state.ratio === 'auto' ? exportRes.cropResult.targetRatioName : state.ratio;

          newJob = {
            id: generateId('job'),
            mode: 'inpaint',
            ratio: resolvedRatio,
            source: state.source,
            context: state.context,
            references: state.references,
            mask: {
              feather: state.maskFeather,
              expand: state.maskExpand,
            },
            docId: exportRes.docId || state.canvasInfo?.docId || 1,
            selectionBounds: exportRes.selectionBounds,
            cropBounds: exportRes.cropResult.cropBox,
            platform: 'manual',
            status: 'running',
            results: [],
            createdAt: Date.now(),
          };
        }

        set({ currentJob: newJob });

        await activeProvider.submitJob(
          newJob,
          inputBase64,
          (stage, percent, msg) => {
            set({
              progressStage: stage,
              progressPercent: percent,
              progressMessage: msg || '',
            });
          },
          async (results) => {
            if (newJob.mode === 'upscale') {
              await finishUpscale(newJob, results);
              return;
            }

            const completedJob: Job = {
              ...newJob,
              status: 'done',
              results,
              variants: results.length,
              completedAt: Date.now(),
            };

            let insertedLayerIds: number[] = [];
            try {
              const inserted = await PhotoshopService.insertGenerationLayers(
                completedJob,
                0,
                get().settings.insertAsSmartObject
              );
              insertedLayerIds = inserted.layerIds;
            } catch (insertErr: unknown) {
              console.warn('[Pluga] Layer insertion error:', insertErr);
            }

            set({
              isGenerating: false,
              currentJob: completedJob,
              progressStage: 'done',
              progressPercent: 100,
              progressMessage: 'Variations loaded into Photoshop.',
              selectedVariantIndex: 0,
              focusedVariantIndex: 0,
              selectedVariantIndices: [0],
              activeLayerIds: insertedLayerIds,
            });
          },
          (error) => {
            const failedJob: Job = {
              ...newJob,
              status: 'error',
              error,
            };
            set({
              isGenerating: false,
              progressStage: null,
              lastError: error,
              currentJob: failedJob,
            });
          }
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Operation failed';
        set({
          isGenerating: false,
          progressStage: null,
          lastError: {
            type: 'UNKNOWN',
            message,
          },
        });
      }
    },

    cancelGeneration: () => {
      const currentJob = get().currentJob;
      if (currentJob) {
        activeProvider.cancelJob(currentJob.id);
      }
      set({
        isGenerating: false,
        progressStage: null,
        progressMessage: 'Cancelled',
      });
    },

    selectVariant: async (index: number) => {
      const state = get();
      if (!state.currentJob?.results || !state.currentJob.results[index]) return;

      const isAlreadySelected = state.selectedVariantIndices.includes(index);
      const isAlreadyFocused = (state.focusedVariantIndex ?? state.selectedVariantIndex) === index;

      let nextIndices = state.selectedVariantIndices;
      if (!isAlreadySelected) {
        nextIndices = [...state.selectedVariantIndices, index].sort((a, b) => a - b);
      } else if (isAlreadyFocused && state.selectedVariantIndices.length > 1) {
        nextIndices = state.selectedVariantIndices.filter((i) => i !== index);
      }

      set({
        selectedVariantIndex: index,
        focusedVariantIndex: index,
        selectedVariantIndices: nextIndices,
      });

      if (state.activeLayerIds.length > 0) {
        await PhotoshopService.selectVariantLayer(state.activeLayerIds, index);
      }
    },

    toggleVariantSelection: (index: number) => {
      set((s) => {
        const exists = s.selectedVariantIndices.includes(index);
        let next: number[];
        if (exists) {
          next = s.selectedVariantIndices.filter((i) => i !== index);
        } else {
          next = [...s.selectedVariantIndices, index].sort((a, b) => a - b);
        }
        return {
          selectedVariantIndices: next,
          selectedVariantIndex: index,
          focusedVariantIndex: index,
        };
      });
      const state = get();
      if (state.activeLayerIds.length > 0) {
        void PhotoshopService.selectVariantLayer(state.activeLayerIds, index);
      }
    },

    selectAllVariants: () => {
      const state = get();
      if (!state.currentJob?.results) return;
      const all = state.currentJob.results.map((_, i) => i);
      set({ selectedVariantIndices: all });
    },

    clearVariantSelection: () => {
      set({ selectedVariantIndices: [] });
    },

    acceptGeneration: async () => {
      const state = get();
      if (!state.currentJob) return;

      if (state.activeLayerIds.length > 0) {
        await PhotoshopService.finalizeAcceptedLayers(
          state.activeLayerIds,
          state.selectedVariantIndices
        );
      }

      set({
        currentJob: null,
        activeLayerIds: [],
      });
    },

    discardGeneration: () => {
      const state = get();
      if (!state.currentJob) return;

      const discardedJob: Job = {
        ...state.currentJob,
        status: 'discarded',
      };

      if (state.activeLayerIds.length > 0) {
        PhotoshopService.deleteLayers(state.activeLayerIds).catch(() => {});
      }

      set({
        currentJob: null,
        activeLayerIds: [],
        lastDiscardedJob: discardedJob,
        undoToastMessage: 'Generation discarded',
      });
    },

    handleExternalResult: async (jobId: string, variants: JobResultVariant[]) => {
      const state = get();

      if (variants.some((v) => v.tileIndex !== undefined)) {
        const upscaleJob = state.currentJob?.id === jobId ? state.currentJob : null;
        if (upscaleJob?.upscale) {
          await finishUpscale(upscaleJob, variants);
        } else {
          set({
            lastError: { type: 'UNKNOWN', message: 'Upscale job not found. Send the tiles again.' },
          });
        }
        return;
      }

      const existingJob = state.currentJob?.id === jobId ? state.currentJob : null;
      const fallbackBounds: BoundingBox = state.canvasInfo?.selectionBounds || {
        x: 0,
        y: 0,
        w: state.canvasInfo?.docDimensions?.width || 2048,
        h: state.canvasInfo?.docDimensions?.height || 2048,
      };

      const completedJob: Job = existingJob
        ? {
            ...existingJob,
            status: 'done',
            results: variants,
            variants: variants.length,
            completedAt: Date.now(),
          }
        : {
            id: jobId,
            mode: state.mode,
            ratio: state.ratio,
            variants: variants.length,
            source: state.source,
            context: state.context,
            references: state.references,
            mask: { feather: state.maskFeather, expand: state.maskExpand },
            docId: state.canvasInfo?.docId || 1,
            selectionBounds: fallbackBounds,
            cropBounds: fallbackBounds,
            platform: 'manual',
            status: 'done',
            results: variants,
            createdAt: Date.now(),
            completedAt: Date.now(),
          };

      let insertedLayerIds: number[] = [];
      try {
        const inserted = await PhotoshopService.insertGenerationLayers(
          completedJob,
          0,
          state.settings.insertAsSmartObject
        );
        insertedLayerIds = inserted.layerIds;
      } catch (insertErr: unknown) {
        console.warn('[Pluga] External layer insertion error:', insertErr);
      }

      set({
        activeTab: 'main',
        isGenerating: false,
        currentJob: completedJob,
        progressStage: 'done',
        progressPercent: 100,
        progressMessage: 'Variations loaded into Photoshop.',
        selectedVariantIndex: 0,
        focusedVariantIndex: 0,
        selectedVariantIndices: [0],
        activeLayerIds: insertedLayerIds,
      });
    },

    clearError: () => set({ lastError: null }),

    settings: initialSettings,
    updateSettings: (partial) =>
      set((s) => {
        const nextEnabledRatios =
          partial.enabledRatios !== undefined
            ? sanitizeEnabledRatios(partial.enabledRatios)
            : s.settings.enabledRatios;
        const nextSettings: PlugaSettings = {
          ...s.settings,
          ...partial,
          enabledRatios: nextEnabledRatios,
        };
        savePersistedSettings(nextSettings);
        if (partial.bridgeUrl && partial.bridgeUrl !== s.settings.bridgeUrl) {
          bridgeProviderInstance.setBridgeUrl(partial.bridgeUrl);
        }
        const nextRatio =
          s.ratio !== 'auto' && !nextEnabledRatios.includes(s.ratio) ? 'auto' : s.ratio;
        return { settings: nextSettings, ratio: nextRatio };
      }),
  };
});

activeProvider.onStatusChange((connectionState, details) => {
  useAppStore.setState({
    connectionState,
    statusDetails: details || null,
  });
});

activeProvider.onExternalResult?.((jobId, variants) => {
  void useAppStore.getState().handleExternalResult(jobId, variants);
});

export function connectBridge(): void {
  void activeProvider.connect();
}

export function disconnectBridge(): void {
  activeProvider.disconnect();
}

if (typeof window !== 'undefined') {
  void activeProvider.connect();
}
