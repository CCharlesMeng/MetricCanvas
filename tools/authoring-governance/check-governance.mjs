import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkAuthoringSchema,
  checkMarkdownBoundaries,
  runPilotChecks,
  runProductValidator,
} from './check-pilot.mjs';

export const REPORT_SPEC_ALLOWLIST = new Set(['data-sources.md', 'formats-and-conditions.md']);

const VALID_DISPOSITIONS = new Set([
  'L1-dashboard',
  'L1-report',
  'L1-shared',
  'SCHEMA_ONLY',
  'LEGACY_COMPAT',
]);

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

export function parseVersionCapabilities(repoRoot) {
  const source = readFileSync(resolve(repoRoot, 'packages/page/src/version.ts'), 'utf8');
  const match = source.match(/CANONICAL_CAPABILITY_ORDER\s*:[^=]+=\s*\[([\s\S]*?)\];/);
  if (!match) throw new Error('Unable to parse CANONICAL_CAPABILITY_ORDER from version.ts');
  return [...match[1].matchAll(/'([a-z0-9-]+)'/g)].map((item) => item[1]);
}

function collectJsonFiles(rootDir, prefix = '') {
  const files = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...collectJsonFiles(join(rootDir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      files.push(rel);
    }
  }
  return files.sort();
}

export function checkPagesInventory(repoRoot, governanceRoot) {
  const inventory = readJson(join(governanceRoot, 'pages-inventory.json'));
  const actual = new Set(collectJsonFiles(resolve(repoRoot, 'pages'), 'pages'));
  const recorded = new Set((inventory.pages ?? []).map((item) => item.path));
  const violations = [];
  for (const rel of actual) {
    if (!recorded.has(rel)) violations.push(`PAGES_INVENTORY_MISSING: ${rel}`);
  }
  for (const rel of recorded) {
    if (!actual.has(rel)) violations.push(`PAGES_INVENTORY_STALE: ${rel}`);
  }
  return { violations, totalPages: actual.size };
}

export function checkCapabilityMatrix(repoRoot, governanceRoot) {
  const matrix = readJson(join(governanceRoot, 'capability-matrix.json'));
  const liveCaps = new Set(parseVersionCapabilities(repoRoot));
  const exampleIds = collectAllL1Ids(governanceRoot);
  const violations = [];
  const seen = new Set();

  for (const entry of matrix.entries ?? []) {
    validateMatrixEntry(entry, liveCaps, exampleIds, seen, violations);
  }
  for (const cap of liveCaps) {
    if (!seen.has(cap)) violations.push(`CAPABILITY_UNCOVERED: ${cap}`);
  }
  return { violations, totalCapabilities: liveCaps.size };
}

function collectAllL1Ids(governanceRoot) {
  const ids = new Set();
  for (const profile of ['dashboard', 'report']) {
    const catalog = readJson(join(governanceRoot, profile, 'catalog.json'));
    for (const item of catalog.examples ?? []) ids.add(item.id);
  }
  return ids;
}

function validateMatrixEntry(entry, liveCaps, exampleIds, seen, violations) {
  if (!liveCaps.has(entry.capability)) {
    violations.push(`CAPABILITY_UNKNOWN: ${entry.capability}`);
  }
  if (seen.has(entry.capability)) {
    violations.push(`CAPABILITY_DUPLICATE: ${entry.capability}`);
  }
  seen.add(entry.capability);
  if (!VALID_DISPOSITIONS.has(entry.disposition)) {
    violations.push(`CAPABILITY_INVALID_DISPOSITION(${entry.capability}): ${entry.disposition}`);
  }
  if (entry.disposition?.startsWith('L1-') && !exampleIds.has(entry.exampleId)) {
    violations.push(`CAPABILITY_MISSING_EXAMPLE(${entry.capability}): ${entry.exampleId}`);
  }
}

export function checkReportProfile(repoRoot, governanceRoot, options = {}) {
  const reportDir = join(governanceRoot, 'report');
  const examplesDir = join(reportDir, 'examples');
  const schemaPath = resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json');
  const violations = [
    ...checkMarkdownBoundaries(reportDir),
    ...checkAuthoringSchema(examplesDir, schemaPath),
  ];
  for (const file of readdirSync(join(reportDir, 'specs')).sort()) {
    if (!REPORT_SPEC_ALLOWLIST.has(file)) {
      violations.push(`REPORT_SPEC_NOT_ALLOWED: specs/${file}`);
    }
  }
  const catalog = readJson(join(reportDir, 'catalog.json'));
  for (const entry of catalog.examples ?? []) {
    if (!existsSync(join(reportDir, entry.file))) {
      violations.push(`REPORT_EXAMPLE_MISSING: ${entry.file}`);
    }
    if (!existsSync(join(reportDir, entry.pattern))) {
      violations.push(`REPORT_PATTERN_MISSING: ${entry.pattern}`);
    }
  }
  if (options.runProductValidator !== false && violations.length === 0) {
    runProductValidator(repoRoot, examplesDir);
  }
  return { ok: violations.length === 0, violations };
}

export function runFullGovernanceChecks(repoRoot, governanceRoot, options = {}) {
  const dashboard = runPilotChecks(repoRoot, governanceRoot, options);
  const report = checkReportProfile(repoRoot, governanceRoot, options);
  const pages = checkPagesInventory(repoRoot, governanceRoot);
  const capabilities = checkCapabilityMatrix(repoRoot, governanceRoot);
  const violations = [
    ...dashboard.violations,
    ...report.violations,
    ...pages.violations,
    ...capabilities.violations,
  ];
  return {
    ok: violations.length === 0,
    violations,
    summary: {
      pagesInventoried: pages.totalPages,
      totalCapabilities: capabilities.totalCapabilities,
      pilotDenominator: dashboard.coverage.totalDenominator,
      pilotUncovered: dashboard.coverage.uncovered.length,
    },
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const governanceRoot = resolve(fileURLToPath(import.meta.url), '..');
  const repoRoot = resolve(governanceRoot, '../..');
  const result = runFullGovernanceChecks(repoRoot, governanceRoot);
  if (!result.ok) {
    console.error('GOVERNANCE_FAILED:\n' + result.violations.join('\n'));
    process.exit(1);
  }
  console.log(JSON.stringify({ status: 'ok', ...result.summary }));
}
