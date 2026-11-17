import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end: the real demo page (Vite, HTTPS) in an emulated phone browser streams poses to the real
 * Node server; the test subscribes as a viewer and compares them with the simulated ground truth.
 * Run `npm run test:e2e` (builds first, because the Node server imports the packages' dist).
 */
const supabase = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_ANON_KEY;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1, // both projects share the same servers
  reporter: [['list']],
  use: { ignoreHTTPSErrors: true, trace: 'retain-on-failure' },
  projects: [
    // WebKit with an iPhone profile, and Chromium with an Android one.
    { name: 'iphone-safari', testMatch: /phone-orientation/, use: { ...devices['iPhone 15 Pro'] } },
    { name: 'android-chrome', testMatch: /phone-orientation/, use: { ...devices['Pixel 7'] } },
    // Real Mobile Safari in the Xcode iOS Simulator via safaridriver (macOS only; skips otherwise).
    { name: 'iphone-simulator', testMatch: /ios-simulator\.spec/ },
    // React demo: the phone page on an emulated phone, the PC viewer in a desktop context.
    { name: 'react-iphone', testMatch: /react-demo/, use: { ...devices['iPhone 15 Pro'] } },
    { name: 'react-android', testMatch: /react-demo/, use: { ...devices['Pixel 7'] } },
    // React demo with the phone page in real Mobile Safari (iOS Simulator) and the PC viewer in Chromium.
    { name: 'iphone-simulator-react', testMatch: /ios-simulator-react/, use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'npm start -w @mpu-movil/example-node-server',
      port: 8080,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev -w @mpu-movil/example-browser-demo',
      url: 'https://localhost:5173',
      ignoreHTTPSErrors: true,
      reuseExistingServer: !process.env.CI,
    },
    {
      // Reads SUPABASE_URL / SUPABASE_ANON_KEY from the environment for its /supabase proxy.
      command: 'npm run dev -w @mpu-movil/example-react-demo',
      url: 'https://localhost:5174',
      ignoreHTTPSErrors: true,
      reuseExistingServer: !process.env.CI,
    },
    // The Supabase pose server only runs when local Supabase is configured (npm run test:e2e:supabase).
    ...(supabase
      ? [
          {
            command: 'npm start -w @mpu-movil/example-supabase-server',
            url: 'http://127.0.0.1:8090',
            env: { ROOM: 'e2e' }, // must match E2E_ROOM in e2e/react-demo.spec.ts
            reuseExistingServer: false,
          },
        ]
      : []),
  ],
});
