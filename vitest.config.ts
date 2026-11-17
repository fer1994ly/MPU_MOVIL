import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (p: string) => fileURLToPath(new URL(`./packages/${p}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@mpu-movil/core': src('core'),
      '@mpu-movil/client': src('client'),
      '@mpu-movil/server-ws': src('server-ws'),
      '@mpu-movil/server': src('server'),
    },
  },
  test: {
    passWithNoTests: true,
    include: [
      'packages/*/src/**/*.test.ts',
      'packages/*/test/**/*.test.ts',
      'examples/*/src/**/*.test.ts',
    ],
  },
});
