import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@doc-preview/react/styles.css';
import '@doc-preview/react/office-fonts';
import './demo.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
