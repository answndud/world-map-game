import { defineConfig } from 'vite';

const api = { target: 'http://127.0.0.1:5192', changeOrigin: false }; // tools/dev.mjs 가 함께 켜는 서버

export default defineConfig({
  root: 'web',
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { port: 5190, strictPort: true, proxy: { '/api': api, '/s/': api, '/og.jpg': api, '/healthz': api } },
  preview: { port: 5191, strictPort: true },
});
