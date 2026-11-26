import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const workerDependencies = ['manifold-3d', 'meshoptimizer', 'fflate', 'saxes', 'three/src/extras/Earcut.js'];

export default defineConfig(({ command, isPreview }) => {
  // A stale install can serve the editor but fail to start the shared import worker.
  if (command === 'serve' && !isPreview) {
    for (const dependency of workerDependencies) {
      try {
        import.meta.resolve(dependency);
      } catch (error) {
        if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
        throw new Error(`Missing import dependency "${dependency}". Run npm ci (npm.cmd ci in PowerShell) and restart Vite.`);
      }
    }
  }

  return {
    // Relative assets support both the root and a GitHub Pages project path.
    base: './',
    plugins: [react()],
    // Discover worker-only dependencies before the first click or file drop.
    optimizeDeps: { include: workerDependencies },
    worker: { format: 'es' },
    build: { assetsInlineLimit: 0 },
  };
});
