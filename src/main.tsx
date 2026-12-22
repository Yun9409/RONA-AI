import { Capacitor } from '@capacitor/core';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

try {
  const platform = Capacitor.getPlatform();
  if (platform) {
    document.documentElement.classList.add(`plt-${platform}`);
  }
} catch {
  // Ignore outside Capacitor runtime
}

createRoot(document.getElementById('root')!).render(<App />);
