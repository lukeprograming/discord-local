import { defineConfig } from 'vite';
import { wasmBase64 } from './vite-wasm-base64.ts';

// Ponte do Claude (ponte/): página oculta que entra na call. Não vai no instalador do app.
export default defineConfig({
  root: 'ponte',
  base: './',
  plugins: [wasmBase64()],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0 },
});
