import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_EMBED_SMOKE_SPECS,
  formatGithubOutputs,
  parseSelectorArgs,
  readDiffFiles,
  resolveDiffRef,
  selectPrBrowserTargets,
} from './select-pr-browser-targets.mjs';

test('docs and script-only PRs skip browser targets and package tarball checks', () => {
  const targets = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: [
      'docs/agents/ci-delivery.md',
      'tools/scripts/check-docs-consistency.mjs',
      'pages/demo.json',
    ],
  });
  assert.deepEqual(targets, {
    packagesCheck: false,
    embed: false,
    embedSpecs: [],
    ui: false,
    metricCanvas: false,
    platform: false,
    platformEmbed: false,
    playgroundSpecs: [],
    installChrome: false,
  });
});

test('package changes propagate only to downstream browser surfaces', () => {
  const uiOnly = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['packages/ui/src/Select.svelte'],
  });
  assert.equal(uiOnly.packagesCheck, true);
  assert.equal(uiOnly.ui, true);
  assert.equal(uiOnly.platform, true);
  assert.equal(uiOnly.embed, false);
  assert.equal(uiOnly.metricCanvas, false);

  const embedSpec = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['packages/embed/tests/browser/url-cleanup.spec.ts'],
    fileExists: () => true,
  });
  assert.equal(embedSpec.embed, true);
  assert.equal(embedSpec.platform, false);
  assert.deepEqual(embedSpec.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts']);

  const appRuntime = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['packages/application-runtime/src/runtime-config.ts'],
  });
  assert.equal(appRuntime.platform, true);
  assert.equal(appRuntime.embed, false);
  assert.equal(appRuntime.ui, false);
});

test('playground browser spec edits run targeted specs, handle deletes/helpers, and combine with infra', () => {
  const targeted = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['apps/playground/tests/charts/chart-axis-unit.browser.ts'],
    fileExists: () => true,
  });
  assert.deepEqual(targeted.playgroundSpecs, ['tests/charts/chart-axis-unit.browser.ts']);
  assert.equal(targeted.installChrome, true);
  assert.equal(targeted.packagesCheck, false);

  const deletedSpec = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['apps/playground/tests/charts/removed.browser.ts'],
    fileExists: () => false,
  });
  assert.deepEqual(deletedSpec.playgroundSpecs, ['tests/core/mc-content.browser.ts']);

  const sharedHelper = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['apps/playground/tests/echart-helper.ts'],
  });
  assert.deepEqual(sharedHelper.playgroundSpecs, ['tests/core/mc-content.browser.ts']);

  const infraPlusPlayground = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['package.json', 'apps/playground/playwright.config.ts'],
  });
  assert.equal(infraPlusPlayground.embed, true);
  assert.deepEqual(infraPlusPlayground.playgroundSpecs, ['tests/core/mc-content.browser.ts']);

  const many = Array.from({ length: 8 }, (_, i) => `apps/playground/tests/t-${i}.browser.ts`);
  const sweep = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: many,
    fileExists: () => true,
  });
  assert.deepEqual(sweep.playgroundSpecs, ['tests/core/mc-content.browser.ts']);
});

test('infra changes and non-PR push events run the complete PR browser smoke set', () => {
  const infra = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['.github/workflows/ci.yml'],
  });
  assert.equal(infra.embed, true);
  assert.equal(infra.ui, true);
  assert.equal(infra.metricCanvas, true);
  assert.equal(infra.platform, true);
  assert.equal(infra.packagesCheck, true);

  const pushTargets = selectPrBrowserTargets({
    eventName: 'push',
    changedFiles: ['docs/README.md'],
  });
  assert.equal(pushTargets.platform, true);
  assert.equal(pushTargets.installChrome, true);
});

