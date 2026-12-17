import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vitestConfig from '../../vitest.config.ts';

export const COVERAGE_SUMMARY_PATH = 'coverage/coverage-summary.json';
export const COVERAGE_RATCHET_PATH = 'tools/scripts/coverage-ratchet.json';

const PACKAGE_PREFIXES = [
  'packages/engine/runtime-ui/',
  'packages/engine/runtime/',
  'packages/engine/widgets/',
  'packages/engine/data-gateway/',
  'packages/page/',
  'packages/data-execution/',
  'packages/ui/',
  'packages/metric-canvas/',
  'packages/embed/',
  'packages/application-runtime/',
  'apps/platform/',
  'apps/playground/',
];

function normalizePath(filePath) {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

function sourcePath(filePath, cwd) {
  return normalizePath(relative(cwd, resolve(cwd, normalizePath(filePath))));
}

export function resolvePackageBucket(filePath, cwd) {
  const rel = sourcePath(filePath, cwd);
  for (const prefix of PACKAGE_PREFIXES) {
    if (rel.startsWith(prefix)) {
      return prefix.slice(0, -1);
    }
  }
  return null;
}

// Check individual V8 rows before aggregating. An omitted source can look like an improvement.
function fileViolations(summary, cwd) {
  const { include, exclude } = vitestConfig.test.coverage;
  const expected = new Set(globSync(include, { cwd, exclude }).map(normalizePath));
  const seen = new Set();
  const issues = [];
  for (const [key, metrics] of Object.entries(summary)) {
    if (key === 'total') {
      continue;
    }
    const file = sourcePath(key, cwd);
    const rule = sourceIssue(file, metrics, expected, seen, cwd);
    if (rule) {
      issues.push({ rule, file });
    }
    seen.add(file);
  }
  // The package check reports empty-report without repeating the entire source list.
  if (seen.size === 0) {
    return issues;
  }
  for (const file of expected) {
    if (!seen.has(file)) {
      issues.push({ rule: 'missing-file', file });
    }
  }
  return issues;
}

function sourceIssue(file, metrics, expected, seen, cwd) {
  if (seen.has(file)) {
    return 'duplicate-file';
  }
  if (!expected.has(file)) {
    return 'unexpected-file';
  }
  if (!resolvePackageBucket(file, cwd)) {
    return 'unregistered-package';
  }
  const { total, covered } = metrics?.branches ?? {};
  if (!validBranches(total, covered)) {
    return 'invalid-metrics';
  }
  return undefined;
}

function validBranches(total, covered) {
  return (
    Number.isSafeInteger(total) && Number.isSafeInteger(covered) && covered >= 0 && covered <= total
  );
}

export function aggregatePackageCoverage(summaryJson, cwd = process.cwd()) {
  const buckets = new Map();
  for (const [key, metrics] of Object.entries(summaryJson)) {
    if (key === 'total' || !metrics?.branches) {
      continue;
    }
    const bucket = resolvePackageBucket(key, cwd);
    if (!bucket) {
      continue;
    }
    const cur = buckets.get(bucket) ?? {
      totalBranches: 0,
      coveredBranches: 0,
      totalStatements: 0,
      coveredStatements: 0,
    };
    cur.totalBranches += metrics.branches.total ?? 0;
    cur.coveredBranches += metrics.branches.covered ?? 0;
    cur.totalStatements += metrics.statements?.total ?? 0;
    cur.coveredStatements += metrics.statements?.covered ?? 0;
    buckets.set(bucket, cur);
  }
  const result = {};
  for (const name of [...buckets.keys()].sort()) {
    const item = buckets.get(name);
    const uncoveredBranches = item.totalBranches - item.coveredBranches;
    const branchPct =
      item.totalBranches > 0
        ? Number(((item.coveredBranches / item.totalBranches) * 100).toFixed(2))
        : 100;
    result[name] = {
      totalBranches: item.totalBranches,
      coveredBranches: item.coveredBranches,
      uncoveredBranches,
      branchPct,
    };
  }
  return result;
}

// 无逻辑的纯转出包：分支总数为 0 属预期，须在此或台账 zeroBranchReason 显式解释，否则按零分母失败。
function hasExplanation(text) {
  return typeof text === 'string' && text.trim().length > 0;
}

function isValidMetrics(m) {
  const { totalBranches: t, coveredBranches: c, uncoveredBranches: u } = m ?? {};
  return validBranches(t, c) && u === t - c;
}

function checkPackage(pkg, metrics, entry) {
  if (!isValidMetrics(metrics)) {
    return { violation: { pkg, rule: 'invalid-metrics', actual: null, allowed: null } };
  }
  const allowed = entry?.maxUncoveredBranches;
  if (!Number.isSafeInteger(allowed) || allowed < 0) {
    return {
      violation: {
        pkg,
        rule: 'unregistered-package',
        actual: metrics.uncoveredBranches,
        allowed: null,
      },
    };
  }
  if (metrics.totalBranches === 0 && !hasExplanation(entry.zeroBranchReason)) {
    return { violation: { pkg, rule: 'zero-denominator', actual: 0, allowed } };
  }
  if (metrics.uncoveredBranches > allowed) {
    return {
      violation: {
        pkg,
        rule: 'uncovered-branches-increased',
        actual: metrics.uncoveredBranches,
        allowed,
      },
    };
  }
  if (metrics.uncoveredBranches < allowed) {
    return { tightening: { pkg, previous: allowed, actual: metrics.uncoveredBranches } };
  }
  return {};
}

export function evaluateCoverageRatchet(actualByPackage, ratchet) {
  const baseline = ratchet?.packages ?? {};
  const actual = actualByPackage ?? {};
  const violations = [];
  const tightenings = [];
  if (Object.keys(actual).length === 0) {
    violations.push({ pkg: '(report)', rule: 'empty-report', actual: 0, allowed: null });
  }
  if (Object.keys(baseline).length === 0) {
    violations.push({ pkg: '(ledger)', rule: 'empty-ledger', actual: null, allowed: null });
  }
  for (const pkg of Object.keys(baseline)) {
    if (!Object.hasOwn(actual, pkg)) {
      violations.push({
        pkg,
        rule: 'missing-package',
        actual: null,
        allowed: baseline[pkg]?.maxUncoveredBranches ?? null,
      });
    }
  }
  for (const [pkg, metrics] of Object.entries(actual)) {
    const { violation, tightening } = checkPackage(pkg, metrics, baseline[pkg]);
    if (violation) {
      violations.push(violation);
    }
    if (tightening) {
      tightenings.push(tightening);
    }
  }
  return { ok: violations.length === 0, violations, tightenings };
}

// 仅允许收紧：存在任何违规（含放宽、漏包、空报告）即拒绝写入，保留既有台账条目。
export function planBaselineWrite(actualByPackage, ratchet) {
  const result = evaluateCoverageRatchet(actualByPackage, ratchet);
  if (!result.ok) {
    return { ok: false, violations: result.violations };
  }
  const existing = ratchet.packages;
  const packages = Object.fromEntries(
    Object.entries(actualByPackage).map(([pkg, m]) => [
      pkg,
      {
        ...existing[pkg],
        maxUncoveredBranches: m.uncoveredBranches,
        totalBranches: m.totalBranches,
        branchPct: m.branchPct,
      },
    ]),
  );
  return { ok: true, packages };
}

function reportViolations(violations) {
  for (const v of violations) {
    if (v.file !== undefined) {
      process.stderr.write(`  - [${v.rule}] ${v.file}\n`);
      continue;
    }
    process.stderr.write(
      `  - [${v.rule}] ${v.pkg}: actual uncovered branches=${v.actual}, allowed=${v.allowed}\n`,
    );
  }
  process.exitCode = 1;
}

function writeBaseline(actual, ratchetPath) {
  const plan = planBaselineWrite(actual, JSON.parse(readFileSync(ratchetPath, 'utf8')));
  if (!plan.ok) {
    process.stderr.write('Refusing to write baseline: ledger may only tighten.\n');
    reportViolations(plan.violations);
    return;
  }
  const payload = {
    format: 'metriccanvas-coverage-ratchet/1',
    updatedAt: new Date().toISOString(),
    packages: plan.packages,
  };
  writeFileSync(ratchetPath, `${JSON.stringify(payload, null, 2)}\n`);
  process.stdout.write(`Wrote ${COVERAGE_RATCHET_PATH} for ${Object.keys(actual).length} packages.\n`);
}

function readSummary(path) {
  try {
    const summary = JSON.parse(readFileSync(path, 'utf8'));
    if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
      return summary;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }
  reportViolations([{ rule: 'invalid-report', file: COVERAGE_SUMMARY_PATH }]);
  return undefined;
}

function main(argv = process.argv.slice(2)) {
  const cwd = process.cwd();
  const summaryPath = resolve(cwd, COVERAGE_SUMMARY_PATH);
  if (!existsSync(summaryPath)) {
    process.stderr.write(`Missing ${COVERAGE_SUMMARY_PATH}; run vitest with --coverage first.\n`);
    process.exitCode = 1;
    return;
  }
  const summary = readSummary(summaryPath);
  if (!summary) {
    return;
  }
  const issues = fileViolations(summary, cwd);
  const actual = aggregatePackageCoverage(summary, cwd);
  const ratchetPath = resolve(cwd, COVERAGE_RATCHET_PATH);
  if (!issues.length && argv.includes('--write-baseline')) {
    writeBaseline(actual, ratchetPath);
    return;
  }
  const result = evaluateCoverageRatchet(actual, JSON.parse(readFileSync(ratchetPath, 'utf8')));
  const violations = [...issues, ...result.violations];
  process.stdout.write(
    `Coverage ratchet: checked ${Object.keys(actual).length} packages, ${violations.length} violation(s).\n`,
  );
  if (violations.length) {
    reportViolations(violations);
    return;
  }
  for (const item of result.tightenings) {
    process.stdout.write(
      `  [TIGHTEN] ${item.pkg}: uncovered branches improved ${item.previous} -> ${item.actual} (run with --write-baseline to lock)\n`,
    );
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
