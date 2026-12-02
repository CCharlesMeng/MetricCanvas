import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  checkRepoHygiene,
  evaluateRepoHygiene,
  formatHygieneReport,
  FROZEN_LEGACY_BROWSER_MJS,
  FROZEN_PLATFORM_BROWSER_MJS,
  FROZEN_PLAYGROUND_BROWSER_MJS,
  FROZEN_ROOT_BROWSER_MJS,
  MAX_FILE_BYTES,
  parseStageIndex,
} from './check-repo-hygiene.mjs';

function initTempGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'mc-repo-hygiene-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  return dir;
}

describe('evaluateRepoHygiene', () => {
  it('allows files up to exact 1,000,000 bytes and blocks 1,000,001 bytes', () => {
    const result = evaluateRepoHygiene([
      { path: 'packages/page/src/exact.ts', size: MAX_FILE_BYTES },
      { path: 'packages/page/src/too-big.ts', size: MAX_FILE_BYTES + 1 },
    ]);

    assert.equal(result.ok, false);
    assert.equal(result.checkedFiles, 2);
    assert.deepEqual(result.violations, [
      {
        rule: 'max-file-size',
        path: 'packages/page/src/too-big.ts',
        size: MAX_FILE_BYTES + 1,
        limit: MAX_FILE_BYTES,
      },
    ]);
  });

  it('allows docs/evidence/README.md and blocks other docs/evidence paths', () => {
    const result = evaluateRepoHygiene([
      { path: 'docs/evidence/README.md', size: 120 },
      { path: 'docs/evidence/audit.md', size: 200 },
      { path: 'docs\\evidence\\nested\\capture.json', size: 50 },
    ]);

    assert.equal(result.ok, false);
    assert.deepEqual(result.violations, [
      { rule: 'forbidden-evidence-path', path: 'docs/evidence/audit.md' },
      { rule: 'forbidden-evidence-path', path: 'docs/evidence/nested/capture.json' },
    ]);
  });

  it('formats passing and failing reports cleanly', () => {
    const passReport = formatHygieneReport(
      { ok: true, checkedFiles: 3, violations: [] },
      'tracked',
    );
    assert.match(passReport, /checked 3 files, 0 violation\(s\)/);

    const failReport = formatHygieneReport(
      evaluateRepoHygiene([{ path: 'docs/evidence/report.md', size: 10 }]),
      'staged',
    );
    assert.match(failReport, /Repo hygiene \(staged\)/);
    assert.match(failReport, /\[forbidden-evidence-path\] docs\/evidence\/report\.md/);
  });

  it('enforces root allowlist and blocks verification/evidence artifacts inside src/', () => {
    const result = evaluateRepoHygiene(
      [
        { path: 'README.md', size: 100 },
        { path: 'skills-lock.json', size: 100 },
        { path: 'random-dir/notes.md', size: 100 },
        { path: 'apps/playground/src/routes/demo/evidence/capture.png', size: 100 },
        { path: 'apps/playground/src/lib/proto/complexity.json', size: 100 },
        { path: 'apps/playground/src/lib/proto/verification.md', size: 100 },
        { path: 'apps/playground/src/lib/proto/user-review.json', size: 100 },
      ],
      { enforceRootAllowlist: true },
    );

    assert.equal(result.ok, false);
    assert.deepEqual(
      result.violations.map((item) => [item.rule, item.path]),
      [
        ['forbidden-root-entry', 'random-dir/notes.md'],
        ['forbidden-root-entry', 'skills-lock.json'],
        ['forbidden-src-artifact', 'apps/playground/src/lib/proto/complexity.json'],
        ['forbidden-src-artifact', 'apps/playground/src/lib/proto/verification.md'],
        ['forbidden-src-artifact', 'apps/playground/src/routes/demo/evidence/capture.png'],
      ],
    );
  });

  it('parses git ls-files --stage output and skips submodule entries', () => {
    const raw = [
      '100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 0\tsrc/index.ts',
      '160000 bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb 0\tvendor/sub',
      '120000 cccccccccccccccccccccccccccccccccccccccc 0\t.agents/link',
      '',
    ].join('\0');

    const map = parseStageIndex(raw);
    assert.equal(map.size, 2);
    assert.deepEqual(map.get('src/index.ts'), {
      mode: '100644',
      oid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    });
    assert.equal(map.has('vendor/sub'), false);
  });

  it('freezes all remaining legacy *-browser.mjs scripts repo-wide and rejects new ones while allowing *.browser.ts', () => {
    assert.equal(FROZEN_PLAYGROUND_BROWSER_MJS.size, 45);
    assert.equal(FROZEN_PLATFORM_BROWSER_MJS.size, 21);
    assert.equal(FROZEN_ROOT_BROWSER_MJS.size, 1);
    assert.equal(FROZEN_LEGACY_BROWSER_MJS.size, 67);
    const frozenEntries = [...FROZEN_LEGACY_BROWSER_MJS].map((path) => ({ path, size: 128 }));
    const clean = evaluateRepoHygiene(
      [
        ...frozenEntries,
        { path: 'apps/playground/tests/table/new-regression.browser.ts', size: 128 },
        { path: 'apps/platform/tests/workbench/new-workbench.browser.ts', size: 128 },
      ],
      { enforceRootAllowlist: true },
    );
    assert.equal(clean.ok, true);

    const added = evaluateRepoHygiene(
      [
        ...frozenEntries.slice(1),
        { path: 'apps/playground/tests/table/new-legacy-browser.mjs', size: 128 },
        { path: 'apps/platform/tests/workbench/new-platform-browser.mjs', size: 128 },
        { path: 'tests/new-root-browser.mjs', size: 128 },
      ],
      { enforceRootAllowlist: true },
    );
    assert.equal(added.ok, false);
    assert.deepEqual(
      added.violations.map((item) => [item.rule, item.path]),
      [
        ['forbidden-legacy-browser-mjs', 'apps/platform/tests/workbench/new-platform-browser.mjs'],
        ['forbidden-legacy-browser-mjs', 'apps/playground/tests/table/new-legacy-browser.mjs'],
        ['forbidden-legacy-browser-mjs', 'tests/new-root-browser.mjs'],
      ],
    );
    assert.match(
      formatHygieneReport(added, 'tracked'),
      /\[forbidden-legacy-browser-mjs\] apps\/playground\/tests\/table\/new-legacy-browser\.mjs/,
    );
  });
});

