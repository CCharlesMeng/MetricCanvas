import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  aggregatePackageCoverage,
  evaluateCoverageRatchet,
  planBaselineWrite,
} from './check-coverage-ratchet.mjs';

describe('coverage ratchet', () => {
  it('aggregates uncovered branches per package bucket and blocks regressions', () => {
    const cwd = '/repo';
    const summary = {
      total: { branches: { total: 10, covered: 8 } },
      '/repo/packages/application-runtime/src/runtime-config.ts': {
        branches: { total: 20, covered: 18 },
        statements: { total: 40, covered: 38 },
      },
      '/repo/packages/page/src/validate.ts': {
        branches: { total: 100, covered: 85 },
        statements: { total: 200, covered: 180 },
      },
    };
    const actual = aggregatePackageCoverage(summary, cwd);
    assert.equal(actual['packages/application-runtime'].uncoveredBranches, 2);
    assert.equal(actual['packages/page'].uncoveredBranches, 15);

    const ok = evaluateCoverageRatchet(actual, {
      packages: {
        'packages/application-runtime': { maxUncoveredBranches: 3 },
        'packages/page': { maxUncoveredBranches: 15 },
      },
    });
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.tightenings, [
      { pkg: 'packages/application-runtime', previous: 3, actual: 2 },
    ]);

    const fail = evaluateCoverageRatchet(actual, {
      packages: {
        'packages/application-runtime': { maxUncoveredBranches: 1 },
        'packages/page': { maxUncoveredBranches: 15 },
      },
    });
    assert.equal(fail.ok, false);
    assert.equal(fail.violations[0].pkg, 'packages/application-runtime');
    assert.equal(fail.violations[0].rule, 'uncovered-branches-increased');
  });
});

describe('coverage ratchet fail-closed', () => {
  const ledger = { packages: { 'packages/page': { maxUncoveredBranches: 5 } } };
  const pageActual = {
    'packages/page': { totalBranches: 10, coveredBranches: 8, uncoveredBranches: 2, branchPct: 80 },
  };
  const rules = (result) => result.violations.map((v) => `${v.rule}:${v.pkg}`);

  it('rejects an empty package set', () => {
    const result = evaluateCoverageRatchet({}, ledger);
    assert.equal(result.ok, false);
    assert.ok(rules(result).some((r) => r.startsWith('empty-report')));
  });

  it('rejects an empty or unmatched summary at aggregation', () => {
    assert.deepEqual(aggregatePackageCoverage({}, '/repo'), {});
    const unmatched = {
      total: { branches: { total: 1, covered: 1 } },
      '/repo/other/x.ts': { branches: { total: 1, covered: 1 } },
    };
    assert.equal(
      evaluateCoverageRatchet(aggregatePackageCoverage(unmatched, '/repo'), ledger).ok,
      false,
    );
  });

  it('rejects a ledger package missing from the report', () => {
    const two = { packages: { ...ledger.packages, 'packages/ui': { maxUncoveredBranches: 1 } } };
    const result = evaluateCoverageRatchet(pageActual, two);
    assert.equal(result.ok, false);
    assert.deepEqual(rules(result), ['missing-package:packages/ui']);
  });

  it('rejects zero denominators unless explained', () => {
    const zero = {
      'packages/page': {
        totalBranches: 0,
        coveredBranches: 0,
        uncoveredBranches: 0,
        branchPct: 100,
      },
    };
    assert.deepEqual(rules(evaluateCoverageRatchet(zero, ledger)), [
      'zero-denominator:packages/page',
    ]);
    const explained = {
      packages: {
        'packages/page': { maxUncoveredBranches: 0, zeroBranchReason: '纯转出包，无逻辑分支' },
      },
    };
    assert.equal(evaluateCoverageRatchet(zero, explained).ok, true);
    const blank = {
      packages: { 'packages/page': { maxUncoveredBranches: 0, zeroBranchReason: '  ' } },
    };
    assert.equal(evaluateCoverageRatchet(zero, blank).ok, false);
  });

  it('rejects unregistered packages and increased uncovered branches', () => {
    assert.deepEqual(rules(evaluateCoverageRatchet(pageActual, { packages: {} })).sort(), [
      'empty-ledger:(ledger)',
      'unregistered-package:packages/page',
    ]);
    const worse = {
      'packages/page': { ...pageActual['packages/page'], uncoveredBranches: 6, totalBranches: 14 },
    };
    assert.deepEqual(rules(evaluateCoverageRatchet(worse, ledger)), [
      'uncovered-branches-increased:packages/page',
    ]);
  });

  it('rejects malformed metrics instead of treating them as zero', () => {
    const bad = {
      'packages/page': {
        totalBranches: Number.NaN,
        coveredBranches: 0,
        uncoveredBranches: Number.NaN,
        branchPct: 100,
      },
    };
    assert.deepEqual(rules(evaluateCoverageRatchet(bad, ledger)), [
      'invalid-metrics:packages/page',
    ]);
  });

  it('refuses to write a baseline that loosens or drops the existing ledger', () => {
    const worse = {
      'packages/page': { ...pageActual['packages/page'], uncoveredBranches: 6, totalBranches: 14 },
    };
    assert.equal(planBaselineWrite(worse, ledger).ok, false);
    assert.equal(planBaselineWrite({}, ledger).ok, false);
    const ok = planBaselineWrite(pageActual, ledger);
    assert.equal(ok.ok, true);
    assert.equal(ok.packages['packages/page'].maxUncoveredBranches, 2);
  });
});

