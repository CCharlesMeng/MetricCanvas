import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/microfrontend',
  testMatch: '**/*.browser.ts',
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  retries: 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    channel: 'chrome',
    contextOptions: {
      reducedMotion: 'reduce',
    },
    headless: true,
    timezoneId: 'Asia/Shanghai',
  },
});
