import { defineConfig, devices } from '@playwright/test';

// The opt-in smoke test against a real cluster: `npm run test:e2e:live` (it loads .env). Never run in CI.
// Own port and build folder, so it can sit beside `npm run dev` (port 3000, `.next`) and the fake-backed suite (3100).
const APP_PORT = 3101;

export default defineConfig({
  testDir: './e2e/live',
  testMatch: '**/*.live.ts',
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 120_000 }, // real OCR and embedding calls
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${APP_PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run build && npm run start -- -p ${APP_PORT} -H 127.0.0.1`,
    url: `http://127.0.0.1:${APP_PORT}/`,
    timeout: 240_000,
    reuseExistingServer: false,
    env: { NEXT_DIST_DIR: '.next-live' },
  },
});
