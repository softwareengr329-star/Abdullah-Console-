import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register service worker safely in production builds and auto-update when a new deployment is live
if (import.meta.env.PROD) {
  try {
    let refreshing = false;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });
    }

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        const checkUpdate = () => {
          if (navigator.onLine) {
            registration.update().catch(() => {});
          }
        };
        // Check immediately and whenever app returns to foreground
        window.setTimeout(checkUpdate, 3000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') checkUpdate();
        });
        window.setInterval(checkUpdate, 60_000);
      },
    });
  } catch {
    // Ignore SW registration errors in restricted preview contexts
  }
}

createRoot(document.getElementById('root')!).render(<App />);
