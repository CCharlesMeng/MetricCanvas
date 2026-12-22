import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';

export const SPEC_ALLOWLIST = new Set([
  'data-sources.md',
  'filters-and-params.md',
  'formats-and-conditions.md',
  'interactions-and-export.md',
]);

export const ADVISORY_CARD_BYTES = 16384;

const AUTO_START_MARKER = '<!-- AUTO-GENERATED-SCHEMA-REF:START -->';
const AUTO_END_MARKER = '<!-- AUTO-GENERATED-SCHEMA-REF:END -->';
const PROPS_LITERAL_RE =
  /\bprops\.(?<prop>[A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?<literal>"(?:[^"\\]|\\.)*"|true|false|null|-?\d+(?:\.\d+)?)/g;
const JSON_FENCE_RE = /```json\s*\n(?<body>[\s\S]*?)```/g;

const WORKFLOW_FORBIDDEN_DSL_TOKENS = [
  'canSelectPage',
  'notApplicableFilters',
  'defaultSort',
  'rowKeyFields',
  'navigateBySource',
];

const KNOWLEDGE_WORKFLOW_STEP_RE = /snapshot-attempt|finish-edit|第一步|第二步/;
const KNOWLEDGE_VERSION_HISTORY_RE = /6\.\d+\s*(?:起|新增|支持)/;

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function collectDataSourceFeatures(dataSources, features) {
  for (const entry of Object.values(dataSources ?? {})) {
    const source = entry?.source ?? {};
    if (source.type) {
      features.add(`ds:${source.type}`);
    }
    if (source.records) {
      features.add('pagedJoin:records');
    }
    if (source.pagination?.mode) {
      features.add(`ds.pagination:${source.pagination.mode}`);
    }
    if (source.ordering?.default) {
      features.add('ds.ordering');
    }
    if (source.query?.paramBindings && Object.keys(source.query.paramBindings).length > 0) {
      features.add('query:paramBindings');
    }
    if (source.query?.filterBindings && Object.keys(source.query.filterBindings).length > 0) {
      features.add('query:filterBindings');
    }
    collectMemberFeatures(source.members, features);
  }
}

function collectMemberFeatures(members, features) {
  for (const member of Object.values(members ?? {})) {
    if (member?.notApplicableFilters?.length) {
      features.add('member:notApplicableFilters');
    }
    if (member?.canSelectPage === true) {
      features.add('member:canSelectPage:true');
    }
    if (member?.canSelectPage === false) {
      features.add('member:canSelectPage:false');
    }
    if (member?.rowKey) {
      features.add('union:rowKey');
    }
    if (member?.rowKeyFields) {
      features.add('union:rowKeyFields(composite)');
    }
    if (member?.rowKeyGeneration) {
      features.add('union:rowKeyGeneration(uuid)');
    }
  }
}

function collectColumnFeatures(columns, features) {
  for (const column of columns ?? []) {
    if (Array.isArray(column.children)) {
      collectColumnFeatures(column.children, features);
      continue;
    }
    if (column.sortable) {
      features.add('col:sortable');
    }
    if (column.fixed) {
      features.add('col:fixed');
    }
    if (column.filterable) {
      features.add('col:filterable');
    }
    if (column.navigateBySource) {
      features.add('col:navigateBySource');
    }
  }
}

function collectTableFeatures(component, features) {
  const props = component.props ?? {};
  if (props.pagination?.mode) {
    features.add(`table.pagination:${props.pagination.mode}`);
  }
  if (props.toolbar?.search?.fields) {
    features.add('table.search:fields');
  }
  if (props.toolbar?.search?.options) {
    features.add('table.search:options');
  }
  if (props.toolbar?.export) {
    features.add('table.export');
  }
  if (props.pinnedTop || props.pinnedRows) {
    features.add('table.pinnedRow');
  }
  if (Object.keys(component.data ?? {}).length > 1) {
    features.add('table.multiSlot');
  }
  collectColumnFeatures(props.columns, features);
}

