import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  evaluateDiffEntries,
  formatFloorFinding,
  formatFloorReport,
  parseCliArgs,
  parseUnifiedDiff,
} from './check-diff-floor.mjs';

const SCRIPT_PATH = resolve(import.meta.dirname, 'check-diff-floor.mjs');

// Dynamically assembled tokens so this test file stays clean under both floor & test governance.
const TOKENS = {
  tsIgnore: ['@ts', 'ignore'].join('-'),
  tsExpectError: ['@ts', 'expect', 'error'].join('-'),
  tsNocheck: ['@ts', 'nocheck'].join('-'),
  biomeIgnore: ['biome', 'ignore'].join('-'),
  eslintDisable: ['eslint', 'disable'].join('-'),
  pyNoqa: ['#', 'noqa'].join(' '),
  pyTypeIgnore: ['#', 'type:', 'ignore'].join(' '),
  dotSkip: ['.', 'ski', 'p('].join(''),
  dotTodo: ['.', 'to', 'do('].join(''),
  xitCall: ['xi', 't('].join(''),
  xdescribeCall: ['xdes', 'cribe('].join(''),
  pyUnittestSkip: ['@', 'unittest', '.skip'].join(''),
  emptyCatch: ['cat', 'ch {}'].join(''),
  emptyCatchArg: ['cat', 'ch (err) {}'].join(''),
  openCatch: ['cat', 'ch (err) {'].join(''),
  notImplemented: ['Not imple', 'mented'].join(''),
  notImplementedErr: ['NotImple', 'mentedError'].join(''),
  colonAny: [': a', 'ny'].join(''),
  asAny: ['as a', 'ny'].join(''),
  privateKeyHeader: ['-----BEG', 'IN RSA PRI', 'VATE KEY-----'].join(''),
  awsAkia: ['AK', 'IAIOSFODNN7EXAMPLE'].join(''),
  ghpToken: ['gh', 'p_', 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4'].join(''),
  ghPatToken: ['github_', 'pat_', '11ABCDEF0123456789_xyz9876543210'].join(''),
  secretValue: ['mc_live_', '9f8e7d6c5b4a32109876'].join(''),
};

function makeAddedEntry(file, lines) {
  return {
    file,
    added: lines.map((text, idx) => ({ line: idx + 1, text })),
    removed: [],
    isDeleted: false,
  };
}

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function createTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'mc-floor-guard-'));
  runGit(dir, ['init', '-b', 'main']);
  runGit(dir, ['config', 'user.email', 'test@metriccanvas.local']);
  runGit(dir, ['config', 'user.name', 'MetricCanvas Test']);
  return dir;
}

function writeRepoFile(dir, relPath, content) {
  const full = join(dir, relPath);
  mkdirSync(resolve(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

function runFloorCli(cwd, args = []) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, METRICCANVAS_FLOOR_BASE: '' },
  });
}

