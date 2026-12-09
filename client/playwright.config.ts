import { defineConfig, devices } from '@playwright/test';
import { randomBytes } from 'node:crypto';

const api = 'http://127.0.0.1:5500';
const web = 'http://127.0.0.1:5517';

// Demo accounts share one password, random per run unless set (server/app/seed.py refuses to seed without it).
if (!process.env.DEMO_ACCOUNT_PASSWORD) {
  process.env.DEMO_ACCOUNT_PASSWORD = randomBytes(32).toString('hex');
}

/**
 * Browser checks. One project per supported browser and screen size; the project names match the targets listed on the
 * Main Admin "Browser Compatibility" page (server/app/routes/browser_checks_routes.py TARGETS).
 *   npm run test:e2e        Chrome only (quick)
 *   npm run test:browsers   every browser and screen size, results in test-results/browser-checks.json
 * "chrome" and "edge" drive the installed Google Chrome and Microsoft Edge; set PLAYWRIGHT_CHANNEL=chromium to use
 * Playwright's bundled Chromium for "chrome" where Chrome is not installed. "safari" uses WebKit, Safari's engine.
 */
export default defineConfig({
  testDir: './e2e',
  workers: Number(process.env.E2E_WORKERS || 2),
  retries: process.env.CI ? 2 : 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  globalSetup: './e2e/global-setup.ts',
  reporter: [['list'], ['./e2e/browser-checks-reporter.ts']],
  use: {
    baseURL: web,
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' } },
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'safari', use: { ...devices['Desktop Safari'] } },
    { name: 'android-phone', use: { ...devices['Pixel 7'] } },
    { name: 'iphone', use: { ...devices['iPhone 14'] } },
    { name: 'ipad', use: { ...devices['iPad Pro 11'] } },
  ],
  webServer: [
    {
      command: 'python -m uvicorn app.main:app --app-dir ../server --host 127.0.0.1 --port 5500 --no-access-log',
      url: api + '/api/ready',
      // The API logs every request; set E2E_SERVER_LOGS=1 to see them.
      stdout: process.env.E2E_SERVER_LOGS ? 'pipe' : 'ignore',
      stderr: process.env.E2E_SERVER_LOGS ? 'pipe' : 'ignore',
      env: {
        APP_ENV: 'development',
        DATABASE_URL: '',
        REDIS_URL: '',
        CELERY_BROKER_URL: '',
        CELERY_RESULT_BACKEND: '',
        SEED_DEMO_DATA: 'true',
        PUBLIC_DEMO_ACCESS: 'true',
        DEMO_MODE: 'false',
        DEMO_ACCOUNT_PASSWORD: process.env.DEMO_ACCOUNT_PASSWORD,
      },
    },
    {
      command: 'node node_modules/next/dist/bin/next dev -p 5517 --hostname 127.0.0.1',
      url: web,
      env: { API_ORIGIN: api, NEXT_DIST_DIR: '.next-e2e' },
      timeout: 120_000,
    },
  ],
});
