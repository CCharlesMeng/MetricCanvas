import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectChangedFiles, parseFormatArgs } from './check-format-changed.mjs';

test('parseFormatArgs 解析默认参数与 --base / --write', () => {
  assert.deepEqual(parseFormatArgs([]), { base: 'origin/main', write: false });
  assert.deepEqual(parseFormatArgs(['--base', 'HEAD', '--write']), { base: 'HEAD', write: true });
  assert.throws(() => parseFormatArgs(['--base']), /--base 需要提供/);
  assert.throws(() => parseFormatArgs(['--unknown']), /未知参数/);
});

test('collectChangedFiles 精确收集已修改与新增的 JS/TS/JSON/Svelte 文件', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'format-changed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  writeFileSync(join(dir, 'base.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'doc.md'), '# title\n');
  git('add', '.');
  git('commit', '-m', 'init');

  writeFileSync(join(dir, 'base.ts'), 'export const a = 2;\n');
  writeFileSync(join(dir, 'added.mjs'), 'export const b = 1;\n');
  writeFileSync(join(dir, 'Comp.svelte'), '<script>export let x = 1;</script>\n');
  writeFileSync(join(dir, 'doc.md'), '# updated\n');

  assert.deepEqual(collectChangedFiles('HEAD', dir), ['Comp.svelte', 'added.mjs', 'base.ts']);
});
