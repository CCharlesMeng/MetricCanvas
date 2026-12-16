import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** Standalone validation is complete; CI delegates source tests/types to its required jobs. */
export function sourceCheckCommands(mode, context) {
  assert(['full', 'ci'].includes(mode), 'source-checks must be full or ci');
  if (mode === 'full') {
    return ['test', 'check', 'build'];
  }
  assert(
    context.githubActions === 'true' && ['true', '1'].includes(context.ci),
    'source-checks=ci requires GitHub Actions',
  );
  assert(
    /^[a-f0-9]{40}$/.test(context.headSha) && context.githubSha === context.headSha,
    'CI source checks must use the checked-out GitHub SHA',
  );
  assert(
    /^[a-f0-9]{40}$/.test(context.sourceTree ?? '') && context.sourceTree === context.headTree,
    'CI source checks must use the checked-out source tree',
  );
  return ['build'];
}

/** 发布回执读取真实 HEAD 与改动状态。保留归档树内容，索引单独对应来源提交。 */
export function prepareSourceHistory(root, directory, commit) {
  assert(/^[a-f0-9]{40}$/.test(commit), 'Expected a full source commit');
  // 独立对象库及索引，不复用工作树，也不保留指向原仓的远端。
  const gitDir = join(directory, '.git');
  mkdirSync(gitDir);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  const git = (...args) => execFileSync('git', args, { cwd: directory, env });
  git('init', '--quiet');
  git('fetch', '--quiet', '--depth=1', '--no-tags', '--no-recurse-submodules', root, commit);
  git('update-ref', '--no-deref', 'HEAD', commit);
  git('read-tree', 'HEAD');
}
