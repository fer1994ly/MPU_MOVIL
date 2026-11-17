import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { readConfig } from './config';
import './styles.css';

const location = new URL(window.location.href);
const config = readConfig(location, import.meta.env as Record<string, string | undefined>);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App config={config} location={location} />
  </StrictMode>,
);