function walkComponents(node, features) {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      walkComponents(item, features);
    }
    return;
  }
  if (node.type === 'table') {
    collectTableFeatures(node, features);
  }
  for (const value of Object.values(node)) {
    walkComponents(value, features);
  }
}

export function extractPageFeatures(document) {
  const features = new Set();
  collectDataSourceFeatures(document?.dataSources, features);
  walkComponents(document?.sections, features);
  return features;
}

export function checkMarkdownBoundaries(profileDir, advisories = []) {
  const violations = [];
  const specsDir = join(profileDir, 'specs');
  if (existsSync(specsDir)) {
    for (const file of readdirSync(specsDir).sort()) {
      if (!SPEC_ALLOWLIST.has(file)) {
        violations.push(`SPEC_NOT_IN_ALLOWLIST: specs/${file}`);
      }
    }
  }
  checkWorkflowDir(join(profileDir, 'workflows'), violations);
  checkKnowledgeDir(join(profileDir, 'patterns'), 'patterns', violations, advisories);
  checkKnowledgeDir(join(profileDir, 'components'), 'components', violations, advisories);
  checkKnowledgeDir(specsDir, 'specs', violations, advisories);
  return violations;
}

function checkWorkflowDir(dirPath, violations) {
  if (!existsSync(dirPath)) {
    return;
  }
  for (const file of readdirSync(dirPath).sort()) {
    const text = readFileSync(join(dirPath, file), 'utf8');
    if (/```json/i.test(text)) {
      violations.push(`WORKFLOW_HAS_JSON_BLOCK: workflows/${file}`);
    }
    for (const token of WORKFLOW_FORBIDDEN_DSL_TOKENS) {
      if (text.includes(token)) {
        violations.push(`WORKFLOW_LEAKS_DSL_FIELD(${token}): workflows/${file}`);
      }
    }
  }
}

function checkKnowledgeDir(dirPath, label, violations, advisories = []) {
  if (!existsSync(dirPath)) {
    return;
  }
  for (const file of readdirSync(dirPath).sort()) {
    const text = readFileSync(join(dirPath, file), 'utf8');
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > ADVISORY_CARD_BYTES) {
      advisories.push(`CARD_SIZE_ADVISORY(${bytes}>${ADVISORY_CARD_BYTES}): ${label}/${file}`);
    }
    if (KNOWLEDGE_WORKFLOW_STEP_RE.test(text)) {
      violations.push(`KNOWLEDGE_HAS_WORKFLOW_STEP: ${label}/${file}`);
    }
    if (KNOWLEDGE_VERSION_HISTORY_RE.test(text)) {
      violations.push(`KNOWLEDGE_HAS_VERSION_HISTORY: ${label}/${file}`);
    }
  }
}

function isEmptyUnionKeysCarrier(entry) {
  return (
    entry?.source?.type === 'inline' &&
    Array.isArray(entry.source.rows) &&
    entry.source.rows.length === 0 &&
    Array.isArray(entry.compute) &&
    entry.compute[0]?.op === 'unionKeys'
  );
}

export function checkNoInlineDataSources(examplesDir) {
  const violations = [];
  for (const file of readdirSync(examplesDir).sort()) {
    if (!file.endsWith('.json')) {
      continue;
    }
    const doc = readJson(join(examplesDir, file));
    for (const [dsId, entry] of Object.entries(doc.dataSources ?? {})) {
      if (entry?.source?.type === 'inline' && !isEmptyUnionKeysCarrier(entry)) {
        violations.push(`DASHBOARD_EXAMPLE_USES_INLINE(${file}): dataSources.${dsId}`);
      }
    }
  }
  return violations;
}

export function checkNoInitialDataSources(examplesDir) {
  const violations = [];
  for (const file of readdirSync(examplesDir).sort()) {
    if (!file.endsWith('.json')) {
      continue;
    }
    const doc = readJson(join(examplesDir, file));
    for (const [dsId, entry] of Object.entries(doc.dataSources ?? {})) {
      if (entry?.source && typeof entry.source === 'object' && 'initial' in entry.source) {
        violations.push(
          `DASHBOARD_EXAMPLE_HAS_INITIAL(${file}): dataSources.${dsId}.source.initial`,
        );
      }
    }
  }
  return violations;
}

export function checkAuthoringSchema(examplesDir, authoringSchemaPath) {
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(readJson(authoringSchemaPath));
  const violations = [];
  for (const file of readdirSync(examplesDir).sort()) {
    if (!file.endsWith('.json')) {
      continue;
    }
    const doc = readJson(join(examplesDir, file));
    if (!validate(doc)) {
      const details = (validate.errors ?? [])
        .map((err) => `${err.instancePath || '/'}:${err.keyword}`)
        .join(', ');
      violations.push(`AUTHORING_SCHEMA_FAIL(${file}): ${details}`);
    }
    if (doc.id !== basename(file, '.json')) {
      violations.push(`EXAMPLE_ID_MISMATCH(${file}): id=${doc.id}`);
    }
  }
  return violations;
}

export function checkCoverageAndCatalog(repoRoot, profileDir, catalog) {
  const violations = [];
  const l1Features = new Set();
  const exampleIds = new Set();

  for (const entry of catalog.examples ?? []) {
    exampleIds.add(entry.id);
    checkCatalogEntry(profileDir, entry, l1Features, violations);
  }

  const schemaOnlySet = new Set((catalog.schemaOnly ?? []).map((item) => item.feature));
  const sourceFeatures = new Set();
  for (const rel of catalog.l2RegressionSources ?? []) {
    const abs = resolve(repoRoot, rel);
    if (!existsSync(abs)) {
      violations.push(`L2_SOURCE_MISSING: ${rel}`);
      continue;
    }
    for (const feature of extractPageFeatures(readJson(abs))) {
      sourceFeatures.add(feature);
    }
  }

  const uncovered = [...sourceFeatures]
    .filter((feature) => !l1Features.has(feature) && !schemaOnlySet.has(feature))
    .sort();
  for (const feature of uncovered) {
    violations.push(`UNCOVERED_FEATURE: ${feature}`);
  }
  return {
    violations,
    totalDenominator: sourceFeatures.size,
    coveredByL1: l1Features.size,
    uncovered,
  };
}

function checkCatalogEntry(profileDir, entry, l1Features, violations) {
  const filePath = join(profileDir, entry.file);
  if (!existsSync(filePath)) {
    violations.push(`CATALOG_EXAMPLE_MISSING: ${entry.file}`);
    return;
  }
  if (!existsSync(join(profileDir, entry.pattern))) {
    violations.push(`CATALOG_PATTERN_MISSING: ${entry.pattern}`);
  }
  if (!entry.whenToUse?.length) {
    violations.push(`CATALOG_EMPTY_WHEN_TO_USE: ${entry.id}`);
  }
  if (!entry.whenNotToUse?.length) {
    violations.push(`CATALOG_EMPTY_WHEN_NOT_TO_USE: ${entry.id}`);
  }
  if (!entry.askIfMissing?.length) {
    violations.push(`CATALOG_EMPTY_ASK_IF_MISSING: ${entry.id}`);
  }

  const actual = extractPageFeatures(readJson(filePath));
  for (const feature of actual) {
    l1Features.add(feature);
  }
  for (const declared of entry.covers ?? []) {
    if (!actual.has(declared)) {
      violations.push(`FALSE_COVER_CLAIM(${entry.id}): ${declared}`);
    }
  }
}

export function checkRoutingEval(routingEval, catalog) {
  const violations = [];
  const validExamples = new Set((catalog.examples ?? []).map((item) => item.id));
  const validQuestions = new Set((catalog.decisionTree ?? []).map((item) => item.id));
  for (const item of routingEval.cases ?? []) {
    if (item.expectedAction === 'select' && !validExamples.has(item.expectedExampleId)) {
      violations.push(`ROUTING_UNKNOWN_EXAMPLE(${item.id}): ${item.expectedExampleId}`);
    }
    if (item.expectedAction === 'clarify' && !validQuestions.has(item.expectedQuestionId)) {
      violations.push(`ROUTING_UNKNOWN_QUESTION(${item.id}): ${item.expectedQuestionId}`);
    }
  }
  return violations;
}

export function runProductValidator(repoRoot, examplesDir) {
  execFileSync('pnpm', ['validate', examplesDir], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

function collectPropCandidateSchemas(node, propName, out) {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (node.properties && typeof node.properties === 'object' && propName in node.properties) {
    const propSchema = node.properties[propName];
    if (
      propSchema &&
      typeof propSchema === 'object' &&
      !('not' in propSchema && Object.keys(propSchema).length === 1)
    ) {
      out.push(propSchema);
    }
  }
  for (const branchKey of ['anyOf', 'oneOf', 'allOf']) {
    if (Array.isArray(node[branchKey])) {
      for (const item of node[branchKey]) {
        collectPropCandidateSchemas(item, propName, out);
      }
    }
  }
}

function buildComponentDefMap(authoringSchema) {
  const map = new Map();
  for (const [defName, def] of Object.entries(authoringSchema.definitions ?? {})) {
    if (!defName.endsWith('Component')) {
      continue;
    }
    const compType = def?.properties?.type?.const;
    if (typeof compType === 'string') {
      map.set(compType, { defName, def });
    }
  }
  return map;
}

function validateCardPropsLiterals({ ajv, profile, compType, text, def, definitions }, violations) {
  const propsSchema = def?.properties?.props;
  for (const match of text.matchAll(PROPS_LITERAL_RE)) {
    const propName = match.groups?.prop ?? '';
    const rawLiteral = match.groups?.literal ?? '';
    const value = JSON.parse(rawLiteral);
    if (typeof value === 'string' && /^<[^<>]+>$/.test(value)) {
      continue;
    }
    const candidates = [];
    collectPropCandidateSchemas(propsSchema, propName, candidates);
    if (candidates.length === 0) {
      violations.push(`COMPONENT_CARD_UNKNOWN_PROP(${profile}:${compType}): props.${propName}`);
      continue;
    }
    const schemaToCheck =
      candidates.length === 1
        ? { ...candidates[0], definitions }
        : { anyOf: candidates, definitions };
    const validateProp = ajv.compile(schemaToCheck);
    if (!validateProp(value)) {
      violations.push(
        `COMPONENT_CARD_INVALID_LITERAL(${profile}:${compType}): props.${propName}: ${rawLiteral}`,
      );
    }
  }
}

function validateCardAutoJsonBlocks({ ajv, profile, compType, text, defName, definitions }, violations) {
  const startIdx = text.indexOf(AUTO_START_MARKER);
  const endIdx = text.indexOf(AUTO_END_MARKER);
  if (startIdx < 0 || endIdx <= startIdx) {
    violations.push(`COMPONENT_CARD_AUTO_BLOCK_MISSING(${profile}:${compType})`);
    return;
  }
  const autoBody = text.slice(startIdx + AUTO_START_MARKER.length, endIdx);
  const blocks = [...autoBody.matchAll(JSON_FENCE_RE)];
  if (blocks.length === 0) {
    violations.push(`COMPONENT_CARD_AUTO_JSON_MISSING(${profile}:${compType})`);
    return;
  }
  const validateComp = ajv.compile({ $ref: `#/definitions/${defName}`, definitions });
  for (const block of blocks) {
    let parsed;
    try {
      parsed = JSON.parse(block.groups?.body ?? '');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      violations.push(`COMPONENT_CARD_AUTO_JSON_INVALID(${profile}:${compType}): ${msg}`);
      continue;
    }
    if (!validateComp(parsed)) {
      const details = (validateComp.errors ?? [])
        .map((err) => `${err.instancePath || '/'}:${err.keyword}`)
        .join(', ');
      violations.push(`COMPONENT_CARD_AUTO_JSON_SCHEMA_FAIL(${profile}:${compType}): ${details}`);
    }
  }
}

export function checkComponentCardTruthReconciliation(repoRoot, governanceRoot, profile) {
  const schemaPath = resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json');
  const authoringSchema = readJson(schemaPath);
  const definitions = authoringSchema.definitions ?? {};
  const defMap = buildComponentDefMap(authoringSchema);
  const compDir = join(governanceRoot, profile, 'components');
  const ajv = new Ajv({ allErrors: true, strict: false });
  const violations = [];
  if (!existsSync(compDir)) {
    return violations;
  }

  for (const file of readdirSync(compDir).sort()) {
    if (!file.endsWith('.md') || file === 'index.md') {
      continue;
    }
    const compType = basename(file, '.md');
    const entry = defMap.get(compType);
    if (!entry) {
      continue;
    }
    const text = readFileSync(join(compDir, file), 'utf8');
    const context = {
      ajv,
      profile,
      compType,
      text,
      definitions,
    };
    validateCardPropsLiterals({ ...context, def: entry.def }, violations);
    validateCardAutoJsonBlocks({ ...context, defName: entry.defName }, violations);
  }
  return violations;
}

export function checkComponentReferenceDrift(repoRoot, governanceRoot) {
  const scriptPath = resolve(
    fileURLToPath(import.meta.url),
    '..',
    'generate-component-reference.ts',
  );
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', scriptPath, '--check', repoRoot, governanceRoot],
      { cwd: repoRoot, encoding: 'utf8', stdio: 'pipe' },
    );
    return [];
  } catch (error) {
    const stderr =
      error && typeof error === 'object' && 'stderr' in error
        ? String(error.stderr ?? '').trim()
        : String(error);
    return [`COMPONENT_REFERENCE_DRIFT: ${stderr || 'unknown drift'}`];
  }
}