function coverageFixture(t) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const scratch = join(root, '.scratch');
  mkdirSync(scratch, { recursive: true });
  const cwd = mkdtempSync(join(scratch, 'coverage-ratchet-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (path, text) => {
    const name = join(cwd, path);
    mkdirSync(dirname(name), { recursive: true });
    writeFileSync(name, text);
  };
  const script = join(root, 'tools/scripts/check-coverage-ratchet.mjs');
  const ledger = 'tools/scripts/coverage-ratchet.json';
  const report = 'coverage/coverage-summary.json';
  const baseline = {
    packages: {
      'packages/page': { maxUncoveredBranches: 2 },
      'packages/ui': { maxUncoveredBranches: 1 },
    },
  };
  const metric = { branches: { total: 3, covered: 3 } };
  const summary = {
    'packages/page/src/a.ts': metric,
    'packages/page/src/nested/b.ts': metric,
    'packages/ui/src/c.ts': metric,
  };
  for (const file of Object.keys(summary)) {
    write(file, 'export const x = true;');
  }
  write(ledger, JSON.stringify(baseline));
  const run = (input, ...args) => {
    if (input !== undefined) {
      write(report, JSON.stringify(input));
    }
    const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
    return { status: result.status, text: result.stdout + result.stderr };
  };
  const reject = (input, pattern, ...args) => {
    const result = run(input, ...args);
    assert.equal(result.status, 1, result.text);
    assert.match(result.text, pattern);
    return result.text;
  };
  return {
    cwd,
    run,
    reject,
    summary,
    metric,
    write,
    ledger,
    baseline,
    readLedger: () => readFileSync(join(cwd, ledger), 'utf8'),
  };
}

describe('coverage CLI source and report parity', () => {
  it('rejects empty files, invalid JSON and non-object reports without writing the ledger', (t) => {
    const { write, readLedger, reject } = coverageFixture(t);
    const before = readLedger();
    for (const contents of ['', '{', '[]', 'null']) {
      write('coverage/coverage-summary.json', contents);
      reject(undefined, /invalid-report/, '--write-baseline');
    }
    assert.equal(readLedger(), before);
  });

  it('tightens a complete report in an isolated fixture only', (t) => {
    const { run, summary, readLedger } = coverageFixture(t);
    const result = run(summary, '--write-baseline');
    assert.equal(result.status, 0, result.text);
    const { packages } = JSON.parse(readLedger());
    assert.deepEqual(Object.keys(packages).sort(), ['packages/page', 'packages/ui']);
    assert.equal(packages['packages/page'].maxUncoveredBranches, 0);
    assert.equal(packages['packages/ui'].maxUncoveredBranches, 0);
  });

  it('keeps exclusions out of the current denominator and recognizes absolute paths', (t) => {
    const { cwd, run, summary, write } = coverageFixture(t);
    for (const path of [
      'apps/playground/src/app.ts',
      'packages/ui/src/Button.svelte',
      'packages/ui/src/button.svelte.ts',
      'packages/ui/src/types.d.ts',
      'packages/ui/src/tests/setup.ts',
    ]) {
      write(path, '');
    }
    const result = run(
      Object.fromEntries(Object.entries(summary).map(([file, row]) => [join(cwd, file), row])),
    );
    assert.equal(result.status, 0, result.text);
    assert.match(result.text, /checked 2 packages/);
  });

  it('fails for missing, empty and package-incomplete reports', (t) => {
    const { reject, summary } = coverageFixture(t);
    reject(undefined, /Missing coverage\/coverage-summary.json/);
    const empty = reject({ total: { branches: { total: 3, covered: 3 } } }, /empty-report/);
    assert.doesNotMatch(empty, /missing-file/);
    delete summary['packages/ui/src/c.ts'];
    reject(summary, /missing-package.*packages\/ui/);
  });

  it('rejects a missing file inside a present package and refuses a misleading tightening', (t) => {
    const { reject, summary, readLedger } = coverageFixture(t);
    const prior = readLedger();
    delete summary['packages/page/src/nested/b.ts'];
    reject(summary, /missing-file.*packages\/page\/src\/nested\/b.ts/);
    reject(summary, /missing-file/, '--write-baseline');
    assert.equal(readLedger(), prior);
  });

  it('detects missing sources even when their package has been omitted from both report and ledger', (t) => {
    const { reject, summary, write, ledger, baseline } = coverageFixture(t);
    delete summary['packages/ui/src/c.ts'];
    delete baseline.packages['packages/ui'];
    write(ledger, JSON.stringify(baseline));
    reject(summary, /missing-file.*packages\/ui\/src\/c.ts/);
  });

  it('rejects unknown packages, duplicate paths and stale or excluded sources', (t) => {
    const { reject, summary, write, metric, cwd } = coverageFixture(t);
    reject({ ...summary, [join(cwd, 'packages/ui/src/c.ts')]: metric }, /duplicate-file/);
    reject({ ...summary, 'packages/ui/src/removed.ts': metric }, /unexpected-file/);
    reject({ ...summary, 'packages/ui/src/Button.svelte': metric }, /unexpected-file/);
    const path = 'packages/new-package/src/input.ts';
    write(path, '');
    reject({ ...summary, [path]: metric }, /unregistered-package.*packages\/new-package/);
  });

  it('does not let totals hide invalid counts or per-file branch data', (t) => {
    const { reject, summary } = coverageFixture(t);
    const path = 'packages/page/src/a.ts';
    for (const branches of [
      undefined,
      {},
      { total: 2, covered: 3 },
      { total: 0.5, covered: 0.5 },
      { total: -1, covered: -1 },
    ]) {
      reject(
        {
          ...summary,
          [path]: { branches },
          'packages/page/src/nested/b.ts': { branches: { total: 5, covered: 4 } },
        },
        /invalid-metrics.*packages\/page\/src\/a.ts/,
      );
    }
  });
});
