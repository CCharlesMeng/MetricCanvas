import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PURE_LOGIC_MUTATION_CORES = [
  'packages/application-runtime/src/runtime-config.ts',
  'packages/engine/runtime/src/navigate.ts',
];

const PURE_LOGIC_SRC_PREFIXES = [
  'packages/page/src/',
  'packages/data-execution/src/',
  'packages/engine/runtime/src/',
  'packages/engine/data-gateway/src/',
  'packages/application-runtime/src/',
];

/** 归一化源码路径，移除 Windows 反斜杠与前导 ./，匹配仓库相对路径。 */
export function normalizeMutationTarget(filePath) {
  return filePath.replaceAll('\\', '/').trim().replace(/^\.\//, '');
}

/** 判断文件是否属于 L1 纯逻辑核可变异源码。 */
export function isPureLogicMutationTarget(filePath) {
  const normalized = normalizeMutationTarget(filePath);
  if (!normalized.endsWith('.ts') || normalized.endsWith('.d.ts')) {
    return false;
  }
  if (normalized.endsWith('.test.ts') || normalized.endsWith('/index.ts')) {
    return false;
  }
  return PURE_LOGIC_SRC_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

const BOOLEAN_FLAGS = { '--core': 'core', '--dry-run': 'dryRun', '--json': 'json' };
const VALUE_FLAGS = new Set(['--files', '--base', '--min-score']);

function splitFlagToken(argv, index) {
  const token = argv[index];
  const eqIndex = token.indexOf('=');
  const flag = eqIndex === -1 ? token : token.slice(0, eqIndex);
  if (!VALUE_FLAGS.has(flag)) {
    throw new Error(`Unknown option: ${flag}`);
  }
  if (eqIndex !== -1) {
    return { flag, value: token.slice(eqIndex + 1), nextIndex: index };
  }
  const value = argv[index + 1];
  if (value === undefined) {
    throw new Error(`Missing value for ${flag}`);
  }
  return { flag, value, nextIndex: index + 1 };
}

function applyValueOption(options, flag, value) {
  if (flag === '--files') {
    const items = value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    options.files.push(...items);
    return;
  }
  if (flag === '--base') {
    if (!value.trim()) {
      throw new Error('Invalid empty --base');
    }
    options.base = value.trim();
    return;
  }
  if (flag === '--min-score') {
    const trimmed = value.trim();
    const parsed = trimmed ? Number(trimmed) : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      throw new Error(`Invalid --min-score: ${value}`);
    }
    options.minScore = parsed;
    return;
  }
  throw new Error(`Unknown option: ${flag}`);
}

/** 解析命令行参数，支持 --files / --base / --core / --min-score / --dry-run / --json。 */
export function parseMutationAuditArgs(argv) {
  const options = {
    files: [],
    base: null,
    core: false,
    minScore: null,
    dryRun: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      continue;
    }
    const booleanKey = BOOLEAN_FLAGS[arg];
    if (booleanKey) {
      options[booleanKey] = true;
      continue;
    }
    const { flag, value, nextIndex } = splitFlagToken(argv, i);
    i = nextIndex;
    applyValueOption(options, flag, value);
  }
  return options;
}

