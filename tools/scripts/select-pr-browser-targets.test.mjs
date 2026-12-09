import assert from 'node:assert/strict';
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
  assert.match(out, /^install_chrome=true$/m);
  assert.equal(resolveDiffRef('188f744e3daa3b6b7f706fa453001e20e35b7500'), '188f744e3daa3b6b7f706fa453001e20e35b7500');
  assert.equal(resolveDiffRef('main'), 'origin/main');
  assert.equal(resolveDiffRef('origin/main'), 'origin/main');
  assert.equal(resolveDiffRef(''), null);
  assert.equal(readDiffFiles(''), null);
  assert.equal(readDiffFiles('0000000000000000000000000000000000000000'), null);
  assert.throws(() => parseSelectorArgs(['--help']), /Unknown option: --help/);
});
