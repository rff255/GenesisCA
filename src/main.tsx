import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { probeGpu } from './model/gpuAvailability';
import './index.css';

void probeGpu();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
