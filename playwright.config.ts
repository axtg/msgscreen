import { defineConfig, devices } from '@playwright/test';
import { E2E } from './test/e2e/env.js';

// `npm run test:e2e`: builds the web page, starts test/e2e/server.ts and runs Chromium headless.
export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1, // one shared sender: tests must not overlap
  retries: 0,
  timeout: 30_000,
  reporter: [['list']],
  outputDir: 'test-results/e2e',
  use: {
    baseURL: E2E.base,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: 'tsx test/e2e/server.ts',
    url: `${E2E.base}/healthz`,
    reuseExistingServer: false,
    stdout: 'pipe',
    timeout: 60_000,
    env: { TZ: 'Europe/Amsterdam' },
  },
});
