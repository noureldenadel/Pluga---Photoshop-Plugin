import React, { useState } from 'react';
import {
  calculateUpscaleTiles,
  UPSCALE_MAX_GRID,
  type SourceType,
  type UpscaleOverlap,
} from '@pluga/protocol';
import { useAppStore } from '../store/app.store.js';
import { Icon } from './Icon.js';

const OVERLAP_OPTIONS: { id: UpscaleOverlap; label: string }[] = [
  { id: 'tight', label: 'Tight' },
  { id: 'normal', label: 'Normal' },
  { id: 'wide', label: 'Wide' },
];

interface StepperProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
}

const Stepper: React.FC<StepperProps> = ({ label, value, onChange }) => {
  const step = (delta: number) => onChange(Math.min(UPSCALE_MAX_GRID, Math.max(1, value + delta)));
  return (
    <div className="sp-stepper">
      <span className="sp-stepper-label">{label}</span>
      <div className="sp-stepper-controls">
        <div className="sp-stepper-btn" onClick={() => step(-1)} role="button" tabIndex={0}>
          -
        </div>
        <span className="sp-stepper-value">{value}</span>
        <div className="sp-stepper-btn" onClick={() => step(1)} role="button" tabIndex={0}>
          +
        </div>
      </div>
    </div>
  );
};

export const UpscaleControls: React.FC = () => {
  const canvasInfo = useAppStore((s) => s.canvasInfo);
  const source = useAppStore((s) => s.source);
  const setSource = useAppStore((s) => s.setSource);
  const upscale = useAppStore((s) => s.upscale);
  const setUpscale = useAppStore((s) => s.setUpscale);

  const [seamOpen, setSeamOpen] = useState(false);

  const dims = canvasInfo?.docDimensions;
  const grid = dims ? calculateUpscaleTiles(dims.width, dims.height, upscale) : null;
  const firstTile = grid?.tiles[0];

  return (
    <>
      <div className="sp-section">
        <div className="sp-field-header-row">
          <div className="sp-field-label">Source</div>
          <div className="sp-field-meta-text">
            {dims ? `${dims.width} × ${dims.height} px` : 'No document'}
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

      <div className="sp-section">
        <div className="sp-field-header-row">
          <div className="sp-field-label">Grid</div>
          <div className="sp-field-meta-text">
            {grid && firstTile
              ? `${grid.cols}×${grid.rows} · ${grid.tiles.length} tiles (${firstTile.w}×${firstTile.h})`
              : ''}
          </div>
        </div>
        <div className="sp-segmented">
          <div
            className={`sp-seg-btn ${upscale.gridMode === 'auto' ? 'active' : ''}`}
            onClick={() => setUpscale({ gridMode: 'auto' })}
            role="button"
          >
            Auto 1K
          </div>
          <div
            className={`sp-seg-btn ${upscale.gridMode === 'custom' ? 'active' : ''}`}
            onClick={() => setUpscale({ gridMode: 'custom' })}
            role="button"
          >
            Custom
          </div>
        </div>
        {upscale.gridMode === 'custom' && (
          <div className="sp-stepper-row">
            <Stepper label="Cols" value={upscale.cols} onChange={(cols) => setUpscale({ cols })} />
            <span className="sp-stepper-times">×</span>
            <Stepper label="Rows" value={upscale.rows} onChange={(rows) => setUpscale({ rows })} />
          </div>
        )}
      </div>

      <div className="sp-section">
        <div className="sp-field-label">Output</div>
        <div className="sp-segmented">
          <div
            className={`sp-seg-btn ${upscale.output === 'new' ? 'active' : ''}`}
            onClick={() => setUpscale({ output: 'new' })}
            role="button"
          >
            New doc
          </div>
          <div
            className={`sp-seg-btn ${upscale.output === 'current' ? 'active' : ''}`}
            onClick={() => setUpscale({ output: 'current' })}
            role="button"
          >
            Current canvas
          </div>
        </div>
      </div>

      <div className="sp-accordion">
        <div
          className="sp-accordion-header"
          onClick={() => setSeamOpen(!seamOpen)}
          role="button"
        >
          <div className="sp-accordion-title">
            <Icon
              name={seamOpen ? 'chevronDown' : 'chevronRight'}
              size={11}
              style={{ marginRight: '6px' }}
            />
            <span>Seam Blend</span>
          </div>
          <span className="sp-field-meta-text">{upscale.feather} px</span>
        </div>
        {seamOpen && (
          <div className="sp-accordion-body">
            <div className="sp-field-label">Overlap</div>
            <div className="sp-segmented" style={{ marginBottom: '8px' }}>
              {OVERLAP_OPTIONS.map((o) => (
                <div
                  key={o.id}
                  className={`sp-seg-btn ${upscale.overlap === o.id ? 'active' : ''}`}
                  onClick={() => setUpscale({ overlap: o.id })}
                  role="button"
                >
                  {o.label}
                </div>
              ))}
            </div>
            <div className="sp-slider-row">
              <div className="sp-slider-header">
                <span className="sp-slider-label">Feather</span>
                <span className="sp-slider-value">{upscale.feather} px</span>
              </div>
              <input
                type="range"
                min="0"
                max="200"
                value={upscale.feather}
                onChange={(e) => setUpscale({ feather: parseInt(e.target.value, 10) })}
                className="sp-slider"
              />
            </div>
          </div>
        )}
      </div>
    </>
  );
};

