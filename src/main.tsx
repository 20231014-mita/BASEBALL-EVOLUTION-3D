import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

declare const __APP_VERSION__: string;
(window as unknown as { __BE3D_VERSION__: string }).__BE3D_VERSION__ = __APP_VERSION__;

window.addEventListener('error', (e) => console.error('[BE3D]', e.message));

createRoot(document.getElementById('root')!).render(
  <App />,
);

// PWA: offline support (production builds only)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('service worker registration failed', err));
  });
}
