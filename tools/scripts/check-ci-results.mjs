import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { playgroundBatches } from './select-pr-browser-targets.mjs';

function checkJobs() {
  const results = JSON.parse(process.env.CI_JOB_RESULTS || '{}');
  assert(
    results && typeof results === 'object' && !Array.isArray(results),
    'Expected CI job results',
  );
  const jobs = Object.entries(results);
  assert(jobs.length > 0, 'CI gate needs upstream jobs');
  const incomplete = jobs.filter(([, job]) => job?.result !== 'success');
  for (const [name, job] of jobs) {
    process.stdout.write(`${name}: ${job?.result ?? 'missing'}\n`);
  }
  assert(
    incomplete.length === 0,
    `Required CI jobs did not succeed: ${incomplete.map(([name]) => name).join(', ')}`,
  );
}

function* reportedSpecs(suites) {
  for (const suite of suites) {
    yield* suite.specs;
    yield* reportedSpecs(suite.suites ?? []);
  }
}

/** Playwright 文件名相对 testDir。不同运行器或项目的同名文件不能互相抵扣。 */
export function verifyBrowserReport(report, root, expected) {
  assert.equal(report.config.rootDir, resolve(root), 'Unexpected Playwright testDir');
  assert.deepEqual(report.errors, [], 'Playwright reported errors');
  assert(expected.size > 0, `No required suites for ${root}`);
  const missing = new Set(expected.keys());
  for (const spec of reportedSpecs(report.suites)) {
    for (const test of spec.tests) {
      const label = `${root}/${spec.file} [${test.projectName}] ${spec.title}`;
      assert.equal(test.expectedStatus, 'passed', label);
      assert.equal(test.status, 'expected', label);
      assert(
        test.results.length && test.results.every((result) => result.status === 'passed'),
        label,
      );
      if (expected.get(spec.file) === test.projectName) {
        missing.delete(spec.file);
      }
    }
  }
  assert(!missing.size, `Missing Playwright suites in ${root}: ${[...missing].join(', ')}`);
}

export function checkBrowserResults(targets, readReport) {
  for (const key of ['embed', 'ui', 'metric_canvas', 'platform', 'platform_embed']) {
    assert(['true', 'false'].includes(targets[key]), `Missing selector output: ${key}`);
  }
  function check(name, root, specs, project = '') {
    const expected = new Map(specs.map((file) => [file, project]));
    verifyBrowserReport(readReport(name), root, expected);
    process.stdout.write(`${name}: ${specs.join(', ')}\n`);
  }
  if (targets.embed === 'true') {
    const base = ['mount-lifecycle.spec.ts', 'distribution.spec.ts'];
    const extra = targets.embed_specs.split(' ').filter((file) => !base.includes(file));
    check('embed-base', 'packages/embed/tests/browser', base);
    check('embed-extra', 'packages/embed/tests/browser', extra);
  }
  if (targets.ui === 'true') {
    const root = 'packages/ui/tests/browser';
    check(
      'ui',
      root,
      globSync('**/*.spec.ts', { cwd: root, exclude: ['restore.spec.ts'] }),
      'chrome',
    );
  }
  if (targets.metric_canvas === 'true') {
    const root = 'packages/metric-canvas/tests/browser';
    check('canvas', root, globSync('**/*.spec.ts', { cwd: root }));
  }
  if (targets.platform === 'true') {
    const root = 'apps/platform/tests/workbench';
    check('platform', root, globSync('**/*.browser.ts', { cwd: root }));
    check('microfrontend', 'apps/platform/tests/microfrontend', [
      'production-lifecycle.browser.ts',
      'pangu-deployment.browser.ts',
    ]);
  }
  if (targets.platform_embed === 'true') {
    check('sdk', 'apps/platform/tests/embed', ['workbench-embed.browser.ts']);
  }
  const batches = playgroundBatches(targets.playground_specs.split(' ').filter(Boolean));
  for (const [i, batch] of batches.entries()) {
    const expected = new Map(
      batch.map((path) => [
        path.replace(/^tests\//, ''),
        path.endsWith('/report-pdf-performance.browser.ts') ? 'perf' : 'default',
      ]),
    );
    verifyBrowserReport(readReport(`playground-${i}`), 'apps/playground/tests', expected);
    process.stdout.write(`playground-${i}: ${batch.join(', ')}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--browser') {
    checkBrowserResults(JSON.parse(process.env.BROWSER_TARGETS), (name) =>
      JSON.parse(readFileSync(join(process.env.RUNNER_TEMP, `${name}.json`), 'utf8')),
    );
  } else {
    checkJobs();
  }
}
