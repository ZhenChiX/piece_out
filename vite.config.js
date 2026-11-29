import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { readSiteContent } from './scripts/site-content.mjs';
import { renderHome } from './src/site/home.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const entry = (file) => fileURLToPath(new URL(file, import.meta.url));
const workerDependencies = ['manifold-3d', 'meshoptimizer', 'fflate', 'saxes', 'three-mesh-bvh'];

export default defineConfig(({ command, isPreview, mode }) => {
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

  const auth = loadEnv(mode, root, 'VITE_').VITE_CMS_AUTH_ORIGIN?.trim();
  if (auth) {
    const url = URL.parse(auth);
    if (!url || url.protocol !== 'https:' || (auth !== url.origin && auth !== url.origin + '/')) {
      throw new Error('VITE_CMS_AUTH_ORIGIN must be the HTTPS origin of your authentication Worker.');
    }
  }

  return {
    // Relative assets support both the root and a project-path deployment.
    base: './',
    plugins: [react(), {
      name: 'pieceout-public-content',
      transformIndexHtml(html, { filename }) {
        if (filename !== entry('index.html')) return html;
        const { documents, heroImage } = readSiteContent(root);
        return renderHome(html, documents, heroImage);
      },
    }],
    define: {
      __CMS_PREVIEW__: JSON.stringify(Boolean(process.env.CF_PAGES_BRANCH && process.env.CF_PAGES_BRANCH !== 'main')),
    },
    // Discover worker-only dependencies before the first click or file drop.
    optimizeDeps: { include: workerDependencies },
    worker: { format: 'es' },
    build: {
      assetsInlineLimit: 0,
      license: { fileName: 'third-party-licenses.md' },
      rolldownOptions: {
        input: { home: entry('index.html'), editor: entry('app/index.html'), admin: entry('admin/index.html') },
      },
    },
  };
});
