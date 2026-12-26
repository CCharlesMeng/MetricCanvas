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

const PLAYGROUND_TARGET_RE = /^L3_PLAYGROUND:(?<pageId>[a-z0-9-]+)#(?<sectionId>[A-Za-z0-9_-]+)$/;

export const NEW_CAPABILITY_RATCHET_MINOR = 146;

const L1_DISPOSITIONS = new Set(['L1-dashboard', 'L1-report', 'L1-shared']);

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
  const match = source.match(/CANONICAL_CAPABILITY_ORDER\s*:[^=]+=\s*\[(?<body>[\s\S]*?)\];/);
  if (!match?.groups?.body) {
    throw new Error('Unable to parse CANONICAL_CAPABILITY_ORDER from version.ts');
  }
  return [...match.groups.body.matchAll(/'(?<cap>[a-z0-9-]+)'/g)].map((item) => item.groups.cap);
}

function parseExcludedDefs(repoRoot, profile) {
  const source = readFileSync(resolve(repoRoot, 'packages/page/src/schema-profile.ts'), 'utf8');
  const constName = profile === 'report' ? 'REPORT_EXCLUDED_DEFS' : 'DASHBOARD_EXCLUDED_DEFS';
  const re = new RegExp(`${constName}\\s*=\\s*new Set\\(\\[(?<body>[\\s\\S]*?)\\]\\);`);
  const match = source.match(re);
  if (!match?.groups?.body) {
    throw new Error(`Unable to parse ${constName} from schema-profile.ts`);
  }
  return new Set(
    [...match.groups.body.matchAll(/'(?<def>[A-Za-z0-9]+)'/g)].map((item) => item.groups.def),
  );
}

export function extractProfileComponentTypes(repoRoot, profile) {
  const schema = readJson(resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json'));
  const excluded = parseExcludedDefs(repoRoot, profile);
  const defs = schema.definitions ?? {};
  const types = [];
  for (const [name, def] of Object.entries(defs)) {
    if (!name.endsWith('Component') || excluded.has(name)) {
      continue;
    }
    const type = def?.properties?.type?.const;
    if (typeof type === 'string') {
      types.push(type);
    }
  }
  return types.sort();
}

function collectUsedComponentTypes(node, out) {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUsedComponentTypes(item, out);
    }
    return;
  }
  if (node.type === 'iocHeader') {
    return;
  }
  for (const key of ['components', 'tabs']) {
    const list = node[key] ?? node.props?.[key];
    if (!Array.isArray(list)) {
      continue;
    }
    for (const item of list) {
      if (key === 'components' && typeof item?.type === 'string') {
        out.add(item.type);
      }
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
    if (!actualSet.has(type)) {
      violations.push(`COMPONENT_CARD_MISSING(${profile}): components/${type}.md`);
    }
  }
  for (const file of actualFiles) {
    const type = basename(file, '.md');
    if (!expectedSet.has(type)) {
      violations.push(`COMPONENT_CARD_EXTRA(${profile}): components/${file}`);
    }
  }
  return { violations, expectedCount: expected.length, actualCount: actualFiles.length };
}

function isNegatedPlaceholderProp(val) {
  if (!val || typeof val !== 'object') {
    return false;
  }
  return 'not' in val && Object.keys(val).length === 1;
}

function collectPropsSchemaKeys(node, out) {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (node.properties && typeof node.properties === 'object') {
    for (const [key, val] of Object.entries(node.properties)) {
      if (isNegatedPlaceholderProp(val)) {
        continue;
      }
      out.add(key);
    }
  }
  for (const branchKey of ['anyOf', 'oneOf', 'allOf']) {
    if (Array.isArray(node[branchKey])) {
      for (const item of node[branchKey]) {
        collectPropsSchemaKeys(item, out);
      }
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
    if (!name.endsWith('Component') || excluded.has(name)) {
      continue;
    }
    const compType = def?.properties?.type?.const;
    if (typeof compType !== 'string') {
      continue;
    }
    const propKeys = new Set();
    collectPropsSchemaKeys(def?.properties?.props, propKeys);
    totalProps += propKeys.size;
    const cardPath = join(governanceRoot, profile, 'components', `${compType}.md`);
    if (!existsSync(cardPath)) {
      continue;
    }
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
    for (const section of doc.sections ?? []) {
      collectUsedComponentTypes(section, used);
    }
  }
  const violations = [];
  for (const type of expected) {
    if (!used.has(type)) {
      violations.push(`COMPONENT_L1_UNCOVERED(${profile}): ${type}`);
    }
  }
  for (const type of [...used].sort()) {
    if (!expectedSet.has(type)) {
      violations.push(`COMPONENT_DISALLOWED_IN_PROFILE(${profile}): ${type}`);
    }
  }
  return { violations, expectedCount: expected.length, coveredCount: used.size };
}

function collectJsonFiles(rootDir, prefix = '') {
  const files = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...collectJsonFiles(join(rootDir, entry.name), rel));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.json')) {
      files.push(rel);
    }
  }
  return files.sort();
}

