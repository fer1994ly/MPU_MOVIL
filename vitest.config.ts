import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (p: string) => fileURLToPath(new URL(`./packages/${p}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@mpu-movil/core': src('core'),
      '@mpu-movil/client': src('client'),
      '@mpu-movil/server-ws': src('server-ws'),
      '@mpu-movil/supabase': src('supabase'),
      '@mpu-movil/react': src('react'),
      '@mpu-movil/server': src('server'),
    },
  },
  test: {
    passWithNoTests: true,
    include: [
      'packages/*/src/**/*.test.{ts,tsx}',
      'packages/*/test/**/*.test.{ts,tsx}',
      'examples/*/src/**/*.test.{ts,tsx}',
    ],
    // React components and hooks render in a DOM; everything else stays in Node.
    environmentMatchGlobs: [
      ['packages/react/**', 'jsdom'],
      ['examples/react-demo/**', 'jsdom'],
    ],
  },
});
