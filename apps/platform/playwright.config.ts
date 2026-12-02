import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/workbench',
  testMatch: '**/*.browser.ts',
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  retries: 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:5179',
    channel: 'chrome',
    contextOptions: {
      reducedMotion: 'reduce',
    },
    headless: true,
    timezoneId: 'Asia/Shanghai',
  },
  webServer: {
    command: 'pnpm exec vite --mode local-preview --host 127.0.0.1 --port 5179 --strictPort',
    url: 'http://127.0.0.1:5179',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
