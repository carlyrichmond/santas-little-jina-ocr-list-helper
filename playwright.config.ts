import { defineConfig, devices } from '@playwright/test';

// Own ports and build folder, so the tests never collide with `npm run dev` (port 3000, `.next`).
const APP_PORT = 3100;
const FAKE_ES_PORT = 9299;
process.env.FAKE_ES_PORT = String(FAKE_ES_PORT);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  // The fake Elasticsearch holds one shared store, so tests run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', testIgnore: '**/camera.e2e.ts', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium-camera',
      testMatch: '**/camera.e2e.ts',
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['camera'],
        launchOptions: {
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
    { name: 'webkit', testMatch: '**/upload.e2e.ts', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: [
    {
      command: 'tsx e2e/fake-es.ts',
      url: `http://127.0.0.1:${FAKE_ES_PORT}/`,
      // Never reuse a server: a leftover one would run an old build (or an old fake) and the tests would pass or fail
      // for the wrong reason. If a port is taken, stop what is using it.
      reuseExistingServer: false,
    },
    {
      // Production build, so the browser runs what ships. Fonts are bundled, so this needs no network.
      command: `npm run build && npm run start -- -p ${APP_PORT} -H 127.0.0.1`,
      url: `http://127.0.0.1:${APP_PORT}/`,
      timeout: 240_000,
      // Never reuse a server: a leftover one would run an old build (or an old fake) and the tests would pass or fail
      // for the wrong reason. If a port is taken, stop what is using it.
      reuseExistingServer: false,
      env: {
        NEXT_DIST_DIR: '.next-e2e',
        ES_URL: `http://127.0.0.1:${FAKE_ES_PORT}`,
        ES_API_KEY: 'e2e-fake-key',
      },
    },
  ],
});
