import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative asset URLs support both a root deployment and a GitHub Pages project path.
export default defineConfig({
  base: './',
  plugins: [react()],
  // The first worker job should not trigger a dev-server reload for new dependencies.
  optimizeDeps: { include: ['manifold-3d', 'meshoptimizer'] },
  worker: { format: 'es' },
  build: { assetsInlineLimit: 0 },
});