describe('check-diff-floor rules', () => {
  it('flags silenced-checker directives and respects markdown and floor-allow with reason', () => {
    const entries = [
      makeAddedEntry('packages/page/src/foo.ts', [
        `// ${TOKENS.tsIgnore}`,
        `// ${TOKENS.tsExpectError} broken`,
        `/* ${TOKENS.tsNocheck} */`,
        `// ${TOKENS.biomeIgnore} lint/suspicious/noDoubleEquals: x`,
        `// ${TOKENS.eslintDisable}-next-line`,
        `// ${TOKENS.tsIgnore} floor-allow:`,
        `// ${TOKENS.tsExpectError} floor-allow: third-party dts mismatch`,
      ]),
      makeAddedEntry('tools/helper.py', [
        `x = 1  ${TOKENS.pyNoqa}: F401`,
        `y = 2  ${TOKENS.pyTypeIgnore}[assignment]`,
        `z = 3  ${TOKENS.pyNoqa}  # floor-allow: generated binding`,
      ]),
      makeAddedEntry('docs/guide.md', [`Use // ${TOKENS.tsIgnore} only as an example.`]),
    ];

    const result = evaluateDiffEntries(entries);
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.findings.map((f) => [f.rule, f.file, f.line]),
      [
        ['silenced-checker', 'packages/page/src/foo.ts', 1],
        ['silenced-checker', 'packages/page/src/foo.ts', 2],
        ['silenced-checker', 'packages/page/src/foo.ts', 3],
        ['silenced-checker', 'packages/page/src/foo.ts', 4],
        ['silenced-checker', 'packages/page/src/foo.ts', 5],
        ['silenced-checker', 'packages/page/src/foo.ts', 6],
        ['silenced-checker', 'tools/helper.py', 1],
        ['silenced-checker', 'tools/helper.py', 2],
      ],
    );
    assert.match(
      formatFloorFinding(result.findings[0]),
      /^\[silenced-checker\] packages\/page\/src\/foo\.ts:1 — .+/,
    );
  });

  it('flags test-weakened skips and modified test files stripped of all assertions', () => {
    const skipEntries = [
      makeAddedEntry('packages/page/src/sample.test.ts', [
        `it${TOKENS.dotSkip}'a', () => {});`,
        `test${TOKENS.dotTodo}'b');`,
        `${TOKENS.xitCall}'c', () => {});`,
        `${TOKENS.xdescribeCall}'d', () => {});`,
      ]),
      makeAddedEntry('tools/test_sample.py', [`${TOKENS.pyUnittestSkip}("later")`]),
    ];
    const skipResult = evaluateDiffEntries(skipEntries);
    assert.equal(skipResult.ok, false);
    assert.equal(skipResult.findings.length, 5);
    assert.ok(skipResult.findings.every((f) => f.rule === 'test-weakened'));

    const strippedDiff = [
      'diff --git a/tests/example.spec.ts b/tests/example.spec.ts',
      '--- a/tests/example.spec.ts',
      '+++ b/tests/example.spec.ts',
      '@@ -2,1 +2,1 @@',
      '-  expect(result).toBe(1);',
      '+  // expect(result).toBe(1);',
    ].join('\n');
    const strippedResult = evaluateDiffEntries(parseUnifiedDiff(strippedDiff), {
      readCurrentFile: () => 'it("ok", () => {\n  // expect(result).toBe(1);\n});\n',
    });
    assert.equal(strippedResult.ok, false);
    assert.deepEqual(
      strippedResult.findings.map((f) => [f.rule, f.file, f.line]),
      [['test-weakened', 'tests/example.spec.ts', 2]],
    );

    const stillAsserting = evaluateDiffEntries(parseUnifiedDiff(strippedDiff), {
      readCurrentFile: () => 'it("ok", () => {\n  expect(actual).toEqual(2);\n});\n',
    });
    assert.equal(stillAsserting.ok, true);
  });

  it('flags empty-catch-or-stub in production code but ignores tests, fixtures, and handled catches', () => {
    const entries = [
      makeAddedEntry('packages/engine/runtime/src/run.ts', [
        `try { a(); } ${TOKENS.emptyCatch}`,
        `try { b(); } ${TOKENS.emptyCatchArg}`,
        `try { c(); } ${TOKENS.openCatch}`,
        '}',
        `throw new Error('${TOKENS.notImplemented}');`,
        `try { d(); } ${TOKENS.openCatch}`,
        '  // intentional fallback',
        '}',
      ]),
      makeAddedEntry('tools/runner.py', [`raise ${TOKENS.notImplementedErr}("todo")`]),
      makeAddedEntry('packages/engine/runtime/src/run.test.ts', [
        `try { a(); } ${TOKENS.emptyCatch}`,
        `throw new Error('${TOKENS.notImplemented}');`,
      ]),
      makeAddedEntry('tests/fixtures/stub.ts', [`throw new Error('${TOKENS.notImplemented}');`]),
      makeAddedEntry('metriccanvas-authoring/scripts/page-validation-bridge.mjs', [
        `// Generated product validator; do not edit.\ntry{a()}${TOKENS.emptyCatch}`,
        `const leaked = "${TOKENS.ghpToken}";`,
      ]),
    ];
    const result = evaluateDiffEntries(entries);
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.findings.map((f) => [f.rule, f.file, f.line]),
      [
        ['empty-catch-or-stub', 'packages/engine/runtime/src/run.ts', 1],
        ['empty-catch-or-stub', 'packages/engine/runtime/src/run.ts', 2],
        ['empty-catch-or-stub', 'packages/engine/runtime/src/run.ts', 3],
        ['empty-catch-or-stub', 'packages/engine/runtime/src/run.ts', 5],
        ['empty-catch-or-stub', 'tools/runner.py', 1],
        ['staged-secret-suspect', 'metriccanvas-authoring/scripts/page-validation-bridge.mjs', 2],
      ],
    );
  });

  it('flags new-explicit-any in maintained ts/svelte files and ignores d.ts, comments, and floor-allow', () => {
    const entries = [
      makeAddedEntry('packages/page/src/parser.ts', [
        `const a${TOKENS.colonAny} = 1;`,
        `const b = value ${TOKENS.asAny};`,
        `// const commented${TOKENS.colonAny} = 1;`,
        `const allowed${TOKENS.colonAny} = 1; // floor-allow: external untyped hook`,
        'const safe: unknown = value;',
      ]),
      makeAddedEntry('packages/ui/src/Button.svelte', [`  let item${TOKENS.colonAny} = null;`]),
      makeAddedEntry('packages/page/src/types.d.ts', [`export declare const x${TOKENS.colonAny};`]),
    ];
    const result = evaluateDiffEntries(entries);
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.findings.map((f) => [f.rule, f.file, f.line]),
      [
        ['new-explicit-any', 'packages/page/src/parser.ts', 1],
        ['new-explicit-any', 'packages/page/src/parser.ts', 2],
        ['new-explicit-any', 'packages/ui/src/Button.svelte', 1],
      ],
    );
  });

  it('flags staged-secret-suspect and strictly redacts matched secret values from output', () => {
    const entries = [
      makeAddedEntry('apps/platform/config.ts', [
        `const pem = '${TOKENS.privateKeyHeader}';`,
        `const aws = '${TOKENS.awsAkia}';`,
        `const gh1 = '${TOKENS.ghpToken}';`,
        `const gh2 = '${TOKENS.ghPatToken}';`,
        `const api_secret = '${TOKENS.secretValue}';`,
        "const api_key = 'placeholder_not_a_real_key';",
      ]),
    ];
    const result = evaluateDiffEntries(entries);
    assert.equal(result.ok, false);
    assert.equal(result.findings.length, 5);
    assert.ok(result.findings.every((f) => f.rule === 'staged-secret-suspect'));

    const report = formatFloorReport(result);
    assert.match(report, /\[staged-secret-suspect\] apps\/platform\/config\.ts:1 — /);
    for (const secret of [
      TOKENS.privateKeyHeader,
      TOKENS.awsAkia,
      TOKENS.ghpToken,
      TOKENS.ghPatToken,
      TOKENS.secretValue,
    ]) {
      assert.equal(report.includes(secret), false, 'report must never leak secret literal');
    }
  });

  it('skips ignored directories and validates CLI argument errors', () => {
    const entries = [
      makeAddedEntry('.scratch/notes.ts', [`const x${TOKENS.colonAny} = 1;`]),
      makeAddedEntry('dist/bundle.ts', [`const x${TOKENS.colonAny} = 1;`]),
      makeAddedEntry('artifacts/out.ts', [`const x = '${TOKENS.awsAkia}';`]),
    ];
    const result = evaluateDiffEntries(entries);
    assert.equal(result.ok, true);
    assert.equal(result.checkedFiles, 0);

    assert.equal(parseCliArgs(['--staged']).staged, true);
    assert.equal(parseCliArgs(['--base', 'main']).baseRef, 'main');
    assert.ok(parseCliArgs(['--base']).error);
    assert.ok(parseCliArgs(['--unknown']).error);
  });
});

