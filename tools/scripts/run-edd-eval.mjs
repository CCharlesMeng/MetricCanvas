#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseWorktreeRoots, resolveMetricCanvasPython } from './resolve-python.mjs';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const EDD_UNIT_TEST_FILES = [
  'metriccanvas-authoring/test-harness/tests/test_edd_quality_checkers.py',
  'metriccanvas-authoring/test-harness/tests/test_model_eval_harness.py',
  'metriccanvas-authoring/test-harness/tests/test_report_ledger.py',
  'metriccanvas-authoring/test-harness/tests/test_attribution_operators.py',
  'metriccanvas-authoring/test-harness/tests/test_mc6_knowledge_and_flywheel.py',
  'metriccanvas-authoring/test-harness/tests/test_skill_contract.py',
  'metriccanvas-authoring/test-harness/tests/test_bundle_skills.py',
];

function timestampTag(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function buildPythonEnv(root) {
  const pythonPaths = [
    join(root, 'metriccanvas-authoring/tool'),
    join(root, 'metriccanvas-authoring/test-harness'),
    join(root, 'metriccanvas-authoring/test-harness/tests'),
  ];
  const existing = process.env.PYTHONPATH ? [process.env.PYTHONPATH] : [];
  return {
    ...process.env,
    PYTHONDONTWRITEBYTECODE: '1',
    FASTMCP_CHECK_FOR_UPDATES: 'off',
    PYTHONPATH: [...pythonPaths, ...existing].join(process.platform === 'win32' ? ';' : ':'),
  };
}

function ensureWorktreeEnvFile(root) {
  const localEnv = join(root, 'apps/platform/.env');
  if (existsSync(localEnv)) {
    return localEnv;
  }
  try {
    const out = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const wt of parseWorktreeRoots(out)) {
      const candidate = join(wt, 'apps/platform/.env');
      if (existsSync(candidate)) {
        symlinkSync(candidate, localEnv);
        return localEnv;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function parseEddArgs(argv) {
  const mode = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'check';
  const rest = argv[0] === mode ? argv.slice(1) : argv;
  const options = {
    mode,
    tier: 'smoke',
    repeats: null,
    updateBaseline: false,
    cases: [],
  };
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token === '--tier' && rest[i + 1]) {
      options.tier = rest[++i];
      continue;
    }
    if (token === '--repeats' && rest[i + 1]) {
      options.repeats = Number.parseInt(rest[++i], 10);
      continue;
    }
    if (token === '--update-baseline') {
      options.updateBaseline = true;
      continue;
    }
    if (token === '--cases') {
      while (rest[i + 1] && !rest[i + 1].startsWith('--')) {
        options.cases.push(rest[++i]);
      }
    }
  }
  return options;
}

function formatScorecardSummary(reportPath) {
  if (!existsSync(reportPath)) {
    return null;
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const card = report.eddScorecard;
  if (!card) {
    return null;
  }
  const dims = card.dimensions;
  const byLayout = card.byLayout ?? {};
  const layoutParts = ['report', 'dashboard']
    .filter((key) => byLayout[key] && byLayout[key].passAt1 !== null)
    .map(
      (key) =>
        `${key}=${byLayout[key].passedRuns}/${byLayout[key].totalRuns}(${(byLayout[key].passAt1 * 100).toFixed(1)}%)`,
    );
  const activeFailures = Object.entries(card.failureTaxonomy ?? {})
    .filter(([, count]) => count > 0)
    .map(([tag, count]) => `${tag}:${count}`);
  const passAt1 = (card.passMetrics.passAt1 * 100).toFixed(1);
  const passAllK = (card.passMetrics.passAllK * 100).toFixed(1);
  const summaryLine =
    `[EDD Summary] model=${report.model} tier=${report.tier} maturity=${card.maturityLevel}` +
    ` pass@1=${passAt1}% pass^${card.passMetrics.repeats}=${passAllK}%`;
  const dimensionLine =
    `  dimensions: analysis=${dims.analysisAndInsights.scorePercent}%` +
    ` | visual=${dims.visualizationPresentation.scorePercent}%` +
    ` | stability=${dims.stabilityRobustness.scorePercent}%`;
  return [
    summaryLine,
    dimensionLine,
    `  layouts: ${layoutParts.length ? layoutParts.join(', ') : 'n/a'}`,
    `  failures: ${activeFailures.length ? activeFailures.join(', ') : 'none'}`,
    `  report: ${reportPath}`,
  ].join('\n');
}

function runCheck(root, python) {
  const env = buildPythonEnv(root);
  execFileSync(python, [join(root, 'metriccanvas-authoring/scripts/check_bundle.py')], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  execFileSync(python, ['-m', 'unittest', ...EDD_UNIT_TEST_FILES], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
}

export function canUpdateBaseline(report, previous, options, status) {
  if (!options.updateBaseline || status !== 0 || options.cases.length) {
    return false;
  }
  if (!report?.passed || !report.model || !report.cases?.length) {
    return false;
  }
  if (report.notRun?.length || report.tier !== options.tier) {
    return false;
  }
  if (report.cases.some((item) => !item.passed)) {
    return false;
  }
  if (!previous) {
    return true;
  }
  const ids = (r) => JSON.stringify(r.cases?.map((item) => item.id).sort());
  return (
    previous.model === report.model &&
    previous.tier === report.tier &&
    previous.repeats === report.repeats &&
    ids(previous) === ids(report)
  );
}

function runEval(root, python, options) {
  const isReal = options.mode === 'real';
  if (isReal && !ensureWorktreeEnvFile(root)) {
    throw new Error('Missing apps/platform/.env for real model evaluation.');
  }
  const evalRoot = join(root, '.scratch/edd-evals');
  mkdirSync(evalRoot, { recursive: true });
  const baselineName = isReal
    ? `baseline-real-${options.tier}.json`
    : `baseline-scripted-${options.tier}.json`;
  const baselinePath = join(evalRoot, baselineName);
  const outDir = join(
    evalRoot,
    `${isReal ? 'real' : 'scripted'}-${options.tier}-${timestampTag()}`,
  );
  const repeats = options.repeats ?? (isReal ? 1 : 2);
  const args = [
    join(root, 'metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py'),
    '--tier',
    options.tier,
    '--repeats',
    String(repeats),
    '--output',
    outDir,
  ];
  if (!isReal) {
    args.push('--scripted');
  }
  if (options.cases.length > 0) {
    args.push('--cases', ...options.cases);
  }
  if (existsSync(baselinePath)) {
    args.push('--compare', baselinePath);
  }

  const run = spawnSync(python, args, {
    cwd: root,
    env: buildPythonEnv(root),
    stdio: 'inherit',
  });
  const reportPath = join(outDir, 'report.json');
  const summary = formatScorecardSummary(reportPath);
  if (summary) {
    process.stdout.write(`\n${summary}\n`);
  }
  const previous = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null;
  const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null;
  if (canUpdateBaseline(report, previous, options, run.status)) {
    copyFileSync(reportPath, baselinePath);
    process.stdout.write(`[EDD Baseline] Saved ${baselinePath}\n`);
  }
  process.exitCode = run.status ?? 1;
}

function main(argv = process.argv.slice(2)) {
  const options = parseEddArgs(argv);
  const python = resolveMetricCanvasPython(defaultRoot);
  if (options.mode === 'check') {
    runCheck(defaultRoot, python);
    return;
  }
  if (options.mode === 'eval' || options.mode === 'real') {
    runEval(defaultRoot, python, options);
    return;
  }
  throw new Error(`Unsupported EDD mode: ${options.mode}. Use check, eval, or real.`);
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
