import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { aggregatePackageCoverage, evaluateCoverageRatchet } from './check-coverage-ratchet.mjs';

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
