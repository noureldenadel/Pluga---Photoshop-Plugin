import React, { useEffect } from 'react';
import { useAppStore } from './store/app.store.js';
import { PhotoshopService } from './services/photoshop.service.js';
import { Header } from './components/Header.js';
import { MainPanel } from './components/MainPanel.js';
import { SettingsScreen } from './components/SettingsScreen.js';

export const App: React.FC = () => {
  const activeTab = useAppStore((s) => s.activeTab);
  const currentJob = useAppStore((s) => s.currentJob);
  const selectVariant = useAppStore((s) => s.selectVariant);
  const togglePeekOriginal = useAppStore((s) => s.togglePeekOriginal);
  const refreshCanvasInfo = useAppStore((s) => s.refreshCanvasInfo);

  useEffect(() => {
    void refreshCanvasInfo();
    const handleFocus = () => {
      void refreshCanvasInfo();
    };
    window.addEventListener('focus', handleFocus);

    const unsubscribe = PhotoshopService.subscribeToCanvasChanges(() => {
      void refreshCanvasInfo();
    });

    return () => {
      window.removeEventListener('focus', handleFocus);
      unsubscribe();
    };
  }, [refreshCanvasInfo]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (currentJob && currentJob.results.length > 0) {
        if (e.key >= '1' && e.key <= '9') {
          const idx = parseInt(e.key, 10) - 1;
          if (idx < currentJob.results.length) {
            e.preventDefault();
            void selectVariant(idx);
          }
        }
      }

      if ((e.key === 'o' || e.key === 'O') && currentJob && !e.repeat) {
        e.preventDefault();
        void togglePeekOriginal(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if ((e.key === 'o' || e.key === 'O') && currentJob) {
        e.preventDefault();
        void togglePeekOriginal(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [currentJob, selectVariant, togglePeekOriginal]);

  return (
    <div className="panel-container">
      <Header />
      {activeTab === 'main' && <MainPanel />}
      {activeTab === 'settings' && <SettingsScreen />}
    </div>
  );
};