export function checkPagesInventory(repoRoot, governanceRoot) {
  const inventory = readJson(join(governanceRoot, 'pages-inventory.json'));
  const actual = collectJsonFiles(resolve(repoRoot, 'pages'), 'pages');
  const businessPages = actual.filter((rel) => rel.startsWith('pages/business/'));
  const businessSet = new Set(businessPages);
  const violations = [];
  if (businessPages.length === 0) {
    violations.push('BUSINESS_PAGES_EMPTY: pages/business');
  }
  for (const item of inventory.pages ?? []) {
    if (item.path?.startsWith('pages/business/') && !businessSet.has(item.path)) {
      violations.push(`PROTECTED_BUSINESS_PAGE_MISSING: ${item.path}`);
    }
  }
  return { violations, totalPages: actual.length, businessPages: businessPages.length };
}

export function checkProtectedAssets(repoRoot, governanceRoot) {
  const inventory = readJson(join(governanceRoot, 'pages-inventory.json'));
  const violations = [];
  let protectedPages = 0;
  for (const item of inventory.pages ?? []) {
    if (item.tier === 'L3-business' && item.protected !== true) {
      violations.push(`PROTECTED_FLAG_MISSING: ${item.path}`);
    }
    if (item.protected !== true) {
      continue;
    }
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
  return {
    violations,
    protectedPages,
    protectedGolden,
    totalProtected: protectedPages + protectedGolden,
  };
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
    entries.push(...(domain.entries ?? []));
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
  if (STATIC_VERIFICATION_TARGETS.has(target)) {
    return;
  }
  const match = PLAYGROUND_TARGET_RE.exec(target);
  if (!match) {
    violations.push(`CAPABILITY_INVALID_VERIFICATION_TARGET(${entry.capability}): ${target}`);
    return;
  }
  const { pageId, sectionId } = match.groups ?? {};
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
    return;
  }
  if (entry.disposition === 'L1-report' && reportHits.length === 0) {
    violations.push(`CAPABILITY_MISSING_L1_COVERAGE(${cap}): report`);
    return;
  }
  if (entry.disposition === 'L1-shared' && (dashHits.length === 0 || reportHits.length === 0)) {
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

  const context = {
    governanceRoot,
    liveCaps,
    scan,
    seen,
    violations,
  };
  for (const entry of entries) {
    validateMatrixEntry(entry, context);
  }
  let implicitSchemaOnly = 0;
  for (const cap of liveCaps) {
    if (seen.has(cap)) {
      continue;
    }
    const minor = scan.capabilityMinors?.[cap] ?? 0;
    if (minor >= NEW_CAPABILITY_RATCHET_MINOR) {
      violations.push(
        [
          `CAPABILITY_UNREGISTERED_NEW(${cap}@6.${minor}):`,
          '新能力必须登记到 tools/authoring-governance/capabilities/*.json 并补入 L1 黄金示例与 Skill',
          '治理卡（随后运行 pnpm sync && pnpm verify governance）',
        ].join(' '),
      );
    } else {
      implicitSchemaOnly += 1;
    }
  }
  return {
    violations,
    totalCapabilities: liveCaps.size,
    implicitSchemaOnly,
    ...countDerivedCapabilities(scan),
  };
}

function validateGovernedDoc(governanceRoot, entry, required, minor, violations) {
  const docRel = entry.governedDoc ?? entry.componentCard;
  const keywords = Array.isArray(entry.docKeywords)
    ? entry.docKeywords.filter((item) => typeof item === 'string' && item.trim().length > 0)
    : [];
  if (!docRel) {
    if (required) {
      violations.push(
        [
          `CAPABILITY_NEW_MISSING_GOVERNED_DOC(${entry.capability}@6.${minor}):`,
          '新能力必须声明 governedDoc（或 componentCard）及非空 docKeywords，确保',
          'Skill 治理卡已同步说明该能力并运行 pnpm sync',
        ].join(' '),
      );
    }
    return;
  }
  const docPath = join(governanceRoot, docRel);
  if (!existsSync(docPath)) {
    violations.push(`CAPABILITY_GOVERNED_DOC_MISSING(${entry.capability}): ${docRel}`);
    return;
  }
  if (required && keywords.length === 0) {
    violations.push(
      `CAPABILITY_NEW_MISSING_GOVERNED_DOC(${entry.capability}@6.${minor}): 新能力必须声明非空 docKeywords 验证 Skill 治理卡 ${docRel} 已写入该能力`,
    );
    return;
  }
  const docText = readFileSync(docPath, 'utf8');
  for (const kw of keywords) {
    if (!docText.includes(kw)) {
      violations.push(
        `CAPABILITY_GOVERNED_DOC_KEYWORD_MISSING(${entry.capability}): ${docRel} 缺少关键词 "${kw}"`,
      );
    }
  }
}

function validateNewCapabilityRatchet(governanceRoot, entry, scan, violations) {
  const minor = scan.capabilityMinors?.[entry.capability] ?? 0;
  const isNew = minor >= NEW_CAPABILITY_RATCHET_MINOR;
  if (isNew && !L1_DISPOSITIONS.has(entry.disposition)) {
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';
    if (reason.length < 8) {
      violations.push(
        [
          `CAPABILITY_NEW_MISSING_L1_OR_REASON(${entry.capability}@6.${minor}):`,
          '新能力默认须补入 tools/authoring-governance/{dashboard,report}/examples/golden-*.json 并标记 L1-*；确属非',
          'L1 例外时须填写 reason（>=8 字）说明原因',
        ].join(' '),
      );
    }
  }
  validateGovernedDoc(governanceRoot, entry, isNew, minor, violations);
}

function validateMatrixEntry(entry, { governanceRoot, liveCaps, scan, seen, violations }) {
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
  validateL1Coverage(entry, scan, violations);
  validateVerificationTarget(entry, scan.pageSections, violations);
  if (
    entry.disposition === 'LINTER_AND_CARD' &&
    (!entry.componentCard || !existsSync(join(governanceRoot, entry.componentCard)))
  ) {
    violations.push(`CAPABILITY_MISSING_CARD(${entry.capability}): ${entry.componentCard}`);
  }
  validateNewCapabilityRatchet(governanceRoot, entry, scan, violations);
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

function collectKnownDiagnosticCodes(repoRoot) {
  const dirs = [
    resolve(repoRoot, 'packages/page/src/lint'),
    resolve(repoRoot, 'packages/page/src/validate'),
    resolve(repoRoot, 'metriccanvas-authoring/core/page'),
  ];
  const codes = new Set();
  const stack = [...dirs];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!existsSync(cur)) {
      continue;
    }
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const abs = join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(abs);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith('.ts')) {
        const text = readFileSync(abs, 'utf8');
        for (const match of text.matchAll(/['"](?<code>[A-Z][A-Z0-9_]{3,})['"]/g)) {
          codes.add(match.groups.code);
        }
      }
    }
  }
  return codes;
}

