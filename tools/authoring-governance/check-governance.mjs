import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkAuthoringSchema,
  checkComponentCardTruthReconciliation,
  checkComponentReferenceDrift,
  checkMarkdownBoundaries,
  runPilotChecks,
  runProductValidator,
} from './check-pilot.mjs';

export const REPORT_SPEC_ALLOWLIST = new Set([
  'data-sources.md',
  'filters-and-params.md',
  'formats-and-conditions.md',
]);

export const CAPABILITY_DOMAIN_FILES = [
  'table.json',
  'charts.json',
  'filters-and-ioc.json',
  'layout-and-cards.json',
  'data-and-query.json',
  'report-and-export.json',
  'compat.json',
];

const STATIC_VERIFICATION_TARGETS = new Set([
  'L1_VITEST',
  'L2_COMPONENT',
  'L3_EMBED_BOUNDARY',
  'COMPAT_FIXTURE',
]);

const PLAYGROUND_TARGET_RE = /^L3_PLAYGROUND:([a-z0-9-]+)#([A-Za-z0-9_-]+)$/;

const VALID_DISPOSITIONS = new Set([
  'L1-dashboard',
  'L1-report',
  'L1-shared',
  'LINTER_AND_CARD',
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

function parseExcludedDefs(repoRoot, profile) {
  const source = readFileSync(resolve(repoRoot, 'packages/page/src/schema-profile.ts'), 'utf8');
  const constName = profile === 'report' ? 'REPORT_EXCLUDED_DEFS' : 'DASHBOARD_EXCLUDED_DEFS';
  const re = new RegExp(`${constName}\\s*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\);`);
  const match = source.match(re);
  if (!match) throw new Error(`Unable to parse ${constName} from schema-profile.ts`);
  return new Set([...match[1].matchAll(/'([A-Za-z0-9]+)'/g)].map((item) => item[1]));
}

export function extractProfileComponentTypes(repoRoot, profile) {
  const schema = readJson(resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json'));
  const excluded = parseExcludedDefs(repoRoot, profile);
  const defs = schema.definitions ?? {};
  const types = [];
  for (const [name, def] of Object.entries(defs)) {
    if (!name.endsWith('Component') || excluded.has(name)) continue;
    const type = def?.properties?.type?.const;
    if (typeof type === 'string') types.push(type);
  }
  return types.sort();
}

function collectUsedComponentTypes(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectUsedComponentTypes(item, out);
    return;
  }
  for (const key of ['components', 'tabs']) {
    const list = node[key] ?? node.props?.[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (key === 'components' && typeof item?.type === 'string') out.add(item.type);
      collectUsedComponentTypes(item, out);
    }
  }
}

export function checkComponentCardBijection(repoRoot, governanceRoot, profile) {
  const expected = extractProfileComponentTypes(repoRoot, profile);
  const expectedSet = new Set(expected);
  const compDir = join(governanceRoot, profile, 'components');
  const violations = [];
  const indexPath = join(compDir, 'index.md');
  if (!existsSync(indexPath)) {
    violations.push(`COMPONENT_INDEX_MISSING(${profile}): components/index.md`);
  } else {
    const indexText = readFileSync(indexPath, 'utf8');
    for (const type of expected) {
      if (!indexText.includes(`\`${type}\``)) {
        violations.push(`COMPONENT_INDEX_UNLISTED(${profile}): ${type}`);
      }
    }
  }
  const actualFiles = existsSync(compDir)
    ? readdirSync(compDir)
        .filter((file) => file.endsWith('.md') && file !== 'index.md')
        .sort()
    : [];
  const actualSet = new Set(actualFiles.map((file) => basename(file, '.md')));
  for (const type of expected) {
    if (!actualSet.has(type))
      violations.push(`COMPONENT_CARD_MISSING(${profile}): components/${type}.md`);
  }
  for (const file of actualFiles) {
    const type = basename(file, '.md');
    if (!expectedSet.has(type))
      violations.push(`COMPONENT_CARD_EXTRA(${profile}): components/${file}`);
  }
  return { violations, expectedCount: expected.length, actualCount: actualFiles.length };
}

function collectPropsSchemaKeys(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.properties && typeof node.properties === 'object') {
    for (const [key, val] of Object.entries(node.properties)) {
      if (val && typeof val === 'object' && 'not' in val && Object.keys(val).length === 1) continue;
      out.add(key);
    }
  }
  for (const branchKey of ['anyOf', 'oneOf', 'allOf']) {
    if (Array.isArray(node[branchKey])) {
      for (const item of node[branchKey]) collectPropsSchemaKeys(item, out);
    }
  }
}

export function checkComponentPropsCoverage(repoRoot, governanceRoot, profile) {
  const schema = readJson(resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json'));
  const excluded = parseExcludedDefs(repoRoot, profile);
  const defs = schema.definitions ?? {};
  const violations = [];
  let totalProps = 0;
  for (const [name, def] of Object.entries(defs)) {
    if (!name.endsWith('Component') || excluded.has(name)) continue;
    const compType = def?.properties?.type?.const;
    if (typeof compType !== 'string') continue;
    const propKeys = new Set();
    collectPropsSchemaKeys(def?.properties?.props, propKeys);
    totalProps += propKeys.size;
    const cardPath = join(governanceRoot, profile, 'components', `${compType}.md`);
    if (!existsSync(cardPath)) continue;
    const cardText = readFileSync(cardPath, 'utf8');
    for (const prop of [...propKeys].sort()) {
      if (!cardText.includes(prop)) {
        violations.push(`COMPONENT_PROP_UNDOCUMENTED(${profile}:${compType}): ${prop}`);
      }
    }
  }
  return { violations, totalProps };
}

export function checkComponentL1Coverage(repoRoot, governanceRoot, profile) {
  const expected = extractProfileComponentTypes(repoRoot, profile);
  const expectedSet = new Set(expected);
  const examplesDir = join(governanceRoot, profile, 'examples');
  const used = new Set();
  for (const file of readdirSync(examplesDir)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const doc = readJson(join(examplesDir, file));
    for (const section of doc.sections ?? []) collectUsedComponentTypes(section, used);
  }
  const violations = [];
  for (const type of expected) {
    if (!used.has(type)) violations.push(`COMPONENT_L1_UNCOVERED(${profile}): ${type}`);
  }
  for (const type of [...used].sort()) {
    if (!expectedSet.has(type))
      violations.push(`COMPONENT_DISALLOWED_IN_PROFILE(${profile}): ${type}`);
  }
  return { violations, expectedCount: expected.length, coveredCount: used.size };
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

export function checkProtectedAssets(repoRoot, governanceRoot) {
  const inventory = readJson(join(governanceRoot, 'pages-inventory.json'));
  const violations = [];
  let protectedPages = 0;
  for (const item of inventory.pages ?? []) {
    if (item.tier === 'L3-business' && item.protected !== true) {
      violations.push(`PROTECTED_FLAG_MISSING: ${item.path}`);
    }
    if (item.protected !== true) continue;
    protectedPages += 1;
    if (!existsSync(resolve(repoRoot, item.path))) {
      violations.push(`PROTECTED_ASSET_MISSING: ${item.path}`);
    }
  }
  let protectedGolden = 0;
  for (const profile of ['dashboard', 'report']) {
    const catalog = readJson(join(governanceRoot, profile, 'catalog.json'));
    for (const entry of catalog.examples ?? []) {
      protectedGolden += 1;
      const target = join(governanceRoot, profile, entry.file);
      if (!existsSync(target)) {
        violations.push(`PROTECTED_ASSET_MISSING: ${profile}/${entry.file}`);
      }
    }
  }
  return { violations, protectedPages, protectedGolden, totalProtected: protectedPages + protectedGolden };
}

function runPageCapabilityScan(repoRoot, governanceRoot) {
  const scanScript = resolve(fileURLToPath(import.meta.url), '..', 'scan-page-capabilities.ts');
  const raw = execFileSync(
    process.execPath,
    ['--import', 'tsx', scanScript, repoRoot, governanceRoot],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  return JSON.parse(raw);
}

function loadCapabilityEntries(governanceRoot, violations) {
  const capDir = join(governanceRoot, 'capabilities');
  if (!existsSync(capDir)) {
    violations.push('CAPABILITY_DIR_MISSING: capabilities');
    return [];
  }
  const actualFiles = new Set(readdirSync(capDir).filter((file) => file.endsWith('.json')));
  const expectedFiles = new Set(CAPABILITY_DOMAIN_FILES);
  const entries = [];
  for (const file of CAPABILITY_DOMAIN_FILES) {
    if (!actualFiles.has(file)) {
      violations.push(`CAPABILITY_DOMAIN_MISSING: capabilities/${file}`);
      continue;
    }
    const domain = readJson(join(capDir, file));
    for (const entry of domain.entries ?? []) entries.push(entry);
  }
  for (const file of actualFiles) {
    if (!expectedFiles.has(file)) {
      violations.push(`CAPABILITY_DOMAIN_EXTRA: capabilities/${file}`);
    }
  }
  return entries;
}

function validateVerificationTarget(entry, pageSections, violations) {
  const target = entry.verificationTarget;
  if (typeof target !== 'string') {
    violations.push(`CAPABILITY_MISSING_VERIFICATION_TARGET(${entry.capability})`);
    return;
  }
  if (STATIC_VERIFICATION_TARGETS.has(target)) return;
  const match = PLAYGROUND_TARGET_RE.exec(target);
  if (!match) {
    violations.push(`CAPABILITY_INVALID_VERIFICATION_TARGET(${entry.capability}): ${target}`);
    return;
  }
  const [, pageId, sectionId] = match;
  const sections = pageSections?.[pageId];
  if (!Array.isArray(sections) || !sections.includes(sectionId)) {
    violations.push(`CAPABILITY_MISSING_PLAYGROUND_TARGET(${entry.capability}): ${target}`);
  }
}

function validateL1Coverage(entry, scan, violations) {
  const cap = entry.capability;
  const dashHits = scan.l1Dashboard?.[cap] ?? [];
  const reportHits = scan.l1Report?.[cap] ?? [];
  if (entry.disposition === 'L1-dashboard' && dashHits.length === 0) {
    violations.push(`CAPABILITY_MISSING_L1_COVERAGE(${cap}): dashboard`);
  } else if (entry.disposition === 'L1-report' && reportHits.length === 0) {
    violations.push(`CAPABILITY_MISSING_L1_COVERAGE(${cap}): report`);
  } else if (
    entry.disposition === 'L1-shared' &&
    (dashHits.length === 0 || reportHits.length === 0)
  ) {
    violations.push(`CAPABILITY_MISSING_L1_COVERAGE(${cap}): shared`);
  }
}

function countDerivedCapabilities(scan) {
  const l1Set = new Set([
    ...Object.keys(scan.l1Dashboard ?? {}),
    ...Object.keys(scan.l1Report ?? {}),
  ]);
  const l2Set = new Set(Object.keys(scan.l2Pages ?? {}));
  return { derivedL1Covered: l1Set.size, derivedL2Covered: l2Set.size };
}

export function checkCapabilityMatrix(repoRoot, governanceRoot) {
  const liveCaps = new Set(parseVersionCapabilities(repoRoot));
  const scan = runPageCapabilityScan(repoRoot, governanceRoot);
  const violations = [];
  const entries = loadCapabilityEntries(governanceRoot, violations);
  const seen = new Set();

  for (const entry of entries) {
    validateMatrixEntry(governanceRoot, entry, liveCaps, scan, seen, violations);
  }
  for (const cap of liveCaps) {
    if (!seen.has(cap)) violations.push(`CAPABILITY_UNCOVERED: ${cap}`);
  }
  return {
    violations,
    totalCapabilities: liveCaps.size,
    ...countDerivedCapabilities(scan),
  };
}

function validateMatrixEntry(governanceRoot, entry, liveCaps, scan, seen, violations) {
  if (!liveCaps.has(entry.capability)) violations.push(`CAPABILITY_UNKNOWN: ${entry.capability}`);
  if (seen.has(entry.capability)) violations.push(`CAPABILITY_DUPLICATE: ${entry.capability}`);
  seen.add(entry.capability);
  if (!VALID_DISPOSITIONS.has(entry.disposition)) {
    violations.push(`CAPABILITY_INVALID_DISPOSITION(${entry.capability}): ${entry.disposition}`);
  }
  validateL1Coverage(entry, scan, violations);
  validateVerificationTarget(entry, scan.pageSections, violations);
  if (
    entry.disposition === 'LINTER_AND_CARD' &&
    (!entry.componentCard || !existsSync(join(governanceRoot, entry.componentCard)))
  ) {
    violations.push(`CAPABILITY_MISSING_CARD(${entry.capability}): ${entry.componentCard}`);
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

function runDocSnippetChecks(repoRoot, governanceRoot) {
  const scriptPath = resolve(fileURLToPath(import.meta.url), '..', 'check-doc-snippets.ts');
  try {
    execFileSync(process.execPath, ['--import', 'tsx', scriptPath, governanceRoot], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return [];
  } catch (error) {
    const stderr =
      error && typeof error === 'object' && 'stderr' in error
        ? String(error.stderr ?? '').trim()
        : String(error);
    return stderr
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('DOC_SNIPPETS_CHECK_FAILED'));
  }
}

export function runFullGovernanceChecks(repoRoot, governanceRoot, options = {}) {
  const dashboard = runPilotChecks(repoRoot, governanceRoot, options);
  const report = checkReportProfile(repoRoot, governanceRoot, options);
  const pages = checkPagesInventory(repoRoot, governanceRoot);
  const protectedAssets = checkProtectedAssets(repoRoot, governanceRoot);
  const capabilities = checkCapabilityMatrix(repoRoot, governanceRoot);
  const dashBijection = checkComponentCardBijection(repoRoot, governanceRoot, 'dashboard');
  const reportBijection = checkComponentCardBijection(repoRoot, governanceRoot, 'report');
  const dashCoverage = checkComponentL1Coverage(repoRoot, governanceRoot, 'dashboard');
  const reportCoverage = checkComponentL1Coverage(repoRoot, governanceRoot, 'report');
  const dashProps = checkComponentPropsCoverage(repoRoot, governanceRoot, 'dashboard');
  const reportProps = checkComponentPropsCoverage(repoRoot, governanceRoot, 'report');
  const reportTruth = checkComponentCardTruthReconciliation(repoRoot, governanceRoot, 'report');
  const refDrift = checkComponentReferenceDrift(repoRoot, governanceRoot);
  const docSnippets = runDocSnippetChecks(repoRoot, governanceRoot);
  const violations = [
    ...dashboard.violations,
    ...report.violations,
    ...pages.violations,
    ...protectedAssets.violations,
    ...capabilities.violations,
    ...dashBijection.violations,
    ...reportBijection.violations,
    ...dashCoverage.violations,
    ...reportCoverage.violations,
    ...dashProps.violations,
    ...reportProps.violations,
    ...reportTruth,
    ...refDrift,
    ...docSnippets,
  ];
  return {
    ok: violations.length === 0,
    violations,
    summary: {
      pagesInventoried: pages.totalPages,
      protectedAssets: protectedAssets.totalProtected,
      totalCapabilities: capabilities.totalCapabilities,
      derivedL1Covered: capabilities.derivedL1Covered,
      derivedL2Covered: capabilities.derivedL2Covered,
      pilotDenominator: dashboard.coverage.totalDenominator,
      pilotUncovered: dashboard.coverage.uncovered.length,
      dashboardComponents: `${dashCoverage.coveredCount}/${dashBijection.expectedCount}`,
      reportComponents: `${reportCoverage.coveredCount}/${reportBijection.expectedCount}`,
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
