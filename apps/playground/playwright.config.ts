import { defineConfig } from '@playwright/test';

const dqeSimPort = process.env.DQE_SIM_PORT ?? '18229';
const sharedEnv = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  ),
  DQE_SIM_HOST: '127.0.0.1',
  DQE_SIM_PORT: dqeSimPort,
  VITE_METRICCANVAS_DEBUG_WARNINGS: 'true',
};

export default defineConfig({
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  testDir: './tests',
  testMatch: '**/*.browser.ts',
  timeout: 30000,
  projects: [
    { name: 'default', testIgnore: '**/report-pdf-performance.browser.ts' },
    { name: 'perf', testMatch: '**/report-pdf-performance.browser.ts', fullyParallel: false, dependencies: ['default'] },
  ],
  use: {
    baseURL: 'http://127.0.0.1:5183',
    channel: 'chrome',
    headless: true,
    contextOptions: { reducedMotion: 'reduce' },
    timezoneId: 'Asia/Shanghai',
  },
  webServer: [
    {
      command: 'pnpm --filter @metriccanvas/dqe-sim dev',
      env: sharedEnv,
      url: `http://127.0.0.1:${dqeSimPort}/__health`,
      reuseExistingServer: false,
    },
    {
      command: 'pnpm build && pnpm preview --host 127.0.0.1 --port 5183 --strictPort',
      env: sharedEnv,
      url: 'http://127.0.0.1:5183/',
      reuseExistingServer: false,
    },
  ],
});
