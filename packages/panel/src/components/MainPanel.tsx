import React, { useState, useEffect, useRef } from 'react';
import {
  ensurePngDataUrl,
  STANDARD_RATIOS,
  type AspectRatioType,
  type ReferenceLayer,
  type SourceType,
} from '@pluga/protocol';
import { useAppStore } from '../store/app.store.js';
import { PhotoshopService } from '../services/photoshop.service.js';
import { Icon } from './Icon.js';
import { UpscaleControls } from './UpscaleControls.js';

export const INPAINT_RATIOS: { id: AspectRatioType; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  ...STANDARD_RATIOS.map((id) => ({ id, label: id })),
];

const CONTEXT_OPTIONS = [
  { id: 'none', label: 'None' },
  { id: 'tight', label: 'Tight' },
  { id: 'normal', label: 'Normal' },
  { id: 'wide', label: 'Wide' },
] as const;

interface ReferencesSectionProps {
  references: ReferenceLayer[];
  isExportingRef: boolean;
  refError: string | null;
  onAddActiveLayer: () => void;
  onRemoveReference: (index: number) => void;
}

const ReferencesSection: React.FC<ReferencesSectionProps> = ({
  references,
  isExportingRef,
  refError,
  onAddActiveLayer,
  onRemoveReference,
}) => (
  <div className="sp-field-group">
    <div className="sp-field-header-row">
      <div className="sp-field-label">
        References{' '}
        {references.length > 0 && <span className="sp-ref-count">({references.length})</span>}
      </div>
    </div>

    {refError && <div className="sp-ref-error-banner">{refError}</div>}

    <div className="sp-ref-strip">
      <div
        className={`sp-ref-add-box ${isExportingRef ? 'loading' : ''}`}
        onClick={onAddActiveLayer}
        role="button"
        tabIndex={0}
        title="Add active Photoshop layer"
      >
        {isExportingRef ? (
          <span className="sp-spinner-inline" />
        ) : (
          <Icon name="plus" size={15} />
        )}
        <span className="sp-ref-add-label">{isExportingRef ? 'Adding...' : 'Add layer'}</span>
      </div>

      {references.map((rf, idx) => {
        const thumbSrc = rf.thumbnailBase64 || rf.base64;
        return (
          <div key={rf.id || idx} className="sp-ref-item">
            <div className="sp-ref-box" title={rf.layerName}>
              {thumbSrc ? (
                <img
                  src={ensurePngDataUrl(thumbSrc)}
                  alt={rf.layerName}
                  className="sp-ref-box-img"
                />
              ) : (
                <Icon name="file" size={18} />
              )}
              <span className="sp-ref-box-badge">#{rf.order}</span>
              <div
                className="sp-ref-box-remove"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveReference(idx);
                }}
                role="button"
                title="Remove reference"
              >
                <Icon name="x" size={9} />
              </div>
            </div>
            <div className="sp-ref-label" title={rf.layerName}>
              {rf.layerName}
            </div>
          </div>
        );
      })}
    </div>
  </div>
);

