import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Builds straight into ../media/webview — the folder the extension's webview loads from.
export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('../src/shared', import.meta.url)) },
  },
  server: { fs: { allow: ['..'] } },
  build: {
    outDir: '../media/webview',
    emptyOutDir: true,
    sourcemap: false,
    // The webview loads its script from the local disk: one large file costs nothing.
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/index.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name].[ext]',
      },
    },
  },
});
