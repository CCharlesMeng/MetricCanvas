#!/usr/bin/env node
/**
 * MetricCanvas 统一校验入口。
 *
 *   pnpm verify                                # 默认等同 --fast（本地 30 秒快检）
 *   pnpm verify:fast                           # 同上
 *   pnpm verify <check> [check2...]            # 运行指定校验项
 *   pnpm verify --only docs,hygiene            # 逗号分隔指定校验项
 *   pnpm verify compatibility -- --svelte=current --source-checks=ci
 *   pnpm verify --list                         # 列出全部可用校验项
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NODE = process.execPath;

const nodeCmd = (...args) => ({ command: NODE, args });
const tsxCmd = (...args) => ({ command: NODE, args: ['--import', 'tsx', ...args] });
const binCmd = (relBin, ...args) => ({ command: NODE, args: [relBin, ...args] });
const pnpmCmd = (...args) =>
  process.env.npm_execpath
    ? { command: NODE, args: [process.env.npm_execpath, ...args] }
    : { command: 'pnpm', args };

export const FAST_CHECKS = [
  'lint',
  'format',
  'hygiene',
  'architecture',
  'docs',
  'public-api',
  'test-governance',
  'governance',
  'i18n-literals',
  'floor',
];

export const CHECKS = {
  lint: {
    summary: 'ESLint 静态检查与 R10 增量硬门禁',
    steps: [
      binCmd(
        'node_modules/eslint/bin/eslint.js',
        '--cache',
        '--cache-location',
        'node_modules/.cache/eslint/.eslintcache',
        '.',
      ),
      nodeCmd('tools/scripts/check-coding-standard.mjs', '--base', 'HEAD'),
    ],
  },
  hygiene: {
    summary: '仓库卫生（单文件体积上限与证据目录红线）',
    steps: [
      nodeCmd('--test', 'tools/scripts/check-repo-hygiene.test.mjs'),
      nodeCmd('tools/scripts/check-repo-hygiene.mjs'),
    ],
  },
  architecture: {
    summary: '依赖边界单向棘轮（0 循环 / 0 跨层 / 0 深路径）',
    steps: [
      nodeCmd('--test', 'tools/architecture/ratchet.test.mjs'),
      nodeCmd('tools/architecture/check.mjs'),
    ],
  },
  docs: {
    summary: '文档术语、协议版本、外链与命令一致性',
    steps: [
      nodeCmd('--test', 'tools/scripts/check-docs-consistency.test.mjs'),
      nodeCmd('tools/scripts/check-docs-consistency.mjs'),
    ],
  },
  'public-api': {
    summary: '公开 API 表面快照检查',
    steps: [tsxCmd('tools/scripts/check-public-api.ts')],
  },
  'test-governance': {
    summary: '测试治理门禁（T1–T7）与防篡改审计',
    steps: [
      nodeCmd(
        '--test',
        'tools/scripts/check-test-governance.test.mjs',
        'tools/scripts/audit-test-health.test.mjs',
        'tools/scripts/run-mutation-audit.test.mjs',
        'tools/scripts/select-pr-browser-targets.test.mjs',
      ),
      nodeCmd('tools/scripts/check-test-governance.mjs'),
    ],
  },
  governance: {
    summary: '创作治理与 Phase 0 试点闭环检查',
    steps: [
      nodeCmd(
        '--test',
        'tools/authoring-governance/check-governance.test.mjs',
        'tools/authoring-governance/check-pilot.test.mjs',
      ),
      nodeCmd('tools/authoring-governance/check-governance.mjs'),
    ],
  },
  'i18n-literals': {
    summary: '硬编码中文单向棘轮检查',
    steps: [
      nodeCmd('--test', 'tools/scripts/check-i18n-literals.test.mjs'),
      nodeCmd('tools/scripts/check-i18n-literals.mjs'),
    ],
  },
  floor: {
    summary: 'Diff 级防降标守卫与脱敏凭据扫描',
    steps: [
      nodeCmd('--test', 'tools/scripts/check-diff-floor.test.mjs'),
      nodeCmd('tools/scripts/check-diff-floor.mjs'),
    ],
  },
  'coding-standard': {
    summary: 'R10 硬门禁单测及相对 origin/main 增量检查',
    steps: [
      nodeCmd('--test', 'tools/scripts/check-coding-standard.test.mjs'),
      nodeCmd('tools/scripts/check-coding-standard.mjs', '--base', 'origin/main', '--merge-base'),
    ],
  },
  format: {
    summary: 'Prettier 变更文件格式检查',
    steps: [
      nodeCmd('--test', 'tools/scripts/check-format-changed.test.mjs'),
      nodeCmd('tools/scripts/check-format-changed.mjs', '--base', 'origin/main'),
    ],
  },
  'inspector-coverage': {
    summary: '侧边检查器覆盖率单向棘轮检查',
    steps: [
      tsxCmd('--test', 'tools/scripts/check-inspector-coverage.test.mjs'),
      tsxCmd('tools/scripts/check-inspector-coverage.mjs'),
    ],
  },
  complexity: {
    summary: '圈复杂度单向棘轮检查（selfCC / subtreeCC / 均值）',
    steps: [
      nodeCmd(
        '--test',
        'tools/scripts/resolve-python.test.mjs',
        'tools/scripts/measure-ts-complexity.test.mjs',
        'tools/scripts/audit-code-complexity.test.mjs',
      ),
      nodeCmd('tools/scripts/audit-code-complexity.mjs', '--check'),
    ],
  },
  coverage: {
    summary: '全仓测试覆盖率棘轮检查',
    steps: [
      nodeCmd('--test', 'tools/scripts/check-coverage-ratchet.test.mjs'),
      pnpmCmd('--filter', 'playground', 'exec', 'svelte-kit', 'sync'),
      binCmd(
        'node_modules/vitest/vitest.mjs',
        'run',
        '--maxWorkers=2',
        '--testTimeout=15000',
        '--coverage',
        '--exclude',
        'tests/authoring-export-isolation.test.ts',
        '--exclude',
        'tests/authoring-temporal-evaluation.test.ts',
        '--exclude',
        'tests/skill-release.test.ts',
      ),
      nodeCmd('tools/scripts/check-coverage-ratchet.mjs'),
    ],
  },
  mutation: {
    summary: 'Stryker 增量变异审计（透传 --core 等参数）',
    steps: [nodeCmd('tools/scripts/run-mutation-audit.mjs')],
  },
  packages: {
    summary: '工作区库包导出与打包产物校验',
    steps: [tsxCmd('tools/package-build/check.ts')],
  },
  compatibility: {
    summary: 'Svelte 兼容性校验（透传 --svelte=... 等参数）',
    steps: [nodeCmd('tools/package-build/compatibility.mjs')],
  },
  authoring: {
    summary: '单次物化并校验创作契约与镜像指纹锁（Layer 1 + Layer 2）',
    steps: [tsxCmd('tools/scripts/export-authoring-contracts.ts', '--verify-all', '--no-cache')],
  },
  'authoring-contracts': {
    summary: '校验创作契约与镜像指纹锁无漂移（不写盘）',
    steps: [tsxCmd('tools/scripts/export-authoring-contracts.ts', '--check', '--no-cache')],
  },
  'design-facts': {
    summary: '校验设计事实产物与设计稿一致',
    steps: [tsxCmd('tools/design-facts/src/cli.ts', '--check')],
  },
  'adr-index': {
    summary: '校验 ADR 索引与主题速查表',
    steps: [{ command: 'python3', args: ['tools/scripts/adr-index.py', '--check'] }],
  },
  skills: {
    summary: '校验 Skill 工具类型及 local-authoring / repair 回归',
    steps: [
      binCmd('node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tools/tsconfig.skills.json'),
      binCmd(
        'node_modules/vitest/vitest.mjs',
        'run',
        'tests/repair-page-metadata.test.ts',
        'tests/skill-release.test.ts',
      ),
      pnpmCmd('--filter', 'playground', 'exec', 'svelte-kit', 'sync'),
      binCmd(
        'node_modules/vitest/vitest.mjs',
        'run',
        'tests/local-authoring',
        'tests/page-reference.test.ts',
        'tests/authoring-export-isolation.test.ts',
      ),
    ],
  },
};

function splitArgv(argv) {
  const sep = argv.indexOf('--');
  if (sep === -1) {
    return { own: argv, passthrough: [] };
  }
  return { own: argv.slice(0, sep), passthrough: argv.slice(sep + 1) };
}

function validateSelection(selected, fast, extra) {
  if (fast && selected.length > 0) {
    throw new Error('--fast 不能与显式校验项同时使用');
  }
  const names = selected.length > 0 ? selected : FAST_CHECKS;
  for (const name of names) {
    if (!Object.hasOwn(CHECKS, name)) {
      throw new Error(`未知校验项 "${name}"；可用项：${Object.keys(CHECKS).join(', ')}`);
    }
  }
  if (extra.length > 0 && names.length !== 1) {
    throw new Error('透传额外参数仅支持单个校验项，例如：pnpm verify mutation -- --core');
  }
  return names;
}

export function parseVerifyArgs(argv) {
  const { own, passthrough } = splitArgv(argv);
  const selected = [];
  const extra = [...passthrough];
  let list = false;
  let fast = false;

  for (let i = 0; i < own.length; i++) {
    const arg = own[i];
    if (arg === '--list' || arg === '-l') {
      list = true;
    } else if (arg === '--fast') {
      fast = true;
    } else if (arg === '--only') {
      const value = own[++i];
      if (!value) {
        throw new Error('--only 需要指定至少一个校验项（用逗号分隔）');
      }
      selected.push(...value.split(',').filter(Boolean));
    } else if (arg.startsWith('--only=')) {
      selected.push(...arg.slice('--only='.length).split(',').filter(Boolean));
    } else if (arg.startsWith('-')) {
      if (selected.length !== 1) {
        throw new Error(`未知参数 ${arg}；使用 pnpm verify --list 查看可用校验项`);
      }
      extra.push(...own.slice(i));
      break;
    } else {
      selected.push(arg);
    }
  }

  return { list, names: validateSelection(selected, fast, extra), extra };
}

export function buildVerifyPlan({ names, extra = [] }) {
  const plan = [];
  for (const name of names) {
    const def = CHECKS[name];
    def.steps.forEach((step, idx) => {
      const isLast = idx === def.steps.length - 1;
      plan.push({
        name,
        command: step.command,
        args: isLast && extra.length > 0 ? [...step.args, ...extra] : [...step.args],
      });
    });
  }
  return plan;
}

export function runVerify(argv, options = {}) {
  const parsed = parseVerifyArgs(argv);
  if (parsed.list) {
    const fastSet = new Set(FAST_CHECKS);
    for (const [name, def] of Object.entries(CHECKS)) {
      const tag = fastSet.has(name) ? '[fast]' : '      ';
      process.stdout.write(`${tag} ${name.padEnd(20)} ${def.summary}\n`);
    }
    return { ok: true, listed: true };
  }
  const cwd = options.cwd ?? defaultRoot;
  const runCommand =
    options.runCommand ??
    ((command, args, runCwd) => {
      execFileSync(command, args, { cwd: runCwd, stdio: 'inherit' });
    });
  const plan = buildVerifyPlan(parsed);
  let lastCheck = '';
  for (const step of plan) {
    if (step.name !== lastCheck) {
      process.stdout.write(`[verify] ${step.name}...\n`);
      lastCheck = step.name;
    }
    runCommand(step.command, step.args, cwd);
  }
  return { ok: true, checks: parsed.names };
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  try {
    runVerify(process.argv.slice(2));
  } catch (error) {
    if (typeof error?.status === 'number') {
      process.exitCode = error.status;
    } else {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}
