import React from 'react';
import { useAppStore } from '../store/app.store.js';
import { Icon } from './Icon.js';

function handleRoleButtonKeyDown(e: React.KeyboardEvent, action: () => void): void {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    action();
  }
}

export const Header: React.FC = () => {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const mode = useAppStore((s) => s.mode);
  const setMode = useAppStore((s) => s.setMode);
  const connectionState = useAppStore((s) => s.connectionState);

  const getStatusInfo = () => {
    switch (connectionState) {
      case 'connected':
        return {
          dotClass: 'dot-connected',
          title: 'Connected — Bridge & Chrome ready',
        };
      case 'waiting_browser':
        return {
          dotClass: 'dot-waiting',
          title: 'Waiting for Chrome extension',
        };
      case 'bridge_offline':
      default:
        return {
          dotClass: 'dot-offline',
          title: 'Offline — Bridge not detected on port 49274',
        };
    }
  };

  const status = getStatusInfo();

  const toggleSettings = () => {
    setActiveTab(activeTab === 'settings' ? 'main' : 'settings');
  };

  if (activeTab !== 'main') {
    return (
      <header className="panel-top-header">
        <div
          className="back-btn"
          onClick={() => setActiveTab('main')}
          onKeyDown={(e) => handleRoleButtonKeyDown(e, () => setActiveTab('main'))}
          role="button"
          tabIndex={0}
        >
          <Icon name="arrowLeft" size={12} style={{ marginRight: '4px' }} />
          <span>Back</span>
        </div>
        <span className="subview-title">Settings</span>
      </header>
    );
  }

  return (
    <header className="panel-top-header">
      <div className="header-tabs">
        <div
          className={`mode-tab-item ${mode === 'inpaint' ? 'active' : ''}`}
          onClick={() => setMode('inpaint')}
          onKeyDown={(e) => handleRoleButtonKeyDown(e, () => setMode('inpaint'))}
          role="button"
          tabIndex={0}
        >
          Inpaint
        </div>
        <div
          className={`mode-tab-item ${mode === 'upscale' ? 'active' : ''}`}
          onClick={() => setMode('upscale')}
          onKeyDown={(e) => handleRoleButtonKeyDown(e, () => setMode('upscale'))}
          role="button"
          tabIndex={0}
        >
          Upscale
        </div>
      </div>

      <div className="nav-actions">
        <div
          className="status-dot-btn"
          onClick={toggleSettings}
          onKeyDown={(e) => handleRoleButtonKeyDown(e, toggleSettings)}
          title={status.title}
          role="button"
          tabIndex={0}
        >
          <span className={`dot ${status.dotClass}`} />
        </div>
        <div
          className="nav-icon-btn"
          onClick={toggleSettings}
          onKeyDown={(e) => handleRoleButtonKeyDown(e, toggleSettings)}
          title="Settings"
          role="button"
          tabIndex={0}
        >
          <Icon name="settings" size={13} />
        </div>
      </div>
    </header>
  );
};
