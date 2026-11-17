import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const src = (pkg: string) => fileURLToPath(new URL(`../../packages/${pkg}/src/index.ts`, import.meta.url));

// LAN IPv4 addresses, so the PC viewer can show QR codes a phone on the same network can open.
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((n): n is NonNullable<typeof n> => !!n && n.family === 'IPv4' && !n.internal)
  .map((n) => n.address);

const supabaseUrl = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';

// HTTPS is required for motion sensors on phones, and an HTTPS page cannot open plain `ws://`,
// so both backends are proxied through this origin:
// - `/pose`     -> the Node pose server (ws backend)
// - `/supabase` -> the Supabase API, including the Realtime WebSocket (supabase backend)
export default defineConfig({
  plugins: [react(), basicSsl()],
  define: {
    __LAN_ADDRESSES__: JSON.stringify(lanAddresses),
    __SUPABASE_ANON_KEY__: JSON.stringify(process.env.SUPABASE_ANON_KEY ?? ''),
  },
  resolve: {
    alias: {
      '@mpu-movil/core': src('core'),
      '@mpu-movil/client': src('client'),
      '@mpu-movil/react': src('react'),
      '@mpu-movil/supabase': src('supabase'),
    },
  },
  server: {
    host: true,
    port: 5174,
    strictPort: true,
    proxy: {
      '/pose': { target: 'ws://localhost:8080', ws: true, changeOrigin: true },
      '/supabase': {
        target: supabaseUrl,
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/supabase/, ''),
      },
    },
  },
});