test('parseSelectorArgs and formatGithubOutputs produce valid GitHub Actions outputs', () => {
  const parsed = parseSelectorArgs(
    ['--event', 'pull_request', '--files=packages/ui/src/a.ts', '--github-output=/tmp/out'],
    {},
  );
  assert.deepEqual(parsed, {
    eventName: 'pull_request',
    baseRef: '',
    files: ['packages/ui/src/a.ts'],
    githubOutput: '/tmp/out',
  });
  const fromEnv = parseSelectorArgs([], {
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_BASE_REF: 'main',
    GITHUB_OUTPUT: '/tmp/gh-out',
  });
  assert.equal(fromEnv.baseRef, 'main');
  assert.equal(fromEnv.githubOutput, '/tmp/gh-out');
  const out = formatGithubOutputs(
    selectPrBrowserTargets({
      eventName: 'pull_request',
      changedFiles: ['packages/embed/src/index.ts'],
    }),
  );
  assert.match(out, /^packages_check=true$/m);
  assert.match(out, /^embed=true$/m);
  assert.match(out, /^platform_embed=false$/m);
  assert.match(out, /^install_chrome=true$/m);
  assert.equal(
    resolveDiffRef('188f744e3daa3b6b7f706fa453001e20e35b7500'),
    '188f744e3daa3b6b7f706fa453001e20e35b7500',
  );
  assert.equal(resolveDiffRef('main'), 'origin/main');
  assert.equal(resolveDiffRef('origin/main'), 'origin/main');
  assert.equal(resolveDiffRef(''), null);
  assert.equal(readDiffFiles(''), null);
  assert.equal(readDiffFiles('0000000000000000000000000000000000000000'), null);
  assert.throws(() => parseSelectorArgs(['--help']), /Unknown option: --help/);
});

test('URL and shared-filter changes retain smoke coverage and run the affected interactions', () => {
  for (const urlFile of [
    'packages/engine/runtime-ui/src/url-search.ts',
    'packages/engine/runtime-ui/src/initial-filter-input.ts',
    'packages/engine/runtime-ui/src/filters/initial-filter-input.ts',
    'packages/engine/runtime-ui/src/surface/initial-state/filter-input.ts',
    'packages/engine/runtime-ui/src/surface/url-param-sync.ts',
    'packages/engine/runtime-ui/src/surface/filter-search-policy.ts',
    'packages/embed/src/browser-navigation.ts',
    'packages/embed/src/initial-search.ts',
    'packages/embed/src/browser-navigation/initial-search.ts',
    'packages/embed/src/browser-navigation/adapter.ts',
  ]) {
    const targets = selectPrBrowserTargets({
      eventName: 'pull_request',
      changedFiles: [urlFile],
      fileExists: () => true,
    });
    assert.equal(targets.embed, true, urlFile);
    assert.deepEqual(
      targets.embedSpecs,
      [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts'],
      urlFile,
    );
    assert.deepEqual(
      targets.playgroundSpecs,
      ['tests/filters/url-input-cleanup.browser.ts', 'tests/filters/region-url.browser.ts'],
      urlFile,
    );
    assert.equal(targets.installChrome, true, urlFile);
  }

  for (const filterFile of [
    'packages/engine/runtime-ui/src/surface/session-runtime-binding.ts',
    'packages/engine/runtime-ui/src/header-shared-adapt.ts',
    'packages/engine/runtime-ui/src/header-shared-state.ts',
    'packages/engine/runtime-ui/src/filter-state.ts',
    'packages/engine/runtime/src/filter-state.ts',
    'packages/engine/runtime-ui/src/surface/ioc-navigation-controller.ts',
  ]) {
    const targets = selectPrBrowserTargets({
      eventName: 'pull_request',
      changedFiles: [filterFile],
      fileExists: () => true,
    });
    assert.equal(targets.packagesCheck, true, filterFile);
    assert.equal(targets.platform, true, filterFile);
    assert.deepEqual(
      targets.embedSpecs,
      [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts'],
      filterFile,
    );
    assert.deepEqual(
      targets.playgroundSpecs,
      [
        'tests/ioc-header/ioc-office-drill.browser.ts',
        'tests/ioc-header/contract-overview-map.browser.ts',
      ],
      filterFile,
    );
  }
});

test('initial filter preparation preserves URL, shared header and late period checks', () => {
  const root = 'packages/engine/runtime-ui/src/surface/initial-state/';
  const period = 'tests/filters/business-result-slow-period.browser.ts';
  const filters = [
    'tests/filters/url-input-cleanup.browser.ts',
    'tests/filters/region-url.browser.ts',
    'tests/ioc-header/ioc-office-drill.browser.ts',
    'tests/ioc-header/contract-overview-map.browser.ts',
    period,
  ];
  for (const name of ['prepare-filters.ts', 'period-defaults.ts']) {
    const changedFiles = [root + name];
    const targets = selectPrBrowserTargets({ changedFiles });
    const required = name === 'prepare-filters.ts' ? filters : [period];
    assert.deepEqual(targets.playgroundSpecs, required);
    if (name === 'prepare-filters.ts') {
      assert.deepEqual(targets.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts']);
    }
    for (const spec of required) {
      assert.throws(
        () => selectPrBrowserTargets({ changedFiles, fileExists: (file) => !file.endsWith(spec) }),
        (error) => error.message.includes(name) && error.message.includes(spec),
      );
    }
  }
});

test('report exports retain image, PDF and fidelity suites across directory moves', () => {
  for (const exportFile of [
    'packages/engine/runtime-ui/src/report-export/report-png-client.ts',
    'packages/engine/runtime-ui/src/report-export/report-pdf-capture.ts',
    'packages/engine/runtime-ui/src/surface/export-controller.ts',
    'packages/engine/runtime-ui/src/ExportView.svelte',
    'packages/engine/runtime-ui/src/export/ExportView.svelte',
    'packages/engine/runtime-ui/src/export-render-state.ts',
    'packages/engine/runtime-ui/src/export/export-render-state.ts',
  ]) {
    const targets = selectPrBrowserTargets({
      eventName: 'pull_request',
      changedFiles: [exportFile],
      fileExists: () => true,
    });
    assert.equal(targets.embed, true, exportFile);
    assert.deepEqual(
      targets.embedSpecs,
      [...DEFAULT_EMBED_SMOKE_SPECS, 'report-image.spec.ts', 'report-pdf.spec.ts'],
      exportFile,
    );
    assert.deepEqual(
      targets.playgroundSpecs,
      ['tests/report/report-pdf-fidelity.browser.ts'],
      exportFile,
    );
  }

  const exportReadmeOnly = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['packages/engine/runtime-ui/src/report-export/README.md'],
    fileExists: () => true,
  });
  assert.deepEqual(exportReadmeOnly.playgroundSpecs, []);
  assert.deepEqual(exportReadmeOnly.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS]);
});

