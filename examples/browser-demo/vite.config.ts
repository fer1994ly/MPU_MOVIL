import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

const src = (pkg: string) => fileURLToPath(new URL(`../../packages/${pkg}/src/index.ts`, import.meta.url));

// Non-internal IPv4 addresses of this machine, so the page opened on the PC can show a QR code
// pointing the phone at an address it can actually reach on the LAN.
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((n): n is NonNullable<typeof n> => !!n && n.family === 'IPv4' && !n.internal)
  .map((n) => n.address);

// The page is served over HTTPS (required for sensor access on phones). Browsers refuse plain
// `ws://` from an HTTPS page, so `/pose` is proxied to the Node server: the phone connects to
// `wss://<this-host>:5173/pose` and Vite forwards it to `ws://localhost:8080/pose`.
export default defineConfig({
  plugins: [basicSsl()],
  define: { __LAN_ADDRESSES__: JSON.stringify(lanAddresses) },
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
      '/viewer': { target: 'ws://localhost:8081', ws: true, changeOrigin: true },
    },
  },
});