export function checkInvariantsCatalog(repoRoot, governanceRoot) {
  const filePath = join(governanceRoot, 'invariants.json');
  const violations = [];
  if (!existsSync(filePath)) {
    return { violations: ['INVARIANTS_CATALOG_MISSING: invariants.json'], count: 0 };
  }
  const catalog = readJson(filePath);
  const items = Array.isArray(catalog.invariants) ? catalog.invariants : [];
  const knownCodes = collectKnownDiagnosticCodes(repoRoot);
  const owners = new Map();
  const seenIds = new Set();
  for (const item of items) {
    if (!item?.id || typeof item.id !== 'string') {
      violations.push('INVARIANTS_ENTRY_MISSING_ID');
      continue;
    }
    if (seenIds.has(item.id)) {
      violations.push(`INVARIANTS_DUPLICATE_ID: ${item.id}`);
    }
    seenIds.add(item.id);
    if (!Array.isArray(item.errorCodes) || item.errorCodes.length === 0) {
      violations.push(`INVARIANTS_MISSING_ERROR_CODES: ${item.id}`);
      continue;
    }
    for (const code of item.errorCodes) {
      for (const profile of item.profiles ?? ['dashboard', 'report']) {
        const key = `${profile}/${code}`;
        if (owners.has(key)) {
          violations.push(`INVARIANTS_DUPLICATE_CODE(${key}): ${owners.get(key)}, ${item.id}`);
        }
        owners.set(key, item.id);
      }
      if (!knownCodes.has(code)) {
        violations.push(`INVARIANTS_UNKNOWN_ERROR_CODE(${item.id}): ${code}`);
      }
    }
  }
  return { violations, count: items.length };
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
  const invariants = checkInvariantsCatalog(repoRoot, governanceRoot);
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
    ...invariants.violations,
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
    process.stderr.write(`GOVERNANCE_FAILED:\n${result.violations.join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ status: 'ok', ...result.summary })}\n`);
}
