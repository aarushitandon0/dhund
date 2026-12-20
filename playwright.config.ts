import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests run against the production build (`npm run preview`, port 4173)
 * with the real cloud API. The phone project uses Chrome on a phone-sized screen.
 * Run: npx playwright test
 */
export default defineConfig({
  testDir: './tests',
  timeout: 180_000,
  expect: { timeout: 25_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    channel: 'chrome',
    headless: true,
  },
  projects: [
    {
      name: 'phone-chrome',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
