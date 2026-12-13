import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

declare const __APP_VERSION__: string;
declare const __APP_BUILD__: string;
(window as unknown as { __BE3D_VERSION__: string }).__BE3D_VERSION__ = `${__APP_VERSION__} (${__APP_BUILD__})`;

window.addEventListener('error', (e) => console.error('[BE3D]', e.message));

createRoot(document.getElementById('root')!).render(
  <App />,
);

// PWA: offline support (production builds only)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    // the first takeover on a first visit is not an update; any later one is
    let controlled = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      // look for a newer build whenever the game comes back to the foreground, and every 20 minutes
      const check = () => { reg.update().catch(() => {}); };
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, 20 * 60 * 1000);
    }).catch((err) => console.warn('service worker registration failed', err));
    // a new build took over: offer a reload (the page keeps running the old build until then)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (controlled) window.dispatchEvent(new Event('be3d-update'));
      controlled = true;
    });
  });
}
