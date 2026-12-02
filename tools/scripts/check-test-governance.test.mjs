import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  evaluateStaticTestRules,
  evaluateTestTamperingDiff,
  LEDGER_PATH,
  tightenTestHealthDebt,
} from './check-test-governance.mjs';

describe('evaluateStaticTestRules', () => {
  it('blocks skip/only/fixme and ratchets waitForTimeout/browserSetTimeout one-way without failing on cleared debt', () => {
    const clean = evaluateStaticTestRules(
      [
        { path: 'packages/page/tests/a.test.ts', content: 'it("ok", () => expect(1).toBe(1));' },
        {
          path: 'apps/playground/tests/table/legacy.browser.ts',
          content: `await page.${'waitFor' + 'Timeout'}(100);`,
        },
      ],
      {
        waitForTimeout: [
          'apps/playground/tests/table/legacy.browser.ts',
          'apps/playground/tests/table/cleared.browser.ts',
        ],
        browserSetTimeout: [],
      },
    );
    assert.equal(clean.ok, true);
    assert.equal(clean.staleDebt.length, 1);
    assert.equal(clean.staleDebt[0].path, 'apps/playground/tests/table/cleared.browser.ts');

    const dirty = evaluateStaticTestRules(
      [
        { path: 'packages/page/tests/a.test.ts', content: `${'it' + '.skip'}("bad", () => {});` },
        {
          path: 'apps/playground/tests/table/new.browser.ts',
          content: `await page.${'waitFor' + 'Timeout'}(50);`,
        },
        {
          path: 'apps/playground/tests/table/sleep.browser.ts',
          content: `await new Promise((r) => ${'set' + 'Timeout'}(r, 10));`,
        },
      ],
      { waitForTimeout: ['apps/playground/tests/table/cleared.browser.ts'], browserSetTimeout: [] },
    );
    assert.equal(dirty.ok, false);
    assert.deepEqual(
      dirty.violations.map((v) => [v.rule, v.path]),
      [
        ['forbidden-skip-or-only', 'packages/page/tests/a.test.ts'],
        ['forbidden-wait-for-timeout', 'apps/playground/tests/table/new.browser.ts'],
        ['forbidden-browser-settimeout', 'apps/playground/tests/table/sleep.browser.ts'],
      ],
    );
  });
});

describe('evaluateTestTamperingDiff', () => {
  it('flags matcher weakening when src/ also changes, without false-positive expect/it count blocking', () => {
    const weakened = [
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
    const result = evaluateTestTamperingDiff(weakened);
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.violations.map((v) => v.rule),
      ['tampering-weakened-matcher'],
    );

    // Consolidating duplicate tests via it.each reduces literal expect()/it() counts and must pass.
    const consolidated = [
      'diff --git a/packages/page/src/validate.ts b/packages/page/src/validate.ts',
      '--- a/packages/page/src/validate.ts',
      '+++ b/packages/page/src/validate.ts',
      '+export const x = 1;',
      'diff --git a/packages/page/tests/foo.test.ts b/packages/page/tests/foo.test.ts',
      '--- a/packages/page/tests/foo.test.ts',
      '+++ b/packages/page/tests/foo.test.ts',
      '-it("a", () => expect(run("a")).toBe(1));',
      '-it("b", () => expect(run("b")).toBe(2));',
      '+it.each([["a", 1], ["b", 2]])("%s", (k, v) => expect(run(k)).toBe(v));',
    ].join('\n');
    assert.equal(evaluateTestTamperingDiff(consolidated).ok, true);
  });

  it('recognizes unified floor-allow: and legacy @test-governance-allow-assertion-change: exemptions', () => {
    const withFloorAllow = [
      'diff --git a/packages/page/src/validate.ts b/packages/page/src/validate.ts',
      '--- a/packages/page/src/validate.ts',
      '+++ b/packages/page/src/validate.ts',
      '+export const x = 1;',
      'diff --git a/packages/page/tests/foo.test.ts b/packages/page/tests/foo.test.ts',
      '--- a/packages/page/tests/foo.test.ts',
      '+++ b/packages/page/tests/foo.test.ts',
      '+// floor-allow: confirmed contract update',
      '-expect(res).toEqual({ ok: true });',
      '+expect(res).toBeDefined();',
    ].join('\n');
    assert.equal(evaluateTestTamperingDiff(withFloorAllow).ok, true);

    const withLegacyAllow = withFloorAllow.replace(
      'floor-allow: confirmed contract update',
      '@test-governance-allow-assertion-change: ADR-0120 confirmed update',
    );
    assert.equal(evaluateTestTamperingDiff(withLegacyAllow).ok, true);
  });
});

describe('tightenTestHealthDebt', () => {
  it('prunes resolved debt entries one-way without touching unchanged ledgers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mc-test-debt-'));
    try {
      mkdirSync(join(dir, 'tools/scripts'), { recursive: true });
      mkdirSync(join(dir, 'apps/playground/tests'), { recursive: true });
      writeFileSync(
        join(dir, 'apps/playground/tests/clean.browser.ts'),
        'test("ok", () => expect(1).toBe(1));\n',
      );
      const ledgerFile = join(dir, LEDGER_PATH);
      writeFileSync(
        ledgerFile,
        JSON.stringify(
          {
            format: 'metriccanvas-test-health-ledger/1',
            debt: {
              waitForTimeout: ['apps/playground/tests/clean.browser.ts'],
              browserSetTimeout: [],
            },
          },
          null,
          2,
        ) + '\n',
      );
      const first = tightenTestHealthDebt(dir);
      assert.equal(first.changed, true);
      assert.equal(first.removedCount, 1);
      const updated = JSON.parse(readFileSync(ledgerFile, 'utf8'));
      assert.deepEqual(updated.debt.waitForTimeout, []);

      const second = tightenTestHealthDebt(dir);
      assert.equal(second.changed, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