export function runPilotChecks(repoRoot, governanceRoot, options = {}) {
  const profileDir = join(governanceRoot, 'dashboard');
  const examplesDir = join(profileDir, 'examples');
  const catalog = readJson(join(profileDir, 'catalog.json'));
  const routingEval = readJson(join(governanceRoot, 'routing-eval.json'));
  const schemaPath = resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json');

  const advisories = [];
  const violations = [
    ...checkMarkdownBoundaries(profileDir, advisories),
    ...checkAuthoringSchema(examplesDir, schemaPath),
    ...checkNoInlineDataSources(examplesDir),
    ...checkNoInitialDataSources(examplesDir),
    ...checkComponentCardTruthReconciliation(repoRoot, governanceRoot, 'dashboard'),
  ];
  const coverage = checkCoverageAndCatalog(repoRoot, profileDir, catalog);
  violations.push(...coverage.violations, ...checkRoutingEval(routingEval, catalog));

  if (options.runProductValidator !== false && violations.length === 0) {
    runProductValidator(repoRoot, examplesDir);
  }
  return { ok: violations.length === 0, violations, advisories, coverage };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const governanceRoot = resolve(fileURLToPath(import.meta.url), '..');
  const repoRoot = resolve(governanceRoot, '../..');
  const result = runPilotChecks(repoRoot, governanceRoot);
  if (!result.ok) {
    process.stderr.write(`PILOT_GOVERNANCE_FAILED:\n${result.violations.join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(
    `${JSON.stringify({
      status: 'ok',
      denominatorFeatures: result.coverage.totalDenominator,
      coveredByL1: result.coverage.coveredByL1,
      uncovered: result.coverage.uncovered.length,
    })}\n`,
  );
}
