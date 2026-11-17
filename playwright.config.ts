import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end: the real demo page (Vite, HTTPS) in an emulated phone browser streams poses to the real
 * Node server; the test listens on the viewer relay and compares them with the simulated ground truth.
 * Run `npm run test:e2e` (builds first, because the Node server imports the packages' dist).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1, // both projects share the same servers and viewer relay
  reporter: [['list']],
  use: { ignoreHTTPSErrors: true, trace: 'retain-on-failure' },
  projects: [
    // WebKit with an iPhone profile, and Chromium with an Android one.
    { name: 'iphone-safari', testMatch: /phone-orientation/, use: { ...devices['iPhone 15 Pro'] } },
    { name: 'android-chrome', testMatch: /phone-orientation/, use: { ...devices['Pixel 7'] } },
    // Real Mobile Safari in the Xcode iOS Simulator via safaridriver (macOS only; skips otherwise).
    { name: 'iphone-simulator', testMatch: /ios-simulator/ },
  ],
  webServer: [
    {
      command: 'npm start -w @mpu-movil/example-node-server',
      port: 8081,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev -w @mpu-movil/example-browser-demo',
      url: 'https://localhost:5173',
      ignoreHTTPSErrors: true,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
