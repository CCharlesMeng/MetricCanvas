import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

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

export function resolvePackageBucket(filePath, cwd) {
  const rel = normalizePath(filePath.startsWith(cwd) ? relative(cwd, filePath) : filePath);
  for (const prefix of PACKAGE_PREFIXES) {
    if (rel.startsWith(prefix)) return prefix.slice(0, -1);
  }
  return null;
}

export function aggregatePackageCoverage(summaryJson, cwd = process.cwd()) {
  const buckets = new Map();
  for (const [key, metrics] of Object.entries(summaryJson)) {
    if (key === 'total' || !metrics?.branches) continue;
    const bucket = resolvePackageBucket(key, cwd);
    if (!bucket) continue;
    const cur = buckets.get(bucket) ?? { totalBranches: 0, coveredBranches: 0, totalStatements: 0, coveredStatements: 0 };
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
    const branchPct = item.totalBranches > 0 ? Number(((item.coveredBranches / item.totalBranches) * 100).toFixed(2)) : 100;
    result[name] = {
      totalBranches: item.totalBranches,
      coveredBranches: item.coveredBranches,
      uncoveredBranches,
      branchPct,
    };
  }
  return result;
}

export function evaluateCoverageRatchet(actualByPackage, ratchet) {
  const baseline = ratchet.packages ?? {};
  const violations = [];
  const tightenings = [];
  for (const [pkg, metrics] of Object.entries(actualByPackage)) {
    const allowed = baseline[pkg]?.maxUncoveredBranches;
    if (allowed === undefined) {
      violations.push({ pkg, rule: 'unregistered-package', actual: metrics.uncoveredBranches, allowed: null });
      continue;
    }
    if (metrics.uncoveredBranches > allowed) {
      violations.push({ pkg, rule: 'uncovered-branches-increased', actual: metrics.uncoveredBranches, allowed });
    } else if (metrics.uncoveredBranches < allowed) {
      tightenings.push({ pkg, previous: allowed, actual: metrics.uncoveredBranches });
    }
  }
  return { ok: violations.length === 0, violations, tightenings };
}

function main(argv = process.argv.slice(2)) {
  const cwd = process.cwd();
  const summaryPath = resolve(cwd, COVERAGE_SUMMARY_PATH);
  if (!existsSync(summaryPath)) {
    console.error(`Missing ${COVERAGE_SUMMARY_PATH}; run vitest with --coverage first.`);
    process.exitCode = 1;
    return;
  }
  const summaryJson = JSON.parse(readFileSync(summaryPath, 'utf8'));
  const actual = aggregatePackageCoverage(summaryJson, cwd);
  const ratchetPath = resolve(cwd, COVERAGE_RATCHET_PATH);

  if (argv.includes('--write-baseline')) {
    const payload = {
      format: 'metriccanvas-coverage-ratchet/1',
      updatedAt: new Date().toISOString(),
      packages: Object.fromEntries(
        Object.entries(actual).map(([pkg, m]) => [
          pkg,
          { maxUncoveredBranches: m.uncoveredBranches, totalBranches: m.totalBranches, branchPct: m.branchPct },
        ]),
      ),
    };
    writeFileSync(ratchetPath, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`Wrote ${COVERAGE_RATCHET_PATH} for ${Object.keys(actual).length} packages.`);
    return;
  }

  const ratchet = JSON.parse(readFileSync(ratchetPath, 'utf8'));
  const result = evaluateCoverageRatchet(actual, ratchet);
  console.log(`Coverage ratchet: checked ${Object.keys(actual).length} packages, ${result.violations.length} violation(s).`);
  for (const item of result.tightenings) {
    console.log(`  [TIGHTEN] ${item.pkg}: uncovered branches improved ${item.previous} -> ${item.actual} (run with --write-baseline to lock)`);
  }
  if (!result.ok) {
    for (const v of result.violations) {
      console.error(`  - [${v.rule}] ${v.pkg}: actual uncovered branches=${v.actual}, allowed=${v.allowed}`);
    }
    process.exitCode = 1;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
