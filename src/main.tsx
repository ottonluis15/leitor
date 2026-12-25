import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/literata';
import '@fontsource-variable/literata/wght-italic.css';
import './styles/tokens.css';
import './styles/pdfTextLayer.css';
import { initAndroidSystemUi } from './services/androidSystemUi';
import { App } from './App';

initAndroidSystemUi();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
