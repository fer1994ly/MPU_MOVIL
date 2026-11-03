import { fileURLToPath } from 'node:url';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

const src = (pkg: string) => fileURLToPath(new URL(`../../packages/${pkg}/src/index.ts`, import.meta.url));

// The page is served over HTTPS (required for sensor access on phones). Browsers refuse plain
// `ws://` from an HTTPS page, so `/pose` is proxied to the Node server: the phone connects to
// `wss://<this-host>:5173/pose` and Vite forwards it to `ws://localhost:8080/pose`.
export default defineConfig({
  plugins: [basicSsl()],
  resolve: {
    alias: {
      '@mpu-movil/core': src('core'),
      '@mpu-movil/client': src('client'),
    },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/pose': { target: 'ws://localhost:8080', ws: true, changeOrigin: true },
    },
  },
});
