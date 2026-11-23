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
  const connectionState = useAppStore((s) => s.connectionState);

  const getStatusInfo = () => {
    switch (connectionState) {
      case 'connected':
        return {
          label: 'Connected',
          dotClass: 'dot-connected',
          title: 'Bridge & Chrome ready',
        };
      case 'waiting_browser':
        return {
          label: 'Waiting Chrome',
          dotClass: 'dot-waiting',
          title: 'Waiting for Chrome extension',
        };
      case 'bridge_offline':
      default:
        return {
          label: 'Offline',
          dotClass: 'dot-offline',
          title: 'Bridge offline on port 49274',
        };
    }
  };

  const status = getStatusInfo();

  const toggleSettings = () => {
    setActiveTab(activeTab === 'settings' ? 'main' : 'settings');
  };

  return (
    <>
      <header className="panel-top-header">
        <div className="plugin-brand">
          <Icon name="pluga" size={14} style={{ marginRight: '5px' }} />
          <span className="plugin-title">Pluga</span>
          <div
            className="status-pill"
            onClick={toggleSettings}
            onKeyDown={(e) => handleRoleButtonKeyDown(e, toggleSettings)}
            title={status.title}
            role="button"
            tabIndex={0}
          >
            <span className={`dot ${status.dotClass}`} />
            <span className="status-label-text">{status.label}</span>
          </div>
        </div>

        <div className="nav-actions">
          <div
            className={`nav-icon-btn ${activeTab === 'settings' ? 'active' : ''}`}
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

      {activeTab !== 'main' && (
        <div className="subview-header">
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
        </div>
      )}
    </>
  );
};
