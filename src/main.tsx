import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register service worker safely for offline caching & standalone updates
try {
  registerSW({ immediate: true });
} catch {
  // Ignore SW registration errors in restricted preview contexts
}

createRoot(document.getElementById('root')!).render(<App />);
