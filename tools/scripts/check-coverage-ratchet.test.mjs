import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { aggregatePackageCoverage, evaluateCoverageRatchet, planBaselineWrite } from './check-coverage-ratchet.mjs';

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
    assert.deepEqual(ok.tightenings, [{ pkg: 'packages/application-runtime', previous: 3, actual: 2 }]);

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
  const pageActual = { 'packages/page': { totalBranches: 10, coveredBranches: 8, uncoveredBranches: 2, branchPct: 80 } };
  const rules = (result) => result.violations.map((v) => `${v.rule}:${v.pkg}`);

  it('rejects an empty package set', () => {
    const result = evaluateCoverageRatchet({}, ledger);
    assert.equal(result.ok, false);
    assert.ok(rules(result).some((r) => r.startsWith('empty-report')));
  });

  it('rejects an empty or unmatched summary at aggregation', () => {
    assert.deepEqual(aggregatePackageCoverage({}, '/repo'), {});
    const unmatched = { total: { branches: { total: 1, covered: 1 } }, '/repo/other/x.ts': { branches: { total: 1, covered: 1 } } };
    assert.equal(evaluateCoverageRatchet(aggregatePackageCoverage(unmatched, '/repo'), ledger).ok, false);
  });

  it('rejects a ledger package missing from the report', () => {
    const two = { packages: { ...ledger.packages, 'packages/ui': { maxUncoveredBranches: 1 } } };
    const result = evaluateCoverageRatchet(pageActual, two);
    assert.equal(result.ok, false);
    assert.deepEqual(rules(result), ['missing-package:packages/ui']);
  });

  it('rejects zero denominators unless explained', () => {
    const zero = { 'packages/page': { totalBranches: 0, coveredBranches: 0, uncoveredBranches: 0, branchPct: 100 } };
    assert.deepEqual(rules(evaluateCoverageRatchet(zero, ledger)), ['zero-denominator:packages/page']);
    const explained = { packages: { 'packages/page': { maxUncoveredBranches: 0, zeroBranchReason: '纯转出包，无逻辑分支' } } };
    assert.equal(evaluateCoverageRatchet(zero, explained).ok, true);
    const blank = { packages: { 'packages/page': { maxUncoveredBranches: 0, zeroBranchReason: '  ' } } };
    assert.equal(evaluateCoverageRatchet(zero, blank).ok, false);
  });

  it('rejects unregistered packages and increased uncovered branches', () => {
    assert.deepEqual(rules(evaluateCoverageRatchet(pageActual, { packages: {} })).sort(), [
      'empty-ledger:(ledger)',
      'unregistered-package:packages/page',
    ]);
    const worse = { 'packages/page': { ...pageActual['packages/page'], uncoveredBranches: 6, totalBranches: 14 } };
    assert.deepEqual(rules(evaluateCoverageRatchet(worse, ledger)), ['uncovered-branches-increased:packages/page']);
  });

  it('rejects malformed metrics instead of treating them as zero', () => {
    const bad = { 'packages/page': { totalBranches: Number.NaN, coveredBranches: 0, uncoveredBranches: Number.NaN, branchPct: 100 } };
    assert.deepEqual(rules(evaluateCoverageRatchet(bad, ledger)), ['invalid-metrics:packages/page']);
  });

  it('refuses to write a baseline that loosens or drops the existing ledger', () => {
    const worse = { 'packages/page': { ...pageActual['packages/page'], uncoveredBranches: 6, totalBranches: 14 } };
    assert.equal(planBaselineWrite(worse, ledger).ok, false);
    assert.equal(planBaselineWrite({}, ledger).ok, false);
    const ok = planBaselineWrite(pageActual, ledger);
    assert.equal(ok.ok, true);
    assert.equal(ok.packages['packages/page'].maxUncoveredBranches, 2);
  });
});
