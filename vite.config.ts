import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { meshProxy } from './server/meshProxy';
import { computeStamp, STAMP_FILE } from './server/buildStamp.mjs';

/** Writes dist/build-stamp.json so the production server reports the same content hash the dev server computes live. */
function buildStamp(): Plugin {
  return {
    name: 'build-stamp',
    apply: 'build',
    closeBundle() {
      const s = computeStamp(import.meta.dirname);
      fs.writeFileSync(path.join(import.meta.dirname, 'dist', STAMP_FILE), JSON.stringify({ ...s, builtAt: new Date().toISOString() }));
    },
  };
}

export default defineConfig(({ mode }) => {
  // Server-side only: MESH_* vars never reach the client bundle (Vite only exposes VITE_* to import.meta.env).
  const env = loadEnv(mode, import.meta.dirname, 'MESH_');
  return {
    plugins: [react(), tailwindcss(), meshProxy(env, import.meta.dirname), buildStamp()],
    resolve: {
      alias: { '@': path.resolve(import.meta.dirname, './src') },
      dedupe: ['three', 'react', 'react-dom'],
    },
    server: { host: '127.0.0.1', strictPort: true },
    worker: { format: 'es' },
    build: { chunkSizeWarningLimit: 4000, target: 'es2022' },
  };
});
