import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

/**
 * Static build configuration for headless Kaggle Cloud rendering (render-dist/).
 * Uses relative asset paths (`base: './'`) so the output opens from any folder
 * or local HTTP server without external CDN requests.
 */
export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: {
    outDir: 'render-dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
});