export const MainPanel: React.FC = () => {
  const canvasInfo = useAppStore((s) => s.canvasInfo);
  const connectionState = useAppStore((s) => s.connectionState);
  const undoToastMessage = useAppStore((s) => s.undoToastMessage);
  const undoDiscard = useAppStore((s) => s.undoDiscard);
  const dismissUndoToast = useAppStore((s) => s.dismissUndoToast);
  const isPeekingOriginal = useAppStore((s) => s.isPeekingOriginal);
  const togglePeekOriginal = useAppStore((s) => s.togglePeekOriginal);
  const mode = useAppStore((s) => s.mode);
  const setMode = useAppStore((s) => s.setMode);
  const ratio = useAppStore((s) => s.ratio);
  const setRatio = useAppStore((s) => s.setRatio);
  const source = useAppStore((s) => s.source);
  const setSource = useAppStore((s) => s.setSource);
  const context = useAppStore((s) => s.context);
  const setContext = useAppStore((s) => s.setContext);
  const references = useAppStore((s) => s.references);
  const addReference = useAppStore((s) => s.addReference);
  const removeReference = useAppStore((s) => s.removeReference);
  const maskFeather = useAppStore((s) => s.maskFeather);
  const setMaskFeather = useAppStore((s) => s.setMaskFeather);
  const maskExpand = useAppStore((s) => s.maskExpand);
  const setMaskExpand = useAppStore((s) => s.setMaskExpand);
  const isGenerating = useAppStore((s) => s.isGenerating);
  const progressPercent = useAppStore((s) => s.progressPercent);
  const progressMessage = useAppStore((s) => s.progressMessage);
  const currentJob = useAppStore((s) => s.currentJob);
  const selectedVariantIndex = useAppStore((s) => s.selectedVariantIndex);
  const focusedVariantIndex = useAppStore((s) => s.focusedVariantIndex);
  const selectedVariantIndices = useAppStore((s) => s.selectedVariantIndices);
  const selectVariant = useAppStore((s) => s.selectVariant);
  const toggleVariantSelection = useAppStore((s) => s.toggleVariantSelection);
  const selectAllVariants = useAppStore((s) => s.selectAllVariants);
  const clearVariantSelection = useAppStore((s) => s.clearVariantSelection);
  const acceptGeneration = useAppStore((s) => s.acceptGeneration);
  const discardGeneration = useAppStore((s) => s.discardGeneration);
  const generate = useAppStore((s) => s.generate);
  const cancelGeneration = useAppStore((s) => s.cancelGeneration);
  const lastError = useAppStore((s) => s.lastError);
  const clearError = useAppStore((s) => s.clearError);
  const settings = useAppStore((s) => s.settings);

  const [maskAccordionOpen, setMaskAccordionOpen] = useState(false);
  const [jobsDrawerOpen, setJobsDrawerOpen] = useState(true);
  const [isExportingRef, setIsExportingRef] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const refErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (refErrorTimerRef.current) {
        clearTimeout(refErrorTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (isGenerating || (currentJob && currentJob.results.length > 0)) {
      setJobsDrawerOpen(true);
    }
  }, [isGenerating, currentJob]);

  const handleAddActiveLayer = async () => {
    if (isExportingRef) return;
    try {
      setIsExportingRef(true);
      setRefError(null);
      const ref = await PhotoshopService.exportActiveLayerAsReference(
        references.length + 1,
        settings.exportAlphaMode,
        settings.hdrExportMode,
        settings.export16BitPng
      );
      addReference(ref);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to export active layer';
      console.warn('[MainPanel] Failed to add active layer as reference:', err);
      setRefError(message);
      if (refErrorTimerRef.current) {
        clearTimeout(refErrorTimerRef.current);
      }
      refErrorTimerRef.current = setTimeout(() => {
        setRefError(null);
        refErrorTimerRef.current = null;
      }, 5000);
    } finally {
      setIsExportingRef(false);
    }
  };

  const targetBounds = canvasInfo?.selectionBounds || {
    x: 0,
    y: 0,
    w: canvasInfo?.docDimensions?.width || 2048,
    h: canvasInfo?.docDimensions?.height || 2048,
  };

  const getValidationState = (): { canGenerate: boolean; reason: string } => {
    if (connectionState !== 'connected') {
      if (connectionState === 'waiting_browser') {
        return { canGenerate: false, reason: 'Open Chrome' };
      }
      return { canGenerate: false, reason: 'Bridge offline' };
    }
    if (mode === 'inpaint' && !canvasInfo?.hasSelection) {
      return { canGenerate: false, reason: 'Select region' };
    }
    return { canGenerate: true, reason: '' };
  };

  const validation = getValidationState();

  const handleGenerateClick = () => {
    if (isGenerating || hasResults || !validation.canGenerate) return;
    void generate();
  };

  const getGenerateButtonLabel = () => {
    if (isGenerating) {
      return 'Waiting Chrome';
    }
    if (!validation.canGenerate) {
      return validation.reason;
    }
    return mode === 'upscale' ? 'Send tiles' : 'Send inpaint';
  };

  const hasResults = Boolean(currentJob && currentJob.results.length > 0);

  const enabledRatioSet = new Set(settings.enabledRatios);
  const ratiosList = INPAINT_RATIOS.filter(
    (r) => r.id === 'auto' || enabledRatioSet.has(r.id)
  );

  return (
    <div className="panel-main-wrapper">
      <div className="mode-tabs-bar">
        <div
          className={`mode-tab-item ${mode === 'inpaint' ? 'active' : ''}`}
          onClick={() => setMode('inpaint')}
          role="button"
          tabIndex={0}
        >
          Inpaint
        </div>
        <div
          className={`mode-tab-item ${mode === 'upscale' ? 'active' : ''}`}
          onClick={() => setMode('upscale')}
          role="button"
          tabIndex={0}
        >
          Upscale
        </div>
      </div>

      <div className="panel-scroll-area">
        <div className="panel-scroll-inner">
          {lastError && (
            <div className="sp-banner-error">
              <div className="sp-banner-error-text">
                <strong>[{lastError.type}]:</strong> {lastError.message}
              </div>
              <div className="sp-banner-close" onClick={clearError} role="button">
                <Icon name="xRed" size={11} />
              </div>
            </div>
          )}

          {undoToastMessage && (
            <div className="sp-toast-banner">
              <span className="sp-toast-text">{undoToastMessage}</span>
              <div className="sp-toast-actions">
                <div className="sp-btn-undo" onClick={() => void undoDiscard()} role="button">
                  <Icon name="rotateCcw" size={10} style={{ marginRight: '3px' }} />
                  <span>Undo</span>
                </div>
                <div className="sp-toast-close" onClick={dismissUndoToast} role="button">
                  <Icon name="x" size={11} />
                </div>
              </div>
            </div>
          )}

          {canvasInfo?.bitDepth === 32 && (
            <div className="sp-toast-banner">
              <span className="sp-toast-text">
                32-bit HDR ({settings.hdrExportMode === 'tonemap' ? 'Tone-map' : 'Standard'} SDR export)
              </span>
            </div>
          )}

          {isGenerating && (
            <div className="sp-toast-banner sp-toast-banner-active">
              <span className="sp-toast-text sp-toast-text-active">
                Active in Chrome. Download variations, then click Send to Photoshop.
              </span>
            </div>
          )}

          <div className="mode-content-block">
            {mode === 'inpaint' && (
              <div className="sp-field-group">
                <div className="sp-field-header-row">
                  <div className="sp-field-label">Target</div>
                  <div className="sp-field-meta-text">
                    {targetBounds.w}x{targetBounds.h}px
                  </div>
                </div>
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value as SourceType)}
                  className="sp-select"
                >
                  <option value="visible">Visible Layers</option>
                  <option value="activeLayer">Active Layer</option>
                  <option value="selectedLayers">Selected Only</option>
                </select>
              </div>
            )}

            {mode === 'upscale' && <UpscaleControls />}

            {mode !== 'upscale' && (
              <ReferencesSection
                references={references}
                isExportingRef={isExportingRef}
                refError={refError}
                onAddActiveLayer={() => void handleAddActiveLayer()}
                onRemoveReference={removeReference}
              />
            )}

            {mode !== 'upscale' && (
              <div className="sp-field-group">
                <div className="sp-field-label">Aspect Ratio</div>
                <div className="sp-chips-grid">
                  {ratiosList.map((r) => (
                    <div
                      key={r.id}
                      className={`sp-chip-btn ${ratio === r.id ? 'active' : ''}`}
                      onClick={() => setRatio(r.id)}
                      role="button"
                    >
                      {r.label}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {mode === 'inpaint' && (
              <>
                <div className="sp-field-group">
                  <div className="sp-field-label">Context</div>
                  <div className="sp-chips-row">
                    {CONTEXT_OPTIONS.map((c) => (
                      <div
                        key={c.id}
                        className={`sp-chip-btn ${context === c.id ? 'active' : ''}`}
                        onClick={() => setContext(c.id)}
                        role="button"
                      >
                        {c.label}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="sp-accordion">
                  <div
                    className="sp-accordion-header"
                    onClick={() => setMaskAccordionOpen(!maskAccordionOpen)}
                    role="button"
                  >
                    <div className="sp-accordion-title">
                      <Icon
                        name={maskAccordionOpen ? 'chevronDown' : 'chevronRight'}
                        size={11}
                        style={{ marginRight: '6px' }}
                      />
                      <span>Mask Feather ({maskFeather}px)</span>
                    </div>
                  </div>

                  {maskAccordionOpen && (
                    <div className="sp-accordion-body">
                      <div className="sp-slider-row">
                        <div className="sp-slider-header">
                          <span className="sp-slider-label">Feather</span>
                          <span className="sp-slider-value">{maskFeather}px</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="50"
                          value={maskFeather}
                          onChange={(e) => void setMaskFeather(parseInt(e.target.value, 10))}
                          className="sp-slider"
                        />
                      </div>

                      <div className="sp-slider-row" style={{ marginTop: '6px' }}>
                        <div className="sp-slider-header">
                          <span className="sp-slider-label">Expand</span>
                          <span className="sp-slider-value">{maskExpand}px</span>
                        </div>
                        <input
                          type="range"
                          min="-50"
                          max="50"
                          value={maskExpand}
                          onChange={(e) => setMaskExpand(parseInt(e.target.value, 10))}
                          className="sp-slider"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="sp-jobs-drawer">
        <div
          className="sp-drawer-header"
          onClick={() => setJobsDrawerOpen(!jobsDrawerOpen)}
          role="button"
        >
          <div className="sp-drawer-header-left">
            {isGenerating ? (
              <>
                <span className="sp-status-dot sp-dot-generating" />
                <span className="sp-drawer-header-title">Processing</span>
              </>
            ) : currentJob && currentJob.results.length > 0 ? (
              <>
                <span className="sp-status-dot sp-dot-ready" />
                <span className="sp-drawer-header-title">
                  {currentJob.results.length} Ready
                </span>
              </>
            ) : (
              <>
                <span className="sp-status-dot sp-dot-idle" />
                <span className="sp-drawer-header-title">Results</span>
              </>
            )}
          </div>
          <div className="sp-drawer-header-right">
            <Icon name={jobsDrawerOpen ? 'chevronDown' : 'chevronUp'} size={12} />
          </div>
        </div>

        {jobsDrawerOpen && (
          <div className="sp-drawer-body">
            {canvasInfo?.bitDepth === 32 && (
            <div className="sp-toast-banner">
              <span className="sp-toast-text">
                32-bit HDR ({settings.hdrExportMode === 'tonemap' ? 'Tone-map' : 'Standard'} SDR export)
              </span>
            </div>
          )}

          {isGenerating && (
              <div className="sp-drawer-running-view">
                <div className="sp-progress-meta-row">
                  <span className="sp-progress-stage-text">
                    <Icon
                      name="loader"
                      size={11}
                      className="sp-spin"
                      style={{ marginRight: '4px' }}
                    />
                    {progressMessage || 'Waiting for Chrome...'}
                  </span>
                  <span className="sp-progress-percent">{progressPercent}%</span>
                </div>

                <div className="sp-progress-track">
                  <div
                    className="sp-progress-fill"
                    style={{ width: `${Math.max(progressPercent, 6)}%` }}
                  />
                </div>

                <div className="sp-running-actions">
                  <div className="sp-btn-cancel" onClick={cancelGeneration} role="button">
                    Cancel
                  </div>
                </div>
              </div>
            )}

            {!isGenerating && currentJob && currentJob.results.length > 0 && (
              <div className="sp-drawer-results-view">
                <div className="sp-results-controls-row">
                  <div
                    className={`sp-btn-compare ${isPeekingOriginal ? 'active' : ''}`}
                    onMouseDown={() => void togglePeekOriginal(true)}
                    onMouseUp={() => void togglePeekOriginal(false)}
                    onMouseLeave={() => void togglePeekOriginal(false)}
                    onTouchStart={() => void togglePeekOriginal(true)}
                    onTouchEnd={() => void togglePeekOriginal(false)}
                    role="button"
                    title="Hold to view original (O)"
                  >
                    <Icon name="eye" size={11} style={{ marginRight: '4px' }} />
                    <span>{isPeekingOriginal ? 'Original' : 'Compare'}</span>
                  </div>

                  <div className="sp-results-selection-actions">
                    <span className="sp-results-count-hint">
                      {selectedVariantIndices.length}/{currentJob.results.length}
                    </span>
                    <div
                      className="sp-btn-select-all"
                      onClick={() => {
                        if (selectedVariantIndices.length === currentJob.results.length) {
                          clearVariantSelection();
                        } else {
                          selectAllVariants();
                        }
                      }}
                      role="button"
                    >
                      {selectedVariantIndices.length === currentJob.results.length
                        ? 'Clear'
                        : 'Select all'}
                    </div>
                  </div>
                </div>

                <div className="sp-variant-strip">
                  {currentJob.results.map((variant, idx) => {
                    const isSelected = selectedVariantIndices.includes(idx);
                    const isFocused = (focusedVariantIndex ?? selectedVariantIndex) === idx;
                    const thumbData = variant.previewBase64 || variant.fullBase64;
                    return (
                      <div
                        key={variant.mediaId || idx}
                        className={`sp-variant-card ${isSelected ? 'active' : ''} ${
                          isFocused ? 'focused' : ''
                        }`}
                        onClick={() => void selectVariant(idx)}
                        role="button"
                        title={`Variant ${idx + 1}`}
                      >
                        {thumbData ? (
                          <img
                            src={ensurePngDataUrl(thumbData)}
                            alt={`Variant ${idx + 1}`}
                            className="sp-variant-thumb"
                          />
                        ) : (
                          <div className="sp-variant-thumb-fallback">V{idx + 1}</div>
                        )}
                        {isFocused && <div className="sp-variant-focus-ring" />}
                        <div className="sp-variant-badge">V{idx + 1}</div>
                        <div
                          className={`sp-variant-selected-indicator ${
                            isSelected ? 'selected' : ''
                          }`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleVariantSelection(idx);
                          }}
                          role="button"
                          title={isSelected ? 'Exclude variant' : 'Include variant'}
                        >
                          {isSelected && <Icon name="checkWhite" size={12} />}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="sp-results-actions-row">
                  <div
                    className={`sp-btn-accept ${
                      selectedVariantIndices.length === 0 ? 'disabled' : ''
                    }`}
                    onClick={() => {
                      if (selectedVariantIndices.length === 0) return;
                      void acceptGeneration();
                    }}
                    role="button"
                  >
                    <Icon name="check" size={11} style={{ marginRight: '4px' }} />
                    <span>Accept ({selectedVariantIndices.length})</span>
                  </div>
                  <div className="sp-btn-discard" onClick={discardGeneration} role="button">
                    <Icon name="xRed" size={11} style={{ marginRight: '4px' }} />
                    <span>Discard</span>
                  </div>
                </div>
              </div>
            )}

            {!isGenerating && (!currentJob || currentJob.results.length === 0) && (
              <div className="sp-drawer-empty-view">No results yet.</div>
            )}
          </div>
        )}
      </div>

      {!hasResults && (
        <footer className="panel-footer-bar">
          <div
            className={`sp-btn-generate ${
              !validation.canGenerate || isGenerating ? 'disabled' : ''
            }`}
            onClick={handleGenerateClick}
            role="button"
          >
            <div className="sp-btn-generate-content">
              {isGenerating ? (
                <Icon
                  name="loaderWhite"
                  size={12}
                  className="sp-spin"
                  style={{ marginRight: '6px' }}
                />
              ) : (
                <Icon name="zapWhite" size={12} style={{ marginRight: '6px' }} />
              )}
              <span className="sp-btn-generate-label">{getGenerateButtonLabel()}</span>
            </div>
            {validation.canGenerate && !isGenerating && (
              <span className="sp-btn-shortcut-hint">Ctrl+Enter</span>
            )}
          </div>
        </footer>
      )}
    </div>
  );
};
