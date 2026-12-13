import React from 'react';
import { STANDARD_RATIOS, type StandardRatio } from '@pluga/protocol';
import { useAppStore } from '../store/app.store.js';
import { Icon } from './Icon.js';

export const SettingsScreen: React.FC = () => {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const connectionState = useAppStore((s) => s.connectionState);
  const reconnect = useAppStore((s) => s.reconnect);
  const statusDetails = useAppStore((s) => s.statusDetails);

  const isConnected = connectionState === 'connected';
  const enabledRatios = settings.enabledRatios;

  const toggleRatio = (ratio: StandardRatio) => {
    const isEnabled = enabledRatios.includes(ratio);
    if (isEnabled && enabledRatios.length <= 1) {
      return;
    }
    const next = isEnabled
      ? enabledRatios.filter((r) => r !== ratio)
      : STANDARD_RATIOS.filter((r) => r === ratio || enabledRatios.includes(r));
    updateSettings({ enabledRatios: next });
  };

  return (
    <div className="panel-scroll-content">
      <div className="sp-card" style={{ marginBottom: '10px' }}>
        <div className="sp-card-header">
          <div>
            <div className="sp-card-title">Bridge</div>
            <div
              style={{
                fontSize: '11.5px',
                fontWeight: 600,
                color: isConnected ? 'var(--accent-success)' : 'var(--text-main)',
                display: 'flex',
                alignItems: 'center',
                marginTop: '3px',
              }}
            >
              <span
                className={`status-dot ${
                  isConnected
                    ? 'dot-connected'
                    : connectionState === 'bridge_offline'
                    ? 'dot-offline'
                    : 'dot-waiting'
                }`}
              />
              <span>
                {isConnected
                  ? 'Connected'
                  : connectionState === 'bridge_offline'
                  ? 'Offline'
                  : 'Waiting Chrome'}
              </span>
            </div>
          </div>
          <div
            className="sp-btn-secondary"
            onClick={reconnect}
            role="button"
            tabIndex={0}
          >
            <Icon name="refresh" size={10} style={{ marginRight: '4px' }} />
            <span>Reconnect</span>
          </div>
        </div>

        <div style={{ borderTop: '1px solid var(--border-subtle)', margin: '8px 0' }} />

        <div className="sp-info-row">
          <span className="sp-info-muted">Local Server</span>
          <span
            className="sp-info-val"
            style={{
              color:
                connectionState !== 'bridge_offline'
                  ? 'var(--accent-success)'
                  : 'var(--accent-danger)',
            }}
          >
            {connectionState !== 'bridge_offline' ? 'Online (:49274)' : 'Offline'}
          </span>
        </div>

        <div className="sp-info-row">
          <span className="sp-info-muted">Side Panel</span>
          <span
            className="sp-info-val"
            style={{
              color: isConnected ? 'var(--accent-success)' : 'var(--accent-warning)',
            }}
          >
            {isConnected ? 'Ready' : 'Waiting'}
          </span>
        </div>

        {statusDetails && (
          <div
            style={{
              fontSize: '9.5px',
              color: 'var(--text-secondary)',
              background: 'var(--bg-header)',
              padding: '5px 7px',
              borderRadius: '3px',
              border: '1px solid var(--border-subtle)',
              marginTop: '6px',
            }}
          >
            {statusDetails}
          </div>
        )}
      </div>

      <div className="sp-card" style={{ marginBottom: '10px' }}>
        <div className="sp-card-header" style={{ marginBottom: '8px' }}>
          <span className="sp-card-title">Export & Placement</span>
        </div>

        <div className="sp-field-group">
          <div className="sp-field-label">Export Background</div>
          <div className="sp-chips-row">
            <div
              className={`sp-chip-btn ${settings.exportAlphaMode === 'alpha' ? 'active' : ''}`}
              onClick={() => updateSettings({ exportAlphaMode: 'alpha' })}
              role="button"
              tabIndex={0}
            >
              Alpha
            </div>
            <div
              className={`sp-chip-btn ${
                settings.exportAlphaMode === 'white_matte' ? 'active' : ''
              }`}
              onClick={() => updateSettings({ exportAlphaMode: 'white_matte' })}
              role="button"
              tabIndex={0}
            >
              White matte
            </div>
          </div>
        </div>

        <div className="sp-field-group">
          <div className="sp-field-label">32-Bit Export</div>
          <div className="sp-chips-row">
            <div
              className={`sp-chip-btn ${settings.hdrExportMode === 'standard' ? 'active' : ''}`}
              onClick={() => updateSettings({ hdrExportMode: 'standard' })}
              role="button"
              tabIndex={0}
            >
              Standard
            </div>
            <div
              className={`sp-chip-btn ${settings.hdrExportMode === 'tonemap' ? 'active' : ''}`}
              onClick={() => updateSettings({ hdrExportMode: 'tonemap' })}
              role="button"
              tabIndex={0}
            >
              Tone-map
            </div>
          </div>
        </div>

        <label className="sp-checkbox-row" style={{ marginTop: '6px' }}>
          <input
            type="checkbox"
            checked={settings.export16BitPng}
            onChange={(e) => updateSettings({ export16BitPng: e.target.checked })}
          />
          <span className="sp-checkbox-label">Export 16-bit PNG</span>
        </label>

        <label className="sp-checkbox-row" style={{ marginTop: '6px', marginBottom: 0 }}>
          <input
            type="checkbox"
            checked={settings.insertAsSmartObject}
            onChange={(e) => updateSettings({ insertAsSmartObject: e.target.checked })}
          />
          <span className="sp-checkbox-label">Insert as Smart Objects</span>
        </label>
      </div>

      <div className="sp-card" style={{ marginBottom: '10px' }}>
        <div className="sp-card-header" style={{ marginBottom: '8px' }}>
          <span className="sp-card-title">
            Aspect Ratios ({enabledRatios.length}/{STANDARD_RATIOS.length})
          </span>
          {enabledRatios.length < STANDARD_RATIOS.length && (
            <div
              className="sp-field-action-link"
              onClick={() => updateSettings({ enabledRatios: [...STANDARD_RATIOS] })}
              role="button"
              tabIndex={0}
            >
              All
            </div>
          )}
        </div>

        <div className="sp-chips-grid">
          {STANDARD_RATIOS.map((r) => {
            const isActive = enabledRatios.includes(r);
            return (
              <div
                key={r}
                className={`sp-chip-btn ${isActive ? 'active' : ''}`}
                onClick={() => toggleRatio(r)}
                role="button"
                tabIndex={0}
              >
                {r}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