test('platform SDK checks stay distinct from regular platform checks', () => {
  const platformRegular = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['apps/platform/src/routes/+page.svelte'],
  });
  assert.equal(platformRegular.platform, true);
  assert.equal(platformRegular.platformEmbed, false);
  assert.equal(platformRegular.embed, false);

  for (const sdkFile of [
    'apps/platform/src/embed/entry.ts',
    'apps/platform/src/embed/stylesheet.ts',
    'apps/platform/scripts/pack-workbench-embed.mjs',
    'apps/platform/playwright.embed.config.ts',
    'apps/platform/tests/embed/workbench-embed.browser.ts',
  ]) {
    const sdkTargets = selectPrBrowserTargets({
      eventName: 'pull_request',
      changedFiles: [sdkFile],
    });
    assert.equal(sdkTargets.platform, true, sdkFile);
    assert.equal(sdkTargets.platformEmbed, true, sdkFile);
    assert.equal(sdkTargets.embed, false, sdkFile);
    assert.equal(sdkTargets.installChrome, true, sdkFile);
    assert.match(formatGithubOutputs(sdkTargets), /^platform_embed=true$/m);
  }
});

test('initial tab resolution runs reload and manual switching checks across directory moves', () => {
  const scenario = 'tests/charts/metric-card-select-tab.browser.ts';
  const files = [
    'packages/engine/runtime-ui/src/initial-tabs.ts',
    'packages/engine/runtime-ui/src/surface/initial-tabs.ts',
    'packages/engine/runtime-ui/src/surface/initial-state/initial-tabs.ts',
    'packages/page/src/components/tab-state.ts',
  ];
  for (const changedFiles of [...files.map((file) => [file]), files.slice(0, 2), files]) {
    const targets = selectPrBrowserTargets({ changedFiles });
    assert.deepEqual(targets.playgroundSpecs, [scenario]);
    assert.deepEqual(targets.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts']);
    assert.equal(targets.installChrome, true);
    assert.throws(
      () =>
        selectPrBrowserTargets({
          changedFiles,
          fileExists: (path) => !path.endsWith(scenario),
        }),
      /metric-card-select-tab/,
    );
  }
});

test('unions, deduplicates, and preserves required behavior-chain specs across fallback, infra, migration, rename, and delete', () => {
  const manyPlusRequired = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: [
      'packages/engine/runtime-ui/src/url-search.ts',
      ...Array.from({ length: 8 }, (_, i) => `apps/playground/tests/t-${i}.browser.ts`),
    ],
    fileExists: () => true,
  });
  assert.deepEqual(manyPlusRequired.playgroundSpecs, [
    'tests/core/mc-content.browser.ts',
    'tests/filters/url-input-cleanup.browser.ts',
    'tests/filters/region-url.browser.ts',
  ]);

  const sharedHelperPlusFilter = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: [
      'apps/playground/tests/echart-helper.ts',
      'packages/engine/runtime-ui/src/surface/session-runtime-binding.ts',
    ],
    fileExists: () => true,
  });
  assert.deepEqual(sharedHelperPlusFilter.playgroundSpecs, [
    'tests/core/mc-content.browser.ts',
    'tests/ioc-header/ioc-office-drill.browser.ts',
    'tests/ioc-header/contract-overview-map.browser.ts',
  ]);

  const infraPlusExport = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: [
      'package.json',
      'packages/engine/runtime-ui/src/report-export/report-png-client.ts',
    ],
    fileExists: () => true,
  });
  assert.equal(infraPlusExport.platformEmbed, true);
  assert.deepEqual(infraPlusExport.embedSpecs, [
    ...DEFAULT_EMBED_SMOKE_SPECS,
    'report-image.spec.ts',
    'report-pdf.spec.ts',
  ]);
  assert.deepEqual(infraPlusExport.playgroundSpecs, [
    'tests/report/report-pdf-fidelity.browser.ts',
  ]);

  const deduped = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: [
      'packages/engine/runtime-ui/src/url-search.ts',
      'packages/embed/src/browser-navigation.ts',
      'apps/playground/tests/filters/region-url.browser.ts',
      'packages/embed/tests/browser/url-cleanup.spec.ts',
    ],
    fileExists: () => true,
  });
  assert.deepEqual(deduped.playgroundSpecs, [
    'tests/filters/region-url.browser.ts',
    'tests/filters/url-input-cleanup.browser.ts',
  ]);
  assert.deepEqual(deduped.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts']);

  const migratedOut = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: [
      'packages/engine/runtime-ui/src/url-search.ts',
      'packages/engine/runtime-ui/src/navigation/url-search.ts',
      'apps/playground/tests/old/legacy.browser.ts',
      'apps/playground/tests/new/migrated.browser.ts',
    ],
    fileExists: (relPath) =>
      relPath !== 'packages/engine/runtime-ui/src/url-search.ts' &&
      relPath !== 'apps/playground/tests/old/legacy.browser.ts',
  });
  assert.deepEqual(migratedOut.playgroundSpecs, [
    'tests/new/migrated.browser.ts',
    'tests/core/mc-content.browser.ts',
    'tests/filters/url-input-cleanup.browser.ts',
    'tests/filters/region-url.browser.ts',
  ]);
  assert.deepEqual(migratedOut.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts']);

  assert.throws(
    () =>
      selectPrBrowserTargets({
        eventName: 'pull_request',
        changedFiles: ['packages/engine/runtime-ui/src/url-search.ts'],
        fileExists: () => false,
      }),
    (error) => {
      assert.match(error.message, /url-search\.ts/);
      assert.match(error.message, /url-cleanup\.spec\.ts/);
      assert.match(error.message, /region-url\.browser\.ts/);
      assert.match(error.message, /url-input-cleanup\.browser\.ts/);
      return true;
    },
  );
});