describe('checkRepoHygiene git integration', () => {
  it('checks tracked files and skips files deleted from the working tree', () => {
    const dir = initTempGitRepo();
    try {
      mkdirSync(join(dir, 'docs/evidence'), { recursive: true });
      writeFileSync(join(dir, 'docs/evidence/README.md'), '# Evidence\n');
      writeFileSync(join(dir, 'small.txt'), 'ok\n');
      writeFileSync(join(dir, 'removed.txt'), 'temp\n');
      execFileSync('git', ['add', '.'], { cwd: dir });
      execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
      unlinkSync(join(dir, 'removed.txt'));

      const clean = checkRepoHygiene({ cwd: dir, enforceRootAllowlist: false });
      assert.equal(clean.ok, true);
      assert.equal(clean.checkedFiles, 2);

      writeFileSync(join(dir, 'oversize.bin'), Buffer.alloc(MAX_FILE_BYTES + 1, 65));
      writeFileSync(join(dir, 'docs/evidence/note.md'), 'not allowed\n');
      execFileSync('git', ['add', 'oversize.bin', 'docs/evidence/note.md'], { cwd: dir });

      const dirty = checkRepoHygiene({ cwd: dir, enforceRootAllowlist: false });
      assert.equal(dirty.ok, false);
      assert.deepEqual(
        dirty.violations.map((item) => [item.rule, item.path]),
        [
          ['forbidden-evidence-path', 'docs/evidence/note.md'],
          ['max-file-size', 'oversize.bin'],
        ],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('checks staged blob sizes in --staged mode even when working tree differs', () => {
    const dir = initTempGitRepo();
    try {
      writeFileSync(join(dir, 'base.txt'), 'hello\n');
      execFileSync('git', ['add', 'base.txt'], { cwd: dir });
      execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: dir });

      assert.equal(
        checkRepoHygiene({ cwd: dir, staged: true, enforceRootAllowlist: false }).ok,
        true,
      );

      writeFileSync(join(dir, 'blob.bin'), Buffer.alloc(MAX_FILE_BYTES + 10, 66));
      execFileSync('git', ['add', 'blob.bin'], { cwd: dir });
      // Shrink working-tree file after staging; staged blob must still fail.
      writeFileSync(join(dir, 'blob.bin'), 'tiny');

      const stagedResult = checkRepoHygiene({
        cwd: dir,
        staged: true,
        enforceRootAllowlist: false,
      });
      assert.equal(stagedResult.ok, false);
      assert.equal(stagedResult.violations.length, 1);
      assert.equal(stagedResult.violations[0].rule, 'max-file-size');
      assert.equal(stagedResult.violations[0].size, MAX_FILE_BYTES + 10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
