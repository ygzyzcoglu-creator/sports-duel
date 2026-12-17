import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import './styles/base.css';
import './styles/cards.css';
import './styles/pages.css';
import './styles/match.css';
import './styles/online.css';
import './styles/leagues.css';
import './styles/economy.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
