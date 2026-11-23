import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  STORAGE_KEYS,
} from '@pluga/protocol';
import type { ManualSession } from '../session-types.js';

const statusDot = document.getElementById('status-dot') as HTMLSpanElement | null;
const statusText = document.getElementById('status-text') as HTMLSpanElement | null;

const btnReconnect = document.getElementById('btn-reconnect') as HTMLButtonElement | null;
const reconnectText = document.getElementById('reconnect-text') as HTMLSpanElement | null;
const diagBridge = document.getElementById('diag-bridge') as HTMLSpanElement | null;

const btnOpenSidepanel = document.getElementById('btn-open-sidepanel') as HTMLButtonElement | null;
const btnNewSession = document.getElementById('btn-new-session') as HTMLButtonElement | null;

function openSidePanel(): void {
  chrome.tabs
    .query({ active: true, lastFocusedWindow: true })
    .then(([tab]) => {
      if (tab?.windowId && chrome.sidePanel?.open) {
        chrome.sidePanel
          .open({ windowId: tab.windowId })
          .then(() => window.close())
          .catch(() => {
            chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {});
            window.close();
          });
      } else {
        chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {});
        window.close();
      }
    })
    .catch(() => {
      chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {});
      window.close();
    });
}

function updateUI(): void {
  chrome.storage.local
    .get(['bridgeConnected'])
    .then((data) => {
      const isBridgeConnected = Boolean(data.bridgeConnected);
      if (statusDot && statusText) {
        statusDot.className = isBridgeConnected ? 'sp-status-dot connected' : 'sp-status-dot dot-offline';
        statusText.textContent = isBridgeConnected ? 'Connected' : 'Offline';
      }
      if (diagBridge) {
        diagBridge.className = isBridgeConnected
          ? 'sp-diag-value value-online'
          : 'sp-diag-value value-offline';
        diagBridge.textContent = isBridgeConnected
          ? `${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`
          : `Offline (:${DEFAULT_BRIDGE_PORT})`;
      }
    })
    .catch(() => {});
}

btnOpenSidepanel?.addEventListener('click', openSidePanel);

btnReconnect?.addEventListener('click', () => {
  if (reconnectText) reconnectText.textContent = 'Checking...';
  chrome.runtime.sendMessage(
    { type: 'RECONNECT_BRIDGE' },
    (res?: { success?: boolean }) => {
      const online = Boolean(res?.success);
      if (reconnectText) {
        reconnectText.textContent = online ? 'Connected' : 'Offline';
        setTimeout(() => {
          reconnectText.textContent = 'Reconnect';
        }, 1500);
      }
      updateUI();
    }
  );
});

btnNewSession?.addEventListener('click', async () => {
  const newSession: ManualSession = {
    jobId: `manual_${Date.now()}`,
    mode: 'inpaint',
    variations: [],
    startTime: Date.now(),
  };
  await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: newSession });
  openSidePanel();
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') {
    updateUI();
  }
});

updateUI();
