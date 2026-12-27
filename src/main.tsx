import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register service worker safely in production and dev preview for offline caching + background alerts
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!import.meta.env.PROD || refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        const checkUpdate = () => {
          if (navigator.onLine) {
            registration.update().catch(() => {});
          }
        };
        if (import.meta.env.PROD) {
          window.setTimeout(checkUpdate, 3000);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') checkUpdate();
          });
          window.setInterval(checkUpdate, 60_000);
        }
      },
    });
  } catch {
    // Ignore SW registration errors in restricted preview contexts
  }
}

createRoot(document.getElementById('root')!).render(<App />);
