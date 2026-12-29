import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
const worker = `http://127.0.0.1:${Number(process.env.PORT || 4318)}`;
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: process.env.VI_LOCAL_ONLY === '1' ? '../../node_modules/.vite-local' : undefined,
  server: {
    host: '127.0.0.1', port: Number(process.env.VI_DEV_PORT || 4317), strictPort: true,
    proxy: { '/api': worker, '/media': worker },
    fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] }
  },
  build: {
    outDir: '../../dist', emptyOutDir: true,
    // Keep the React runtime cacheable across frequent editor updates.
    rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom/client', 'react/jsx-runtime'] } } }
  }
});
