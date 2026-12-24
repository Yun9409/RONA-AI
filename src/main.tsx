import { Capacitor } from '@capacitor/core';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {
  applyHomeTileOpacityCssVars,
  loadPersistedHomeTileOpacity,
} from './utils/tileOpacity';

try {
  const platform = Capacitor.getPlatform();
  if (platform) {
    document.documentElement.classList.add(`plt-${platform}`);
  }
} catch {
  // Ignore outside Capacitor runtime
}

applyHomeTileOpacityCssVars(loadPersistedHomeTileOpacity());

createRoot(document.getElementById('root')!).render(<App />);
