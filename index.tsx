
import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { FestiveAmbianceProvider } from './contexts/FestiveAmbianceContext';
import { GuideOverlayProvider } from './contexts/GuideOverlayContext';
import { InteractiveGuideOverlay } from './components/guide/InteractiveGuideOverlay';
import { isChunkLoadError, triggerSafeChunkReload } from './src/utils/lazyWithRetry';

// Auto-recover seamlessly if a new Firebase deployment invalidated old hashed JS chunks
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  triggerSafeChunkReload();
});

window.addEventListener('unhandledrejection', (event) => {
  if (isChunkLoadError(event.reason)) {
    event.preventDefault();
    triggerSafeChunkReload();
  }
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <FestiveAmbianceProvider>
      <GuideOverlayProvider>
        <App />
        <InteractiveGuideOverlay />
      </GuideOverlayProvider>
    </FestiveAmbianceProvider>
  </React.StrictMode>
);

if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'NOTIFICATION_NAVIGATE' && event.data.payload?.targetModule) {
      window.dispatchEvent(
        new CustomEvent('change-module', {
          detail: {
            module: event.data.payload.targetModule,
            tab: event.data.payload.targetTab,
            itemId: event.data.payload.targetId,
            alertId: event.data.payload.alertId,
          },
        })
      );
    }
  });
}
