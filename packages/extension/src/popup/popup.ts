import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  STORAGE_KEYS,
} from '@pluga/protocol';
import type { ManualSession } from '../session-types.js';

const SIDEPANEL_PATH = 'sidepanel/sidepanel.html';

const statusDot = document.getElementById('status-dot') as HTMLSpanElement | null;
const statusText = document.getElementById('status-text') as HTMLSpanElement | null;

const btnReconnect = document.getElementById('btn-reconnect') as HTMLButtonElement | null;
const reconnectText = document.getElementById('reconnect-text') as HTMLSpanElement | null;
const diagBridge = document.getElementById('diag-bridge') as HTMLSpanElement | null;

const toggleAllPages = document.getElementById('toggle-all-pages') as HTMLInputElement | null;
const btnOpenSidepanel = document.getElementById('btn-open-sidepanel') as HTMLButtonElement | null;
const btnNewSession = document.getElementById('btn-new-session') as HTMLButtonElement | null;

let cachedTab: { id?: number; windowId?: number } = {};
let sidePanelAllPages = false;

function refreshActiveTab(): Promise<{ id?: number; windowId?: number }> {
  return chrome.tabs
    .query({ active: true, lastFocusedWindow: true })
    .then(([tab]) => {
      cachedTab = { id: tab?.id, windowId: tab?.windowId };
      return cachedTab;
    })
    .catch(() => cachedTab);
}

function openSidePanel(pendingWork?: Promise<unknown>): void {
  const finish = (promises: Promise<unknown>[]) => {
    Promise.allSettled(pendingWork ? [pendingWork, ...promises] : promises).then(() => window.close());
  };

  const openWithTab = (tab: { id?: number; windowId?: number }) => {
    if (!chrome.sidePanel?.open) {
      finish([chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {})]);
      return;
    }

    if (sidePanelAllPages) {
      if (typeof tab.windowId === 'number') {
        chrome.sidePanel.setOptions({ path: SIDEPANEL_PATH, enabled: true }).catch(() => {});
        if (typeof tab.id === 'number') {
          chrome.sidePanel.setOptions({ tabId: tab.id, enabled: true }).catch(() => {});
        }
        const openPromise = chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
          return chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {});
        });
        finish([openPromise]);
        return;
      }
    } else if (typeof tab.id === 'number') {
      chrome.sidePanel
        .setOptions({ tabId: tab.id, path: SIDEPANEL_PATH, enabled: true })
        .catch(() => {});
      const openPromise = chrome.sidePanel.open({ tabId: tab.id }).catch(() => {
        return chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {});
      });
      const notifyPromise = chrome.runtime
        .sendMessage({ type: 'SIDEPANEL_TAB_SELECTED', tabId: tab.id })
        .catch(() => {});
      finish([openPromise, notifyPromise]);
      return;
    }

    finish([chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(() => {})]);
  };

  if (typeof cachedTab.id === 'number' || typeof cachedTab.windowId === 'number') {
    openWithTab(cachedTab);
    return;
  }

  refreshActiveTab().then(openWithTab);
}

function updateUI(): void {
  chrome.storage.local
    .get(['bridgeConnected', STORAGE_KEYS.SIDE_PANEL_ALL_PAGES])
    .then((data) => {
      const isBridgeConnected = Boolean(data.bridgeConnected);
      sidePanelAllPages = data[STORAGE_KEYS.SIDE_PANEL_ALL_PAGES] === true;
      if (toggleAllPages) {
        toggleAllPages.checked = sidePanelAllPages;
      }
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

toggleAllPages?.addEventListener('change', () => {
  const nextAllPages = toggleAllPages.checked;
  sidePanelAllPages = nextAllPages;
  chrome.runtime
    .sendMessage({
      type: 'SET_SIDE_PANEL_ALL_PAGES',
      allPages: nextAllPages,
      activeTabId: cachedTab.id,
    })
    .catch(() => {
      chrome.storage.local.set({ [STORAGE_KEYS.SIDE_PANEL_ALL_PAGES]: nextAllPages }).catch(() => {});
    });
});

btnOpenSidepanel?.addEventListener('click', () => openSidePanel());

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

btnNewSession?.addEventListener('click', () => {
  const newSession: ManualSession = {
    jobId: `manual_${Date.now()}`,
    mode: 'inpaint',
    variations: [],
    startTime: Date.now(),
  };
  const savePromise = chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_SESSION]: newSession });
  openSidePanel(savePromise);
});

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') {
    updateUI();
  }
});

void refreshActiveTab();
updateUI();
