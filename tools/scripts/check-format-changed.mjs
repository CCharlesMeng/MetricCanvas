#!/usr/bin/env node
/**
 * 增量 Prettier 格式检查器（兼容主工作区、git worktree 与 PR CI 浅克隆）。
 *
 *   node tools/scripts/check-format-changed.mjs [--base <ref>] [--write]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FORMATTED_EXT = /\.(?:[cm]?[jt]s|json|svelte)$/;

export function parseFormatArgs(argv) {
  let base = 'origin/main';
  let write = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('--base 需要提供 Git 引用');
      }
      base = value;
    } else if (arg === '--write') {
      write = true;
    } else {
      throw new Error(`未知参数 ${arg}`);
    }
  }
  return { base, write };
}

function gitLines(args, cwd) {
  const out = execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

export function collectChangedFiles(base, cwd = ROOT) {
  const files = new Set();
  let diffBase = base;
  try {
    diffBase = execFileSync('git', ['merge-base', base, 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  } catch {
    diffBase = base;
  }
  for (const f of gitLines(['diff', '-z', '--name-only', '--diff-filter=ACMR', diffBase], cwd)) {
    files.add(f);
  }
  for (const f of gitLines(['ls-files', '-z', '--others', '--exclude-standard'], cwd)) {
    files.add(f);
  }
  return [...files]
    .filter((file) => FORMATTED_EXT.test(file) && existsSync(resolve(cwd, file)))
    .sort();
}

export function runFormatChanged(argv, cwd = ROOT) {
  const { base, write } = parseFormatArgs(argv);
  const files = collectChangedFiles(base, cwd);
  if (files.length === 0) {
    return 0;
  }
  const prettierBin = resolve(cwd, 'node_modules/prettier/bin/prettier.cjs');
  const ignorePath = resolve(cwd, '.prettierignore');
  const args = [
    write ? '--write' : '--check',
    '--ignore-unknown',
    ...(existsSync(ignorePath) ? ['--ignore-path', ignorePath] : []),
    ...files,
  ];
  const res = spawnSync(process.execPath, [prettierBin, ...args], { cwd, stdio: 'inherit' });
  return res.status ?? 1;
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  try {
    process.exitCode = runFormatChanged(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
