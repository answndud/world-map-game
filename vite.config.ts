import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { port: 5190, strictPort: true },
  preview: { port: 5191, strictPort: true },
});
