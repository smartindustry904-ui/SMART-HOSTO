
import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { FestiveAmbianceProvider } from './contexts/FestiveAmbianceContext';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <FestiveAmbianceProvider>
      <App />
    </FestiveAmbianceProvider>
  </React.StrictMode>
);

if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
