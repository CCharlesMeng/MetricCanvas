import { defineConfig, type PlaywrightTestProject } from '@playwright/test';

const portText = process.env.MC_CANVAS_EXAMPLE_PORT ?? '4176';
const canvasPort = Number(portText);
if (!/^\d+$/.test(portText) || canvasPort < 1 || canvasPort > 65_535) {
  throw new Error('MC_CANVAS_EXAMPLE_PORT must be a decimal port from 1 to 65535');
}
const canvasOrigin = `http://127.0.0.1:${canvasPort}`;

const browsers = (process.env.METRICCANVAS_TEST_BROWSERS ?? 'chrome,msedge').split(',');
for (const browser of browsers) {
  if (!['chrome', 'msedge'].includes(browser)) {
    throw new Error(`Unsupported browser ${browser}`);
  }
}

export default defineConfig({
  timeout: 30_000,
  workers: 1,
  retries: 0,
  globalSetup: './browser-versions.mjs',
  reporter: [['line'], ['json', { outputFile: 'browser-results.json' }]],
  projects: browsers.flatMap((browser): PlaywrightTestProject[] => {
    const launch =
      browser === 'msedge' && process.env.METRICCANVAS_EDGE_EXECUTABLE
        ? { launchOptions: { executablePath: process.env.METRICCANVAS_EDGE_EXECUTABLE } }
        : { channel: browser };
    return [
      {
        name: `embed-${browser}`,
        testDir: './packages/embed/tests/browser',
        use: { ...launch, baseURL: 'http://127.0.0.1:4175', headless: true },
      },
      {
        name: `canvas-${browser}`,
        testDir: './packages/metric-canvas/tests/browser',
        use: {
          ...launch,
          baseURL: canvasOrigin,
          headless: true,
          viewport: { width: 1280, height: 900 },
        },
      },
    ];
  }),
  webServer: [
    {
      command: 'node packages/embed/tests/serve.mjs',
      url: 'http://127.0.0.1:4175/examples/inline.html',
      reuseExistingServer: false,
    },
    {
      command: `node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port ${canvasPort} --strictPort`,
      url: `${canvasOrigin}/tests/browser/harness/index.html`,
      reuseExistingServer: false,
    },
  ],
});
