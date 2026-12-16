import { defineConfig } from '@playwright/test';
export default defineConfig({
  forbidOnly: !!process.env.CI,
  testIgnore: process.env.SDD_RESTORE_COLLECTOR ? [] : ['**/restore.spec.ts'],
  workers: 1,
  testDir: './tests/browser',
  use: { baseURL: 'http://127.0.0.1:4182', headless: true, viewport: { width: 1440, height: 900 } },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    {
      name: 'edge',
      use: process.env.METRICCANVAS_EDGE_EXECUTABLE
        ? {
            channel: 'msedge',
            headless: true,
            launchOptions: { executablePath: process.env.METRICCANVAS_EDGE_EXECUTABLE, args: [] },
          }
        : { channel: 'msedge', headless: true },
    },
  ],
  webServer: {
    command: 'pnpm exec vite',
    url: 'http://127.0.0.1:4182/tests/browser/index.html',
    reuseExistingServer: true,
  },
});
