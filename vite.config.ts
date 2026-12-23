import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
      '@foliate': path.resolve(rootDir, 'vendor/foliate-js'),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: false,
    fs: {
      allow: [rootDir],
    },
  },
  build: {
    target: ['es2022', 'chrome105', 'safari16'],
    minify: 'esbuild',
    sourcemap: false,
  },
  optimizeDeps: {
    exclude: ['@foliate/epub.js', '@foliate/paginator.js'],
  },
});
