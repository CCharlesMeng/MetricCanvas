import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateLedgerFreshness,
  evaluateStaticTestRules,
  evaluateTestTamperingDiff,
} from './check-test-governance.mjs';

describe('evaluateStaticTestRules', () => {
  it('blocks skip/only/fixme and ratchets waitForTimeout and browser setTimeout debt', () => {
    const clean = evaluateStaticTestRules(
      [
        { path: 'packages/page/tests/a.test.ts', content: 'it("ok", () => expect(1).toBe(1));' },
        { path: 'apps/playground/tests/table/legacy.browser.ts', content: `await page.${'waitFor' + 'Timeout'}(100);` },
      ],
      { waitForTimeout: ['apps/playground/tests/table/legacy.browser.ts'], browserSetTimeout: [] },
    );
    assert.equal(clean.ok, true);

    const dirty = evaluateStaticTestRules(
      [
        { path: 'packages/page/tests/a.test.ts', content: `${'it' + '.skip'}("bad", () => {});` },
        { path: 'apps/playground/tests/table/new.browser.ts', content: `await page.${'waitFor' + 'Timeout'}(50);` },
        { path: 'apps/playground/tests/table/sleep.browser.ts', content: `await new Promise((r) => ${'set' + 'Timeout'}(r, 10));` },
      ],
      { waitForTimeout: ['apps/playground/tests/table/cleared.browser.ts'], browserSetTimeout: [] },
    );
    assert.equal(dirty.ok, false);
    assert.deepEqual(
      dirty.violations.map((v) => [v.rule, v.path]),
      [
        ['forbidden-skip-or-only', 'packages/page/tests/a.test.ts'],
        ['forbidden-wait-for-timeout', 'apps/playground/tests/table/new.browser.ts'],
        ['stale-governance-debt', 'apps/playground/tests/table/cleared.browser.ts'],
        ['forbidden-browser-settimeout', 'apps/playground/tests/table/sleep.browser.ts'],
      ],
    );
  });
});

describe('evaluateTestTamperingDiff', () => {
  it('flags assertion reduction and matcher weakening when src/ also changes', () => {
    const diff = [
      'diff --git a/packages/page/src/validate.ts b/packages/page/src/validate.ts',
      '--- a/packages/page/src/validate.ts',
      '+++ b/packages/page/src/validate.ts',
      '+export const x = 1;',
      'diff --git a/packages/page/tests/foo.test.ts b/packages/page/tests/foo.test.ts',
      '--- a/packages/page/tests/foo.test.ts',
      '+++ b/packages/page/tests/foo.test.ts',
      '-expect(res).toEqual({ ok: true });',
      '-expect(res.count).toBe(2);',
      '+expect(res).toBeDefined();',
    ].join('\n');
    const result = evaluateTestTamperingDiff(diff);
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.violations.map((v) => v.rule),
      ['tampering-reduced-assertions', 'tampering-weakened-matcher'],
    );
  });

  it('allows explicit annotated assertion updates and pure test-only refactors', () => {
    const annotated = [
      'diff --git a/packages/page/src/validate.ts b/packages/page/src/validate.ts',
      '--- a/packages/page/src/validate.ts',
      '+++ b/packages/page/src/validate.ts',
      '+export const x = 1;',
      'diff --git a/packages/page/tests/foo.test.ts b/packages/page/tests/foo.test.ts',
      '--- a/packages/page/tests/foo.test.ts',
      '+++ b/packages/page/tests/foo.test.ts',
      '+// @test-governance-allow-assertion-change: ADR-0120 confirmed update',
      '-expect(res).toBe(1);',
    ].join('\n');
    assert.equal(evaluateTestTamperingDiff(annotated).ok, true);

    const testOnly = [
      'diff --git a/packages/page/tests/foo.test.ts b/packages/page/tests/foo.test.ts',
      '--- a/packages/page/tests/foo.test.ts',
      '+++ b/packages/page/tests/foo.test.ts',
      '-expect(res).toBe(1);',
      '-expect(res).toBe(1);',
      '+expect(res).toBe(1);',
    ].join('\n');
    assert.equal(evaluateTestTamperingDiff(testOnly).ok, true);
  });
});

describe('evaluateLedgerFreshness', () => {
  const ledger = {
    lastAuditAt: '2026-12-01T00:00:00.000Z',
    thresholds: { advisoryDays: 14, advisoryCommits: 30, strictDays: 30, strictCommits: 80 },
  };

  it('classifies ok, advisory, and overdue windows cleanly', () => {
    assert.equal(evaluateLedgerFreshness(ledger, { now: '2026-12-10T00:00:00.000Z', commitsSince: 10 }).status, 'ok');
    assert.equal(evaluateLedgerFreshness(ledger, { now: '2026-12-16T00:00:00.000Z', commitsSince: 5 }).status, 'advisory');
    assert.equal(evaluateLedgerFreshness(ledger, { now: '2026-12-05T00:00:00.000Z', commitsSince: 35 }).status, 'advisory');
    assert.equal(evaluateLedgerFreshness(ledger, { now: '2027-01-05T00:00:00.000Z', commitsSince: 5 }).status, 'overdue');
    assert.equal(evaluateLedgerFreshness(ledger, { now: '2026-12-05T00:00:00.000Z', commitsSince: 85 }).status, 'overdue');
  });
});
