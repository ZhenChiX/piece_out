import { createRoot } from 'react-dom/client';
import { App } from './ui/App.tsx';
import './style.css';

// React owns controls and committed job state. Three.js owns the viewport canvas.
createRoot(document.getElementById('root')!).render(<App />);
