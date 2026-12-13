import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_SETTINGS, STANDARD_RATIOS, STORAGE_KEYS } from '@pluga/protocol';
import { useAppStore } from '../src/store/app.store.js';
import { ExtensionBridgeProvider } from '../src/services/providers/bridge.provider.js';
import { PhotoshopService, parseBitDepth } from '../src/services/photoshop.service.js';

describe('Pluga Panel Store & Bridge Provider', () => {
  beforeEach(() => {
    useAppStore.setState({
      mode: 'inpaint',
      ratio: '1:1',
      source: 'visible',
      context: 'none',
      currentJob: null,
      activeLayerIds: [],
      selectedVariantIndex: 0,
      focusedVariantIndex: 0,
      selectedVariantIndices: [0],
      settings: { ...DEFAULT_SETTINGS, enabledRatios: [...STANDARD_RATIOS] },
    });
  });

  it('initializes with streamlined Manual Mode defaults', () => {
    const state = useAppStore.getState();
    expect(state.ratio).toBe('1:1');
    expect(state.source).toBe('visible');
    expect(state.context).toBe('none');
    expect(state.settings.insertAsSmartObject).toBe(true);
    expect(state.settings.hdrExportMode).toBe('standard');
    expect(state.settings.export16BitPng).toBe(false);
  });

  it('parses Photoshop document bit depth values and updates HDR/16-bit settings', () => {
    expect(parseBitDepth(8)).toBe(8);
    expect(parseBitDepth(16)).toBe(16);
    expect(parseBitDepth(32)).toBe(32);
    expect(parseBitDepth('bitDepth16')).toBe(16);
    expect(parseBitDepth('SIXTEEN')).toBe(16);
    expect(parseBitDepth('bitDepth32')).toBe(32);
    expect(parseBitDepth('THIRTYTWO')).toBe(32);
    expect(parseBitDepth(undefined)).toBe(8);

    useAppStore.getState().updateSettings({ hdrExportMode: 'tonemap', export16BitPng: true });
    expect(useAppStore.getState().settings.hdrExportMode).toBe('tonemap');
    expect(useAppStore.getState().settings.export16BitPng).toBe(true);
  });

  it('switches between inpaint and upscale mode', () => {
    useAppStore.getState().setMode('upscale');
    expect(useAppStore.getState().mode).toBe('upscale');

    useAppStore.getState().setMode('inpaint');
    useAppStore.getState().setRatio('auto');
    expect(useAppStore.getState().mode).toBe('inpaint');
    expect(useAppStore.getState().ratio).toBe('auto');
  });

  it('updates ratio, source, and context state cleanly', () => {
    useAppStore.getState().setRatio('16:9');
    useAppStore.getState().setSource('activeLayer');
    useAppStore.getState().setContext('wide');

    const state = useAppStore.getState();
    expect(state.ratio).toBe('16:9');
    expect(state.source).toBe('activeLayer');
    expect(state.context).toBe('wide');
  });

  it('persists updated settings when localStorage is available', () => {
    const store: Record<string, string> = {};
    const mockStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
      clear: () => {},
      key: () => null,
      length: 0,
    };
    vi.stubGlobal('localStorage', mockStorage);

    useAppStore.getState().updateSettings({ exportAlphaMode: 'white_matte' });
    expect(useAppStore.getState().settings.exportAlphaMode).toBe('white_matte');
    const saved = JSON.parse(store[STORAGE_KEYS.SETTINGS] || '{}') as { exportAlphaMode?: string };
    expect(saved.exportAlphaMode).toBe('white_matte');

    useAppStore.getState().updateSettings({ exportAlphaMode: 'alpha' });
    vi.unstubAllGlobals();
  });

  it('filters enabledRatios, keeps at least 1 active, and resets disabled active ratio to auto', () => {
    useAppStore.getState().setRatio('16:9');
    useAppStore.getState().updateSettings({ enabledRatios: ['1:1', '4:5'] });

    expect(useAppStore.getState().settings.enabledRatios).toEqual(['1:1', '4:5']);
    expect(useAppStore.getState().ratio).toBe('auto');

    useAppStore.getState().updateSettings({ enabledRatios: [] });
    expect(useAppStore.getState().settings.enabledRatios).toEqual(STANDARD_RATIOS);
  });

  it('passes activeLayerIds and selectedVariantIndices in correct order on acceptGeneration', async () => {
    const finalizeSpy = vi
      .spyOn(PhotoshopService, 'finalizeAcceptedLayers')
      .mockResolvedValue(undefined);

    await useAppStore.getState().handleExternalResult('job-ext-1', [
      { mediaId: 'm1', fullBase64: 'data:image/png;base64,AAAA' },
      { mediaId: 'm2', fullBase64: 'data:image/png;base64,BBBB' },
    ]);

    useAppStore.setState({
      activeLayerIds: [101, 102],
      selectedVariantIndices: [1],
    });

    await useAppStore.getState().acceptGeneration();

    expect(finalizeSpy).toHaveBeenCalledWith([101, 102], [1]);
    expect(useAppStore.getState().currentJob).toBeNull();
    expect(useAppStore.getState().activeLayerIds).toEqual([]);
    finalizeSpy.mockRestore();
  });

  it('handles multi-variant selection and select-all/clear correctly', async () => {
    vi.spyOn(PhotoshopService, 'insertGenerationLayers').mockResolvedValue({ layerIds: [10, 11, 12, 13] });
    vi.spyOn(PhotoshopService, 'selectVariantLayer').mockResolvedValue(undefined);

    await useAppStore.getState().handleExternalResult('job-multi', [
      { mediaId: 'v0', fullBase64: 'data:image/png;base64,A' },
      { mediaId: 'v1', fullBase64: 'data:image/png;base64,B' },
      { mediaId: 'v2', fullBase64: 'data:image/png;base64,C' },
      { mediaId: 'v3', fullBase64: 'data:image/png;base64,D' },
    ]);

    expect(useAppStore.getState().selectedVariantIndices).toEqual([0]);

    // Clicking an unselected variant selects and focuses it
    await useAppStore.getState().selectVariant(2);
    expect(useAppStore.getState().selectedVariantIndices).toEqual([0, 2]);
    expect(useAppStore.getState().focusedVariantIndex).toBe(2);

    // Toggling select all
    useAppStore.getState().selectAllVariants();
    expect(useAppStore.getState().selectedVariantIndices).toEqual([0, 1, 2, 3]);

    // Toggling clear
    useAppStore.getState().clearVariantSelection();
    expect(useAppStore.getState().selectedVariantIndices).toEqual([]);

    // Direct toggle
    useAppStore.getState().toggleVariantSelection(1);
    expect(useAppStore.getState().selectedVariantIndices).toEqual([1]);
  });

  it('initializes ExtensionBridgeProvider with correct default state', () => {
    const bridge = new ExtensionBridgeProvider();
    expect(bridge.name).toContain('ExtensionBridgeProvider');
    expect(typeof bridge.connect).toBe('function');
    expect(typeof bridge.submitJob).toBe('function');
    expect(typeof bridge.cancelJob).toBe('function');
  });
});
