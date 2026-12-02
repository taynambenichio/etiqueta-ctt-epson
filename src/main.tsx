import { createRoot } from 'react-dom/client';
import workerSource from 'pdfjs-dist/legacy/build/pdf.worker.mjs?raw';
import { App } from './App.js';
import { configureWorker } from './pdf-engine.js';
import './styles.css';

configureWorker(workerSource);
createRoot(document.getElementById('root')!).render(<App />);
