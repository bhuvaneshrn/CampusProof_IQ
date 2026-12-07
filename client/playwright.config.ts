import { defineConfig, devices } from '@playwright/test';

const api = 'http://127.0.0.1:5500';
const web = 'http://127.0.0.1:5517';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  use: {
    baseURL: web,
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  },
  webServer: [
    {
      command: 'python -m uvicorn app.main:app --app-dir ../server --host 127.0.0.1 --port 5500 --no-access-log',
      url: api + '/api/ready',
      env: {
        APP_ENV: 'development',
        DATABASE_URL: '',
        REDIS_URL: '',
        CELERY_BROKER_URL: '',
        CELERY_RESULT_BACKEND: '',
        SEED_DEMO_DATA: 'true',
        DEMO_MODE: 'false',
      },
    },
    {
      command: 'node node_modules/next/dist/bin/next dev -p 5517 --hostname 127.0.0.1',
      url: web,
      env: { API_ORIGIN: api, NEXT_DIST_DIR: ".next-e2e" },
      timeout: 90_000,
    },
  ],
});
