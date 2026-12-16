import { defineConfig } from '@playwright/test';

const port = process.env.MC_PLAYGROUND_PORT ?? '5296';
const origin = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/filters',
  testMatch: 'key-office-intersection.browser.ts',
  timeout: 30000,
  use: { baseURL: origin, channel: 'chrome', headless: true, timezoneId: 'Asia/Shanghai' },
  webServer: {
    command: `pnpm dev --host 127.0.0.1 --port ${port} --strictPort`,
    url: `${origin}/pages/filters-key-office`,
    reuseExistingServer: false,
  },
});