test('readDiffFiles reports both old and new paths on directory migration / rename', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-selector-rename-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    mkdirSync(join(dir, 'packages/engine/runtime-ui/src'), { recursive: true });
    writeFileSync(
      join(dir, 'packages/engine/runtime-ui/src/url-search.ts'),
      'export const a = 1;\n',
    );
    git(['add', '.']);
    git(['commit', '-m', 'init']);
    const baseSha = git(['rev-parse', 'HEAD']).trim();
    mkdirSync(join(dir, 'packages/engine/runtime-ui/src/navigation'), { recursive: true });
    git([
      'mv',
      'packages/engine/runtime-ui/src/url-search.ts',
      'packages/engine/runtime-ui/src/navigation/url-search.ts',
    ]);
    git(['commit', '-m', 'move url-search']);

    const diffFiles = readDiffFiles(baseSha, dir);
    assert.ok(diffFiles?.includes('packages/engine/runtime-ui/src/url-search.ts'));
    assert.ok(diffFiles?.includes('packages/engine/runtime-ui/src/navigation/url-search.ts'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('URL codec alone selects URL regressions, including when moved', () => {
  const file = 'packages/engine/runtime/src/filter-state/url.ts';
  for (const changedFiles of [[file], [file, 'packages/engine/runtime/src/new-url.ts']]) {
    const targets = selectPrBrowserTargets({ changedFiles });
    assert.deepEqual(targets.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts']);
    assert.deepEqual(targets.playgroundSpecs, [
      'tests/filters/url-input-cleanup.browser.ts',
      'tests/filters/region-url.browser.ts',
    ]);
  }
});

test('both export controllers require actual distribution and fidelity specs', () => {
  for (const location of ['', 'surface/']) {
    const targets = selectPrBrowserTargets({
      changedFiles: [`packages/engine/runtime-ui/src/${location}export-controller.ts`],
    });
    assert.deepEqual(targets.embedSpecs, [
      ...DEFAULT_EMBED_SMOKE_SPECS,
      'report-image.spec.ts',
      'report-pdf.spec.ts',
    ]);
    assert.deepEqual(targets.playgroundSpecs, ['tests/report/report-pdf-fidelity.browser.ts']);
  }
});

test('cross-page or SDK regressions missing from the checkout fail even with infrastructure changes', () => {
  for (const [change, spec] of [
    ['packages/engine/runtime-ui/src/header-shared-state.ts', 'contract-overview-map.browser.ts'],
    ['packages/engine/runtime-ui/src/header-shared-state.ts', 'url-cleanup.spec.ts'],
    [
      'packages/engine/runtime-ui/src/surface/session-runtime-binding.ts',
      'ioc-office-drill.browser.ts',
    ],
    ['apps/platform/src/embed/entry.ts', 'workbench-embed.browser.ts'],
    ['packages/embed/src/browser-navigation.ts', 'url-cleanup.spec.ts'],
    ['packages/embed/src/initial-search.ts', 'url-cleanup.spec.ts'],
    ['packages/embed/src/browser-navigation/initial-search.ts', 'url-cleanup.spec.ts'],
    ['packages/embed/src/browser-navigation/adapter.ts', 'url-cleanup.spec.ts'],
  ]) {
    assert.throws(
      () =>
        selectPrBrowserTargets({
          changedFiles: ['package.json', change],
          fileExists: (file) => !file.endsWith(spec),
        }),
      (error) => error.message.includes(change) && error.message.includes(spec),
    );
  }
});

test('seven selected scenarios run as six plus one without losing mandatory suites', async () => {
  const { playgroundBatches } = await import('./select-pr-browser-targets.mjs');
  const targets = selectPrBrowserTargets({
    changedFiles: [
      'apps/playground/tests/charts/chart-axis-unit.browser.ts',
      'apps/playground/tests/core/mc-content.browser.ts',
      'packages/engine/runtime-ui/src/url-search.ts',
      'packages/engine/runtime-ui/src/header-shared-state.ts',
      'packages/engine/runtime-ui/src/surface/export-controller.ts',
    ],
    fileExists: () => true,
  });
  const batches = playgroundBatches(targets.playgroundSpecs);
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [6, 1],
  );
  assert.deepEqual(batches.flat(), targets.playgroundSpecs);
});

test('Playwright reports must contain passing results in the selected runner, project and relative file', async () => {
  const { verifyBrowserReport } = await import('./check-ci-results.mjs');
  const root = 'apps/playground/tests';
  const file = 'filters/region-url.browser.ts';
  const testResult = {
    projectName: 'default',
    status: 'expected',
    expectedStatus: 'passed',
    results: [{ status: 'passed' }],
  };
  const report = (result = testResult, path = file) => ({
    config: { rootDir: join(process.cwd(), root) },
    errors: [],
    suites: [{ specs: [], suites: [{ specs: [{ file: path, tests: [result] }] }] }],
  });
  const check = (value) => verifyBrowserReport(value, root, new Map([[file, 'default']]));
  assert.doesNotThrow(() => check(report()));
  assert.throws(() => check(report(testResult, 'filters/other.browser.ts')), /region-url/);
  assert.throws(() => check({ ...report(), suites: [] }));
  assert.throws(() => check({ ...report(), config: { rootDir: 'packages/embed/tests/browser' } }));
  assert.throws(() => check(report({ ...testResult, projectName: 'perf' })));
  assert.throws(() => check(report({ ...testResult, results: [] })));
  assert.throws(() => check({ ...report(), errors: [{ message: 'interrupted' }] }));
  for (const status of ['skipped', 'failed', 'interrupted', 'timedOut']) {
    assert.throws(() => check(report({ ...testResult, results: [{ status }] })));
  }
});

test('deleting a mandatory suite alone cannot silently select smoke instead', () => {
  for (const file of [
    'apps/playground/tests/filters/region-url.browser.ts',
    'packages/embed/tests/browser/url-cleanup.spec.ts',
  ]) {
    assert.throws(
      () => selectPrBrowserTargets({ changedFiles: [file], fileExists: (path) => path !== file }),
      /Missing required suite/,
    );
  }
});

test('a successful runner with a partial report or a missing batch cannot satisfy the selection', async () => {
  const { checkBrowserResults } = await import('./check-ci-results.mjs');
  const targets = selectPrBrowserTargets({
    changedFiles: ['apps/playground/tests/filters/region-url.browser.ts'],
  });
  const output = Object.fromEntries(
    formatGithubOutputs(targets)
      .split('\n')
      .map((line) => line.split('=')),
  );
  const report = {
    config: { rootDir: join(process.cwd(), 'apps/playground/tests') },
    errors: [],
    suites: [
      {
        specs: [
          {
            file: 'filters/url-input-cleanup.browser.ts',
            tests: [
              {
                projectName: 'default',
                status: 'expected',
                expectedStatus: 'passed',
                results: [{ status: 'passed' }],
              },
            ],
          },
        ],
      },
    ],
  };
  assert.throws(() => checkBrowserResults(output, () => report), /region-url/);
  assert.throws(
    () =>
      checkBrowserResults(output, (name) => {
        throw new Error(name);
      }),
    /playground-0/,
  );
  report.suites[0].specs[0].file = 'filters/region-url.browser.ts';
  assert.doesNotThrow(() => checkBrowserResults(output, () => report));
});

test('runtime UI moves retain filter and export suites whether only the new file or both paths change', () => {
  const root = 'packages/engine/runtime-ui/src/';
  for (const [oldFile, newFile] of [
    ['filter-state.ts', 'filters/filter-changes.ts'],
    ['export-controller.ts', 'export/task-lifecycle.ts'],
    ['surface/export-controller.ts', 'surface/page-export.ts'],
  ]) {
    const previous = selectPrBrowserTargets({ changedFiles: [root + oldFile] });
    for (const changedFiles of [[root + newFile], [root + oldFile, root + newFile]]) {
      assert.deepEqual(selectPrBrowserTargets({ changedFiles }), previous);
    }
  }
});

test('Embed example modules and host HTML keep their actual consumer tests', () => {
  for (const example of ['navigation', 'report', 'query', 'ai-summary']) {
    const spec = example === 'navigation' ? 'host-export-permission.spec.ts' : 'embed.spec.ts';
    const files = ['html', 'mjs'].map((ext) => `packages/embed/examples/${example}.${ext}`);
    for (const changedFiles of [[files[0]], [files[1]], files]) {
      const selection = selectPrBrowserTargets({ changedFiles });
      assert.equal(selection.embed, true);
      assert.deepEqual(selection.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, spec]);
      assert.throws(
        () =>
          selectPrBrowserTargets({
            changedFiles,
            fileExists: (path) => path !== `packages/embed/tests/browser/${spec}`,
          }),
        (error) => error.message.includes(spec),
      );
    }
  }
});

test('unavailable PR diff preserves every required chain, distinct from an empty diff', () => {
  const targets = selectPrBrowserTargets({ changedFiles: null });
  assert.equal(targets.platformEmbed, true);
  assert.deepEqual(
    new Set(targets.playgroundSpecs),
    new Set([
      'tests/filters/url-input-cleanup.browser.ts',
      'tests/filters/region-url.browser.ts',
      'tests/ioc-header/ioc-office-drill.browser.ts',
      'tests/ioc-header/contract-overview-map.browser.ts',
      'tests/report/report-pdf-fidelity.browser.ts',
      'tests/charts/metric-card-select-tab.browser.ts',
      'tests/filters/business-result-slow-period.browser.ts',
    ]),
  );
  assert.deepEqual(targets.embedSpecs, [
    ...DEFAULT_EMBED_SMOKE_SPECS,
    'url-cleanup.spec.ts',
    'report-image.spec.ts',
    'report-pdf.spec.ts',
    'embed.spec.ts',
    'host-export-permission.spec.ts',
  ]);
  assert.throws(
    () =>
      selectPrBrowserTargets({
        changedFiles: null,
        fileExists: (path) => !path.endsWith('region-url.browser.ts'),
      }),
    /region-url/,
  );
  assert.equal(selectPrBrowserTargets({ changedFiles: [] }).installChrome, false);
});