/** 从 Git diff 读取相对于基线的纯逻辑核改动列表。 */
export function listChangedPureLogicFiles({ repoRoot, baseRef, gitDiff = defaultGitDiff }) {
  const raw = gitDiff(repoRoot, baseRef);
  const selected = [];
  const seen = new Set();
  for (const line of raw.split(/\r?\n/)) {
    const normalized = normalizeMutationTarget(line);
    if (!normalized || !isPureLogicMutationTarget(normalized) || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    selected.push(normalized);
  }
  return selected;
}

function defaultGitDiff(repoRoot, baseRef) {
  let lastError;
  for (const rangeArgs of [[`${baseRef}...HEAD`], [baseRef, 'HEAD']]) {
    try {
      return execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--name-only', '--diff-filter=ACMR', ...rangeArgs],
        {
          cwd: repoRoot,
          encoding: 'utf8',
        },
      );
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** 汇总 Stryker JSON 报告中的变异体统计和变异分。 */
export function summarizeMutationReport(report) {
  let killed = 0;
  let survived = 0;
  let timeout = 0;
  let noCoverage = 0;
  let ignored = 0;
  let compileOrRuntimeError = 0;
  for (const fileResult of Object.values(report?.files ?? {})) {
    for (const mutant of fileResult?.mutants ?? []) {
      if (mutant.status === 'Killed') {
        killed += 1;
      } else if (mutant.status === 'Survived') {
        survived += 1;
      } else if (mutant.status === 'Timeout') {
        timeout += 1;
      } else if (mutant.status === 'NoCoverage') {
        noCoverage += 1;
      } else if (mutant.status === 'Ignored') {
        ignored += 1;
      } else {
        compileOrRuntimeError += 1;
      }
    }
  }
  const detected = killed + timeout;
  const undetected = survived + noCoverage;
  const totalValid = detected + undetected;
  const score = totalValid === 0 ? null : Number(((detected / totalValid) * 100).toFixed(2));
  return {
    killed,
    survived,
    timeout,
    noCoverage,
    ignored,
    compileOrRuntimeError,
    detected,
    totalValid,
    score,
  };
}

function resolveTargetFiles(options, repoRoot, env) {
  if (options.files.length > 0) {
    return [
      ...new Set(options.files.map(normalizeMutationTarget).filter(isPureLogicMutationTarget)),
    ];
  }
  if (options.core) {
    return [...PURE_LOGIC_MUTATION_CORES];
  }
  const baseRef = options.base ?? env.METRICCANVAS_MUTATION_BASE ?? 'origin/main';
  return listChangedPureLogicFiles({ repoRoot, baseRef });
}

function ensurePlaygroundSvelteKit(repoRoot) {
  const tsconfigPath = resolve(repoRoot, 'apps/playground/.svelte-kit/tsconfig.json');
  if (existsSync(tsconfigPath)) {
    return;
  }
  execFileSync('pnpm', ['--filter', 'playground', 'exec', 'svelte-kit', 'sync'], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}

function assertMinScore(minScore, summary) {
  if (minScore === null) {
    return;
  }
  if (summary.score === null) {
    throw new Error(
      `No valid mutants measured (compileOrRuntimeError=${summary.compileOrRuntimeError}); cannot satisfy --min-score ${minScore}%`,
    );
  }
  if (summary.score < minScore) {
    throw new Error(`Mutation score ${summary.score}% is below threshold ${minScore}%`);
  }
}

/** 执行增量 Stryker 审计并返回结构化摘要；支持 --dry-run 以便单测。 */
export function runMutationAudit(
  argvOrOptions,
  { repoRoot = process.cwd(), env = process.env } = {},
) {
  const options = Array.isArray(argvOrOptions)
    ? parseMutationAuditArgs(argvOrOptions)
    : argvOrOptions;
  const targets = resolveTargetFiles(options, repoRoot, env);
  const configPath = 'tools/scripts/stryker.config.mjs';
  const reportPath = resolve(repoRoot, '.scratch/stryker/mutation-report.json');
  if (targets.length === 0) {
    return { status: 'skipped-empty-diff', targets: [], configPath, strykerArgs: [] };
  }
  const strykerArgs = ['stryker', 'run', configPath, '--mutate', targets.join(',')];
  if (options.dryRun) {
    return { status: 'dry-run', targets, configPath, strykerArgs };
  }
  mkdirSync(dirname(reportPath), { recursive: true });
  rmSync(reportPath, { force: true });
  ensurePlaygroundSvelteKit(repoRoot);
  const res = spawnSync(resolve(repoRoot, 'node_modules/.bin/stryker'), strykerArgs.slice(1), {
    cwd: repoRoot,
    stdio: 'inherit',
    env,
  });
  if (res.status !== 0) {
    throw new Error(`Stryker failed with exit code ${res.status ?? 'signal'}`);
  }
  const summary = existsSync(reportPath)
    ? summarizeMutationReport(JSON.parse(readFileSync(reportPath, 'utf8')))
    : summarizeMutationReport({});
  assertMinScore(options.minScore, summary);
  return {
    status: 'passed',
    targets,
    configPath,
    strykerArgs,
    summary,
  };
}

function main() {
  const options = parseMutationAuditArgs(process.argv.slice(2));
  const result = runMutationAudit(options);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.status === 'skipped-empty-diff') {
    process.stdout.write('[mutation:audit] no changed pure-logic files; skipped.\n');
  } else if (result.status === 'dry-run') {
    process.stdout.write(
      `[mutation:audit] dry-run targets (${result.targets.length}): ${result.targets.join(', ')}\n`,
    );
  } else {
    const { score, killed, timeout, survived, noCoverage } = result.summary;
    process.stdout.write(
      `[mutation:audit] targets=${result.targets.length} score=${score ?? 'n/a'}% ` +
        `killed=${killed} timeout=${timeout} survived=${survived} noCoverage=${noCoverage}\n`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `[mutation:audit] ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