describe('check-diff-floor git integration', () => {
  it('ignores baseline debt, catches new working-tree & untracked violations, and fails closed on bad base', () => {
    const repo = createTempRepo();
    try {
      // Seed baseline with pre-existing violation that must never trigger on untouched lines.
      writeRepoFile(
        repo,
        'packages/page/src/legacy.ts',
        `export const oldVal${TOKENS.colonAny} = 42;\n`,
      );
      writeRepoFile(
        repo,
        'packages/page/src/legacy.test.ts',
        'it("keeps", () => {\n  expect(1).toBe(1);\n});\n',
      );
      runGit(repo, ['add', '.']);
      runGit(repo, ['commit', '-m', 'baseline']);
      runGit(repo, ['checkout', '-b', 'feat/test']);

      // Clean commit touching nothing bad -> exit 0.
      writeRepoFile(repo, 'packages/page/src/clean.ts', 'export const ok: number = 1;\n');
      writeRepoFile(repo, '.scratch/temp.ts', `const scratch${TOKENS.colonAny} = 1;\n`);
      writeRepoFile(repo, 'packages/page/src/icon.bin', Buffer.from([0, 1, 2, 3]));
      const cleanRun = runFloorCli(repo, ['--base', 'main']);
      assert.equal(cleanRun.status, 0, cleanRun.stderr);

      // Untracked text file with violation -> exit 1.
      writeRepoFile(
        repo,
        'packages/page/src/untracked.ts',
        `export const bad${TOKENS.colonAny} = 1;\n`,
      );
      const untrackedRun = runFloorCli(repo, ['--base', 'main']);
      assert.equal(untrackedRun.status, 1);
      assert.match(
        untrackedRun.stderr,
        /\[new-explicit-any\] packages\/page\/src\/untracked\.ts:1 — /,
      );

      // Invalid base ref -> exit 2 (never 0).
      const badBaseRun = runFloorCli(repo, ['--base', 'does-not-exist-ref']);
      assert.equal(badBaseRun.status, 2);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('enforces --staged mode on staged violations and redacts secrets on CLI stderr', () => {
    const repo = createTempRepo();
    try {
      writeRepoFile(
        repo,
        'packages/page/src/sample.test.ts',
        'it("works", () => {\n  expect(1).toBe(1);\n});\n',
      );
      runGit(repo, ['add', '.']);
      runGit(repo, ['commit', '-m', 'init']);

      // Unstaged violation must not fail --staged.
      writeRepoFile(
        repo,
        'packages/page/src/unstaged.ts',
        `export const u${TOKENS.colonAny} = 1;\n`,
      );
      const beforeStage = runFloorCli(repo, ['--staged']);
      assert.equal(beforeStage.status, 0, beforeStage.stderr);

      // Stage secret + stripped test assertion -> exit 1 with full secret redaction.
      writeRepoFile(
        repo,
        'packages/page/src/secret.ts',
        `export const k = '${TOKENS.ghpToken}';\n`,
      );
      writeRepoFile(
        repo,
        'packages/page/src/sample.test.ts',
        'it("works", () => {\n  return;\n});\n',
      );
      runGit(repo, ['add', 'packages/page/src/secret.ts', 'packages/page/src/sample.test.ts']);

      const stagedFail = runFloorCli(repo, ['--staged']);
      assert.equal(stagedFail.status, 1);
      assert.match(
        stagedFail.stderr,
        /\[staged-secret-suspect\] packages\/page\/src\/secret\.ts:1 — /,
      );
      assert.match(
        stagedFail.stderr,
        /\[test-weakened\] packages\/page\/src\/sample\.test\.ts:2 — /,
      );
      assert.equal(
        stagedFail.stderr.includes(TOKENS.ghpToken),
        false,
        'CLI stderr must never print matched secret text',
      );

      // Fix staged files -> exit 0.
      writeRepoFile(
        repo,
        'packages/page/src/secret.ts',
        'export const k = process.env.API_TOKEN;\n',
      );
      writeRepoFile(
        repo,
        'packages/page/src/sample.test.ts',
        'it("works", () => {\n  expect(2).toBe(2);\n});\n',
      );
      runGit(repo, ['add', 'packages/page/src/secret.ts', 'packages/page/src/sample.test.ts']);
      const stagedPass = runFloorCli(repo, ['--staged']);
      assert.equal(stagedPass.status, 0, stagedPass.stderr);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
