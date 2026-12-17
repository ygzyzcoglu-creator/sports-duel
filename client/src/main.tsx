import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Only the Latin subsets (Turkish needs latin-ext); other scripts are never shipped.
import '@fontsource/rajdhani/latin-600.css';
import '@fontsource/rajdhani/latin-ext-600.css';
import '@fontsource/rajdhani/latin-700.css';
import '@fontsource/rajdhani/latin-ext-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-ext-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-ext-600.css';
import './styles/base.css';
import './styles/cards.css';
import './styles/pages.css';
import './styles/match.css';
import './styles/online.css';
import './styles/leagues.css';
import './styles/economy.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Installable PWA: only the production build registers the service worker (dev uses Vite's HMR).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
