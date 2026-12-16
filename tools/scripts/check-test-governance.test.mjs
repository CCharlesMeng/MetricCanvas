import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
        `${JSON.stringify(
          {
            format: 'metriccanvas-test-health-ledger/1',
            debt: {
              waitForTimeout: ['apps/playground/tests/clean.browser.ts'],
              browserSetTimeout: [],
            },
          },
          null,
          2,
        )}\n`,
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

describe('check-test-governance git base handling', () => {
  const scriptPath = fileURLToPath(new URL('./check-test-governance.mjs', import.meta.url));
  const git = (cwd, args) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd,
      encoding: 'utf8',
    });
  const makeRepo = () => {
    const dir = mkdtempSync(join(tmpdir(), 'test-governance-git-'));
    git(dir, ['init', '-q', '-b', 'main']);
    mkdirSync(join(dir, 'tools/scripts'), { recursive: true });
    writeFileSync(join(dir, LEDGER_PATH), JSON.stringify({ debt: {} }));
    writeFileSync(join(dir, 'a.txt'), 'a');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-q', '-m', 'base']);
    return dir;
  };
  const run = (cwd, args = [], env = {}) =>
    spawnSync(process.execPath, [scriptPath, ...args], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        METRICCANVAS_TEST_BASE: '',
        METRICCANVAS_REQUIRE_TEST_BASE: '',
        ...env,
      },
    });
  const withRepo = (fn) => {
    const dir = makeRepo();
    try {
      fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('fails non-zero with actionable hint when the base ref is missing', () => {
    withRepo((dir) => {
      const result = run(dir, ['--base', 'missing-ref-handoff']);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /missing-ref-handoff/);
      assert.match(result.stderr, /fetch/i);
    });
  });

  it('fails non-zero when the base has no common ancestor with HEAD', () => {
    withRepo((dir) => {
      git(dir, ['checkout', '-q', '--orphan', 'other']);
      writeFileSync(join(dir, 'b.txt'), 'b');
      git(dir, ['add', 'b.txt']);
      git(dir, ['commit', '-q', '-m', 'orphan']);
      const result = run(dir, ['--base', 'main']);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /common ancestor/i);
    });
  });

  it('fails non-zero when git cannot read the repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'test-governance-nogit-'));
    try {
      mkdirSync(join(dir, 'tools/scripts'), { recursive: true });
      writeFileSync(join(dir, LEDGER_PATH), JSON.stringify({ debt: {} }));
      const result = run(dir, ['--base', 'HEAD'], { GIT_CEILING_DIRECTORIES: tmpdir() });
      assert.equal(result.status, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports an audited empty diff for a valid base', () => {
    withRepo((dir) => {
      const result = run(dir, ['--base', 'HEAD']);
      assert.equal(result.status, 0);
      assert.match(result.stdout, /Diff audit: audited .*0 changed file/);
    });
  });

  it('still flags violations through a valid base', () => {
    withRepo((dir) => {
      mkdirSync(join(dir, 'packages/x/tests'), { recursive: true });
      writeFileSync(join(dir, 'packages/x/tests/a.test.ts'), 'it("a", () => {});');
      git(dir, ['add', '.']);
      git(dir, ['commit', '-q', '-m', 'add test']);
      writeFileSync(join(dir, 'packages/x/tests/a.test.ts'), 'it.' + 'only("a", () => {});');
      git(dir, ['commit', '-qam', 'bad']);
      const result = run(dir, ['--base', 'HEAD~1']);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /diff-added-skip-or-only/);
    });
  });

  it('keeps static mode but states that no diff audit ran', () => {
    withRepo((dir) => {
      const result = run(dir);
      assert.equal(result.status, 0);
      assert.match(result.stdout, /Diff audit: skipped/);
    });
  });

  it('refuses to degrade to static mode when a base is required but missing', () => {
    withRepo((dir) => {
      for (const result of [
        run(dir, ['--require-base']),
        run(dir, [], { METRICCANVAS_REQUIRE_TEST_BASE: '1' }),
      ]) {
        assert.equal(result.status, 2);
        assert.match(result.stderr, /base/i);
      }
    });
  });

  it('audits a shallow CI checkout by diffing the fetched base directly', () => {
    withRepo((origin) => {
      const base = git(origin, ['rev-parse', 'HEAD']).trim();
      mkdirSync(join(origin, 'tests'), { recursive: true });
      writeFileSync(join(origin, 'tests/a.test.ts'), 'it.' + "only('x', () => {});\n");
      git(origin, ['add', '.']);
      git(origin, ['commit', '-q', '-m', 'head']);
      const clone = mkdtempSync(join(tmpdir(), 'test-governance-shallow-'));
      try {
        git(tmpdir(), ['clone', '-q', '--depth=1', `file://${origin}`, clone]);
        git(clone, ['fetch', '-q', '--depth=1', 'origin', base]);
        const result = run(clone, ['--base', base]);
        assert.equal(result.status, 1);
        assert.match(result.stdout, /shallow/i);
        assert.match(result.stderr, /diff-added-skip-or-only/);
      } finally {
        rmSync(clone, { recursive: true, force: true });
      }
    });
  });

  it('treats an all-zero push base as absent, failing only when a base is required', () => {
    withRepo((dir) => {
      const zero = '0'.repeat(40);
      const lenient = run(dir, [], { METRICCANVAS_TEST_BASE: zero });
      assert.equal(lenient.status, 0);
      assert.match(lenient.stdout, /skipped/i);
      const strict = run(dir, ['--require-base'], { METRICCANVAS_TEST_BASE: zero });
      assert.equal(strict.status, 2);
    });
  });
});
