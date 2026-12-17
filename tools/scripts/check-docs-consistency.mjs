import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  findBrokenLinkViolations,
  findStaleSourcePathViolations,
  findUnknownCommandViolations,
} from './check-docs-links.mjs';

export const CONTEXT_DOC_PATH = 'CONTEXT.md';
export const VERSION_BOUNDS_PATH = 'packages/page/src/version-bounds.ts';
export const PACKAGE_JSON_PATH = 'package.json';

export const ROOT_ACTIVE_DOCS = ['README.md', 'ARCHITECTURE.md', 'PAGE-METADATA.md', 'AGENTS.md'];

export const EXCLUDED_EXACT_PATHS = new Set(['CONTEXT.md']);
export const EXCLUDED_PREFIXES = [
  'docs/archive/',
  'docs/changelog/',
  'docs/adr/',
  'docs/plan/',
  'docs/evidence/',
];

const FENCE_RE = /^\s*(?<marker>```|~~~)/;
const TERM_HEADING_RE = /^\*\*(?<heading>[^*]+)\*\*\s*[:：]/;
const AVOID_LINE_RE = /^_Avoid_:\s*(?<terms>.+)$/;
const LEGACY_ALIAS_RE =
  /^\s*[`「“]?(?<term>[^`」”（）()]+?)[`」”]?[（(](?<kind>旧应用名|旧称)[）)]/;
const CONTRAST_NOTE_RE =
  /(?:旧称|旧应用名|_Avoid_|原称|曾用名)|(?:避免|禁止|不要|不得)(?:使用|写作|称作|称为|误称|继续使用)/;

const CURRENT_VERSION_PROSE_RE = new RegExp(
  [
    '(?:当前(?:页面)?(?:协议|作者|Schema|schema)?版本|当前\\s*`?schemaVersion`?|最新(?:协议|作者|Schema|schema)?版本)',
    '\\s*(?:为|是|[:：=]|已升至|已更新至|指向)?\\s*[`"“「]?(?<version>\\d+\\.\\d+)[`"”」]?',
  ].join(''),
  'g',
);
const SCHEMA_VERSION_LITERAL_RE = /"?schemaVersion"?\s*[:=]\s*["'](?<version>\d+\.\d+)["']/g;
const CURRENT_VERSION_CUE_RE =
  /(?:当前(?:页面)?(?:协议|作者|Schema|schema)?版本|当前\s*`?schemaVersion`?)/;
const HISTORICAL_VERSION_GUARD_RE =
  /(?:交付当时|曾为|历史|兼容|旧版本|示例保留|最低|至少|目标版本|自\s*\d+\.\d+\s*起)/;
const NAV_URL_RULE_ID_RE = /\bNAV-URL-\d+\b/g;
const TEST_FILE_NAME_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const TEST_TITLE_RE =
  /\b(?:it|test)(?:\.(?:each|concurrent|sequential)\s*\([^)]*\)\s*)?\(\s*(?<quote>['"`])(?<title>(?:\\.|(?!\k<quote>)[^\\\r\n])*)\k<quote>/g;

export function normalizeDocPath(filePath) {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isExcludedDocPath(filePath) {
  const normalized = normalizeDocPath(filePath);
  if (EXCLUDED_EXACT_PATHS.has(normalized)) {
    return true;
  }
  return EXCLUDED_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function listMarkdownFiles(root, relativeDir, recursive) {
  const absoluteDir = resolve(root, relativeDir);
  if (!existsSync(absoluteDir)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    const childRel = normalizeDocPath(join(relativeDir, entry.name));
    if (entry.isDirectory()) {
      if (recursive) {
        results.push(...listMarkdownFiles(root, childRel, true));
      }
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(childRel);
    }
  }
  return results;
}

const IGNORED_README_DIRS = new Set([
  'node_modules',
  'dist',
  '.svelte-kit',
  'tests',
  'fixtures',
  'prototypes',
]);

function listColocatedReadmes(root, relativeDir) {
  const absoluteDir = resolve(root, relativeDir);
  if (!existsSync(absoluteDir)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    if (IGNORED_README_DIRS.has(entry.name)) {
      continue;
    }
    const childRel = normalizeDocPath(join(relativeDir, entry.name));
    if (entry.isDirectory()) {
      results.push(...listColocatedReadmes(root, childRel));
      continue;
    }
    if (entry.isFile() && entry.name === 'README.md') {
      results.push(childRel);
    }
  }
  return results;
}

export function collectActiveDocPaths(root = process.cwd()) {
  const candidates = [
    ...ROOT_ACTIVE_DOCS.filter((rel) => existsSync(resolve(root, rel))),
    ...listMarkdownFiles(root, 'docs', false),
    ...listMarkdownFiles(root, 'docs/agents', false),
    ...listMarkdownFiles(root, 'docs/page-metadata', true),
    ...listColocatedReadmes(root, 'packages'),
    ...listColocatedReadmes(root, 'apps'),
  ];
  const unique = [...new Set(candidates.map(normalizeDocPath))].filter(
    (rel) => !isExcludedDocPath(rel),
  );
  return unique.sort((a, b) => a.localeCompare(b));
}

export function parseVersionBounds(source) {
  const majorMatch = source.match(/export\s+const\s+PAGE_SCHEMA_MAJOR\s*=\s*(?<value>\d+)\s*;/);
  const minorMatch = source.match(/export\s+const\s+CURRENT_MINOR\s*=\s*(?<value>\d+)\s*;/);
  if (!majorMatch || !minorMatch) {
    throw new Error(
      `Failed to parse PAGE_SCHEMA_MAJOR / CURRENT_MINOR from ${VERSION_BOUNDS_PATH}`,
    );
  }
  const major = Number.parseInt(majorMatch.groups.value, 10);
  const minor = Number.parseInt(minorMatch.groups.value, 10);
  return { major, minor, current: `${major}.${minor}` };
}

function cleanCanonicalTermName(rawHeading) {
  return rawHeading.replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim();
}

function recordLegacyAlias(byTerm, term, kind, preferredTerm) {
  const existing = byTerm.get(term);
  if (existing) {
    if (preferredTerm) {
      existing.preferred.add(preferredTerm);
    }
    return;
  }
  const preferred = new Set();
  if (preferredTerm) {
    preferred.add(preferredTerm);
  }
  byTerm.set(term, { term, kind, preferred });
}

export function parseProhibitedLegacyTerms(contextMarkdown) {
  const byTerm = new Map();
  let currentHeading = '';

  for (const line of contextMarkdown.split(/\r?\n/)) {
    const headingMatch = line.match(TERM_HEADING_RE);
    if (headingMatch) {
      currentHeading = cleanCanonicalTermName(headingMatch.groups.heading);
      continue;
    }
    const avoidMatch = line.match(AVOID_LINE_RE);
    if (!avoidMatch) {
      continue;
    }
    for (const item of avoidMatch.groups.terms.split(/[、,，]/)) {
      const aliasMatch = item.match(LEGACY_ALIAS_RE);
      if (!aliasMatch) {
        continue;
      }
      recordLegacyAlias(
        byTerm,
        aliasMatch.groups.term.trim(),
        aliasMatch.groups.kind,
        currentHeading,
      );
    }
  }

  if (byTerm.size === 0) {
    throw new Error(`Failed to extract prohibited legacy terms from ${CONTEXT_DOC_PATH}`);
  }

  return [...byTerm.values()]
    .map((entry) => ({
      term: entry.term,
      kind: entry.kind,
      preferred: [...entry.preferred],
    }))
    .sort((a, b) => a.term.localeCompare(b.term));
}

function buildTermMatcher(term) {
  const escaped = escapeRegExp(term);
  if (/^[A-Za-z0-9_-]+$/.test(term)) {
    return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`);
  }
  return new RegExp(escaped);
}

export function stripIgnoredInlineRegions(line) {
  return line
    .replace(/`[^`]*`/g, ' ')
    .replace(/\]\([^)]*\)/g, ']()')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
    .replace(/(?:^|[\s(])[\w.-]+(?:\/[\w.-]+)+/g, ' ')
    .replace(/\bBuilding Canvas\b/g, ' ');
}

function nextFenceState(currentFence, line) {
  const match = line.match(FENCE_RE);
  if (!match) {
    return { inFence: currentFence !== null, marker: currentFence, toggled: false };
  }
  const marker = match.groups.marker;
  if (currentFence === null) {
    return { inFence: true, marker, toggled: true };
  }
  if (currentFence === marker) {
    return { inFence: false, marker: null, toggled: true };
  }
  return { inFence: true, marker: currentFence, toggled: false };
}

export function findLegacyTermViolations(filePath, content, prohibitedTerms) {
  if (isExcludedDocPath(filePath)) {
    return [];
  }
  const compiled = prohibitedTerms.map((entry) => ({
    ...entry,
    matcher: buildTermMatcher(entry.term),
  }));
  const violations = [];
  let fenceMarker = null;

  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const fence = nextFenceState(fenceMarker, line);
    fenceMarker = fence.marker;
    if (fence.toggled || fence.inFence) {
      continue;
    }
    if (CONTRAST_NOTE_RE.test(line)) {
      continue;
    }

    const cleaned = stripIgnoredInlineRegions(line);
    for (const entry of compiled) {
      if (!entry.matcher.test(cleaned)) {
        continue;
      }
      violations.push({
        rule: 'prohibited-legacy-term',
        path: normalizeDocPath(filePath),
        line: idx + 1,
        term: entry.term,
        kind: entry.kind,
        preferred: entry.preferred,
        excerpt: line.trim(),
      });
    }
  }
  return violations;
}

function isCanonicalCurrentContext(text) {
  return CURRENT_VERSION_CUE_RE.test(text) && !HISTORICAL_VERSION_GUARD_RE.test(text);
}

function collectVersionMatchesOnLine(line, regex, lineNumber, context) {
  const { versionBounds, filePath, out, seen } = context;
  for (const match of line.matchAll(regex)) {
    const found = match.groups.version;
    if (found === versionBounds.current) {
      continue;
    }
    const key = `${lineNumber}:${found}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      rule: 'schema-version-drift',
      path: normalizeDocPath(filePath),
      line: lineNumber,
      found,
      expected: versionBounds.current,
      excerpt: line.trim(),
    });
  }
}

export function findVersionDriftViolations(filePath, content, versionBounds) {
  if (isExcludedDocPath(filePath)) {
    return [];
  }
  const violations = [];
  const context = { versionBounds, filePath, out: violations, seen: new Set() };
  let fenceMarker = null;
  let fenceFollowsCurrentCue = false;
  let lastProseLine = '';

  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const fence = nextFenceState(fenceMarker, line);
    if (fence.toggled) {
      fenceFollowsCurrentCue = fence.inFence && isCanonicalCurrentContext(lastProseLine);
      fenceMarker = fence.marker;
      continue;
    }
    if (fence.inFence) {
      if (fenceFollowsCurrentCue || isCanonicalCurrentContext(line)) {
        collectVersionMatchesOnLine(line, SCHEMA_VERSION_LITERAL_RE, idx + 1, context);
      }
      continue;
    }

    if (line.trim().length > 0) {
      lastProseLine = line;
    }
    if (!HISTORICAL_VERSION_GUARD_RE.test(line)) {
      collectVersionMatchesOnLine(line, CURRENT_VERSION_PROSE_RE, idx + 1, context);
    }
    if (isCanonicalCurrentContext(line)) {
      collectVersionMatchesOnLine(line, SCHEMA_VERSION_LITERAL_RE, idx + 1, context);
    }
  }
  return violations;
}

function listNavUrlTestFiles(root, relativeDir) {
  const absoluteDir = resolve(root, relativeDir);
  if (!existsSync(absoluteDir)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.svelte-kit') {
      continue;
    }
    const childRel = normalizeDocPath(join(relativeDir, entry.name));
    if (entry.isDirectory()) {
      results.push(...listNavUrlTestFiles(root, childRel));
      continue;
    }
    if (entry.isFile() && TEST_FILE_NAME_RE.test(entry.name)) {
      results.push({ path: childRel, content: readFileSync(resolve(root, childRel), 'utf8') });
    }
  }
  return results;
}

function collectDocNavUrlRules(docs) {
  const rules = new Map();
  for (const doc of docs) {
    if (isExcludedDocPath(doc.path)) {
      continue;
    }
    let fenceMarker = null;
    const lines = doc.content.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const fence = nextFenceState(fenceMarker, lines[idx]);
      fenceMarker = fence.marker;
      if (fence.toggled || fence.inFence) {
        continue;
      }
      for (const match of lines[idx].matchAll(NAV_URL_RULE_ID_RE)) {
        if (!rules.has(match[0])) {
          rules.set(match[0], { path: normalizeDocPath(doc.path), line: idx + 1 });
        }
      }
    }
  }
  return rules;
}

function collectTestNavUrlRefs(testFiles) {
  const refs = new Map();
  for (const file of testFiles) {
    const lines = file.content.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      for (const titleMatch of lines[idx].matchAll(TEST_TITLE_RE)) {
        for (const idMatch of titleMatch.groups.title.matchAll(NAV_URL_RULE_ID_RE)) {
          const id = idMatch[0];
          const list = refs.get(id) ?? [];
          list.push({ path: normalizeDocPath(file.path), line: idx + 1 });
          refs.set(id, list);
        }
      }
    }
  }
  return refs;
}

export function findNavUrlRuleViolations(docs, testFiles) {
  const docRules = collectDocNavUrlRules(docs);
  const testRefs = collectTestNavUrlRefs(testFiles);
  const violations = [];
  for (const [id, loc] of docRules) {
    if (!testRefs.has(id)) {
      violations.push({ rule: 'nav-url-rule-untested', path: loc.path, line: loc.line, id });
    }
  }
  for (const [id, locs] of testRefs) {
    if (docRules.has(id)) {
      continue;
    }
    for (const loc of locs) {
      violations.push({ rule: 'nav-url-rule-undefined', path: loc.path, line: loc.line, id });
    }
  }
  return violations;
}

function compareViolations(a, b) {
  if (a.rule !== b.rule) {
    return a.rule.localeCompare(b.rule);
  }
  if (a.path !== b.path) {
    return a.path.localeCompare(b.path);
  }
  return a.line - b.line;
}

export function evaluateDocsConsistency(docs, options) {
  const { prohibitedTerms, versionBounds, root, validScripts } = options;
  const violations = [];
  let checkedFiles = 0;

  for (const doc of docs) {
    if (isExcludedDocPath(doc.path)) {
      continue;
    }
    checkedFiles++;
    violations.push(...findLegacyTermViolations(doc.path, doc.content, prohibitedTerms));
    violations.push(...findVersionDriftViolations(doc.path, doc.content, versionBounds));
    if (root) {
      violations.push(...findBrokenLinkViolations(doc.path, doc.content, root));
      violations.push(...findStaleSourcePathViolations(doc.path, doc.content, root));
    }
    if (validScripts) {
      violations.push(...findUnknownCommandViolations(doc.path, doc.content, validScripts));
    }
  }

  if (options.testFiles) {
    violations.push(...findNavUrlRuleViolations(docs, options.testFiles));
  }

  violations.sort(compareViolations);
  return {
    ok: violations.length === 0,
    checkedFiles,
    expectedSchemaVersion: versionBounds.current,
    prohibitedTerms: prohibitedTerms.map((item) => item.term),
    violations,
  };
}

function readPackageScripts(root) {
  const pkgPath = resolve(root, PACKAGE_JSON_PATH);
  if (!existsSync(pkgPath)) {
    return null;
  }
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return new Set(Object.keys(pkg.scripts ?? {}));
}

export function checkDocsConsistency(options = {}) {
  const root = options.root ?? process.cwd();
  const contextText = readFileSync(resolve(root, CONTEXT_DOC_PATH), 'utf8');
  const versionBoundsText = readFileSync(resolve(root, VERSION_BOUNDS_PATH), 'utf8');
  const prohibitedTerms = parseProhibitedLegacyTerms(contextText);
  const versionBounds = parseVersionBounds(versionBoundsText);
  const validScripts = options.validScripts ?? readPackageScripts(root);
  const docPaths = options.docPaths ?? collectActiveDocPaths(root);
  const docs = docPaths.map((relPath) => ({
    path: normalizeDocPath(relPath),
    content: readFileSync(resolve(root, relPath), 'utf8'),
  }));
  const testFiles = options.testFiles ?? [
    ...listNavUrlTestFiles(root, 'packages'),
    ...listNavUrlTestFiles(root, 'apps'),
  ];
  return evaluateDocsConsistency(docs, {
    prohibitedTerms,
    versionBounds,
    root,
    validScripts,
    testFiles,
  });
}

export function formatViolation(violation) {
  if (violation.rule === 'prohibited-legacy-term') {
    const preferred =
      violation.preferred.length > 0 ? ` (use ${violation.preferred.join(' / ')})` : '';
    return `[prohibited-legacy-term] ${violation.path}:${violation.line}: prohibited ${violation.kind} "${violation.term}"${preferred} -> ${violation.excerpt}`;
  }
  if (violation.rule === 'broken-relative-link') {
    return `[broken-relative-link] ${violation.path}:${violation.line}: target "${violation.target}" does not exist -> ${violation.excerpt}`;
  }
  if (violation.rule === 'stale-source-path') {
    return `[stale-source-path] ${violation.path}:${violation.line}: referenced path "${violation.target}" does not exist -> ${violation.excerpt}`;
  }
  if (violation.rule === 'unknown-pnpm-script') {
    return `[unknown-pnpm-script] ${violation.path}:${violation.line}: "pnpm ${violation.target}" is not defined in root package.json -> ${violation.excerpt}`;
  }
  if (violation.rule === 'nav-url-rule-untested') {
    return `[nav-url-rule-untested] ${violation.path}:${violation.line}: rule "${violation.id}" is not referenced by any test title`;
  }
  if (violation.rule === 'nav-url-rule-undefined') {
    return `[nav-url-rule-undefined] ${violation.path}:${violation.line}: test title references undefined rule "${violation.id}"`;
  }
  const { path, line, found, expected, excerpt } = violation;
  return `[schema-version-drift] ${path}:${line}: found "${found}", expected current schemaVersion "${expected}" -> ${excerpt}`;
}

export function formatDocsConsistencyReport(result) {
  const header = [
    `Docs consistency: checked ${result.checkedFiles} active docs`,
    `(schemaVersion ${result.expectedSchemaVersion}, ${result.prohibitedTerms.length} legacy terms),`,
    `${result.violations.length} violation(s).`,
  ].join(' ');
  if (result.ok) {
    return header;
  }
  return [header, ...result.violations.map((item) => `  - ${formatViolation(item)}`)].join('\n');
}

function main(argv = process.argv.slice(2)) {
  if (argv.length > 0) {
    process.stderr.write(`Unknown argument(s): ${argv.join(', ')}\n`);
    process.exitCode = 2;
    return;
  }
  const result = checkDocsConsistency();
  const report = formatDocsConsistencyReport(result);
  if (result.ok) {
    process.stdout.write(`${report}\n`);
  } else {
    process.stderr.write(`${report}\n`);
    process.exitCode = 1;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
