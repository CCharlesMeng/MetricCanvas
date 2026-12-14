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
    changedFiles: ['docs/agents/ci-delivery.md', 'tools/scripts/check-docs-consistency.mjs', 'pages/demo.json'],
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
  const sweep = selectPrBrowserTargets({ eventName: 'pull_request', changedFiles: many, fileExists: () => true });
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

  const pushTargets = selectPrBrowserTargets({ eventName: 'push', changedFiles: ['docs/README.md'] });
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
    selectPrBrowserTargets({ eventName: 'pull_request', changedFiles: ['packages/embed/src/index.ts'] }),
  );
  assert.match(out, /^packages_check=true$/m);
  assert.match(out, /^embed=true$/m);
  assert.match(out, /^platform_embed=false$/m);
  assert.match(out, /^install_chrome=true$/m);
  assert.equal(resolveDiffRef('188f744e3daa3b6b7f706fa453001e20e35b7500'), '188f744e3daa3b6b7f706fa453001e20e35b7500');
  assert.equal(resolveDiffRef('main'), 'origin/main');
  assert.equal(resolveDiffRef('origin/main'), 'origin/main');
  assert.equal(resolveDiffRef(''), null);
  assert.equal(readDiffFiles(''), null);
  assert.equal(readDiffFiles('0000000000000000000000000000000000000000'), null);
  assert.throws(() => parseSelectorArgs(['--help']), /Unknown option: --help/);
});

test('behavior chains select URL, shared-filter, report-export, and platform SDK targets without dropping base targets', () => {
  for (const urlFile of [
    'packages/engine/runtime-ui/src/url-search.ts',
    'packages/engine/runtime-ui/src/surface/url-param-sync.ts',
    'packages/engine/runtime-ui/src/surface/filter-search-policy.ts',
    'packages/embed/src/browser-navigation.ts',
  ]) {
    const targets = selectPrBrowserTargets({
      eventName: 'pull_request',
      changedFiles: [urlFile],
      fileExists: () => true,
    });
    assert.equal(targets.embed, true, urlFile);
    assert.deepEqual(targets.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS, 'url-cleanup.spec.ts'], urlFile);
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
      targets.playgroundSpecs,
      ['tests/ioc-header/ioc-office-drill.browser.ts', 'tests/ioc-header/contract-overview-map.browser.ts'],
      filterFile,
    );
  }

  for (const exportFile of [
    'packages/engine/runtime-ui/src/report-export/report-png-client.ts',
    'packages/engine/runtime-ui/src/report-export/report-pdf-capture.ts',
    'packages/engine/runtime-ui/src/surface/export-controller.ts',
    'packages/engine/runtime-ui/src/ExportView.svelte',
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
    assert.deepEqual(targets.playgroundSpecs, ['tests/report/report-pdf-fidelity.browser.ts'], exportFile);
  }

  const exportReadmeOnly = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['packages/engine/runtime-ui/src/report-export/README.md'],
    fileExists: () => true,
  });
  assert.deepEqual(exportReadmeOnly.playgroundSpecs, []);
  assert.deepEqual(exportReadmeOnly.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS]);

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
    changedFiles: ['package.json', 'packages/engine/runtime-ui/src/report-export/report-png-client.ts'],
    fileExists: () => true,
  });
  assert.equal(infraPlusExport.platformEmbed, true);
  assert.deepEqual(infraPlusExport.embedSpecs, [
    ...DEFAULT_EMBED_SMOKE_SPECS,
    'report-image.spec.ts',
    'report-pdf.spec.ts',
  ]);
  assert.deepEqual(infraPlusExport.playgroundSpecs, ['tests/report/report-pdf-fidelity.browser.ts']);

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

  const missingRequiredSpec = selectPrBrowserTargets({
    eventName: 'pull_request',
    changedFiles: ['packages/engine/runtime-ui/src/url-search.ts'],
    fileExists: () => false,
  });
  assert.deepEqual(missingRequiredSpec.playgroundSpecs, ['tests/core/mc-content.browser.ts']);
  assert.deepEqual(missingRequiredSpec.embedSpecs, [...DEFAULT_EMBED_SMOKE_SPECS]);
});

test('readDiffFiles reports both old and new paths on directory migration / rename', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-selector-rename-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    mkdirSync(join(dir, 'packages/engine/runtime-ui/src'), { recursive: true });
    writeFileSync(join(dir, 'packages/engine/runtime-ui/src/url-search.ts'), 'export const a = 1;\n');
    git(['add', '.']);
    git(['commit', '-m', 'init']);
    const baseSha = git(['rev-parse', 'HEAD']).trim();
    mkdirSync(join(dir, 'packages/engine/runtime-ui/src/navigation'), { recursive: true });
    git(['mv', 'packages/engine/runtime-ui/src/url-search.ts', 'packages/engine/runtime-ui/src/navigation/url-search.ts']);
    git(['commit', '-m', 'move url-search']);

    const diffFiles = readDiffFiles(baseSha, dir);
    assert.ok(diffFiles?.includes('packages/engine/runtime-ui/src/url-search.ts'));
    assert.ok(diffFiles?.includes('packages/engine/runtime-ui/src/navigation/url-search.ts'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
