import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@anypreview/react/styles.css';
import '@anypreview/react/office-fonts';
import './demo.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
