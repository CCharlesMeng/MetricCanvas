import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_FILE_BYTES = 1_000_000;
export const EVIDENCE_PREFIX = 'docs/evidence/';
export const ALLOWED_EVIDENCE_PATHS = new Set(['docs/evidence/README.md']);
export const ALLOWED_ROOT_FILES = new Set([
  '.gitattributes',
  '.gitignore',
  'AGENTS.md',
  'ARCHITECTURE.md',
  'CONTEXT.md',
  'PAGE-METADATA.md',
  'README.md',
  'biome.json',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
  'vitest.config.ts',
]);
export const ALLOWED_ROOT_DIRS = new Set([
  '.agents',
  '.github',
  'apps',
  'contracts',
  'docs',
  'metriccanvas-authoring',
  'packages',
  'pages',
  'service',
  'tests',
  'tools',
]);

const SRC_TREE_RE = /^(?:apps|packages)\/(?:engine\/)?[^/]+\/src\//;
const FORBIDDEN_SRC_ARTIFACT_RE =
  /(?:\/evidence\/|(?:^|\/)(?:verification\.md|complexity\.json|[^/]+-complexity-(?:before|after)\.json|[^/]+-browser\.json)$)/;
export const PLAYGROUND_TESTS_PREFIX = 'apps/playground/tests/';
const LEGACY_BROWSER_MJS_RE =
  /^(?:apps\/(?:playground|platform)\/tests|tests)\/.*(?:[-.]browser)\.mjs$/;
export const FROZEN_PLAYGROUND_BROWSER_MJS = new Set([
  'apps/playground/tests/charts/chart-constant-values-browser.mjs',
  'apps/playground/tests/charts/tab-multiple-tables-browser.mjs',
  'apps/playground/tests/charts/tab-table-filter-growth-browser.mjs',
  'apps/playground/tests/charts/tab-url-browser.mjs',
  'apps/playground/tests/core/authoring-evaluation-browser.mjs',
  'apps/playground/tests/core/authoring-percent-browser.mjs',
  'apps/playground/tests/core/dqe-request-timeout-browser.mjs',
  'apps/playground/tests/core/local-authoring-browser.mjs',
  'apps/playground/tests/data/global-benchmark-browser.mjs',
  'apps/playground/tests/data/operation-money-formats-browser.mjs',
  'apps/playground/tests/data/period-aggregation-browser.mjs',
  'apps/playground/tests/data/period-comparison-browser.mjs',
  'apps/playground/tests/data/period-comparison-query-page-browser.mjs',
  'apps/playground/tests/filters/hierarchy-zero-total-browser.mjs',
  'apps/playground/tests/filters/page-visibility-browser.mjs',
  'apps/playground/tests/filters/period-query-defaults.browser.mjs',
  'apps/playground/tests/filters/period-query-policy-browser.mjs',
  'apps/playground/tests/filters/quarter-query-browser.mjs',
  'apps/playground/tests/ioc-header/ioc-header-component-browser.mjs',
  'apps/playground/tests/ioc-header/ioc-header-selection-browser.mjs',
  'apps/playground/tests/ioc-header/ioc-header-showcase-browser.mjs',
  'apps/playground/tests/ioc-header/unified-header-browser.mjs',
  'apps/playground/tests/navigation/directory-navigation-browser.mjs',
  'apps/playground/tests/navigation/page-directory-browser.mjs',
  'apps/playground/tests/navigation/page-folders-browser.mjs',
  'apps/playground/tests/navigation/playground-routing-browser.mjs',
  'apps/playground/tests/report/report-pdf-appearance-browser.mjs',
  'apps/playground/tests/report/report-pdf-browser.mjs',
  'apps/playground/tests/report/report-pdf-continuous-browser.mjs',
  'apps/playground/tests/report/report-pdf-fidelity-browser.mjs',
  'apps/playground/tests/report/report-pdf-partial-browser.mjs',
  'apps/playground/tests/report/report-pdf-performance-browser.mjs',
  'apps/playground/tests/report/report-pdf-runtime-fidelity-browser.mjs',
  'apps/playground/tests/table/empty-supplement-key-browser.mjs',
  'apps/playground/tests/table/paged-union-composite-key-browser.mjs',
  'apps/playground/tests/table/paged-union-generated-key-browser.mjs',
  'apps/playground/tests/table/record-batch-timeout-browser.mjs',
  'apps/playground/tests/table/record-join-query-params-browser.mjs',
  'apps/playground/tests/table/record-row-budget-browser.mjs',
  'apps/playground/tests/table/row-expansion-cache-browser.mjs',
  'apps/playground/tests/table/table-column-export-browser.mjs',
  'apps/playground/tests/table/table-column-visibility-browser.mjs',
  'apps/playground/tests/table/table-data-recovery-browser.mjs',
  'apps/playground/tests/table/table-detail-width-browser.mjs',
  'apps/playground/tests/table/table-enhancements-browser.mjs',
  'apps/playground/tests/table/table-header-defaults-browser.mjs',
  'apps/playground/tests/table/table-header-params-browser.mjs',
  'apps/playground/tests/table/table-row-number-browser.mjs',
  'apps/playground/tests/table/table-search-options-browser.mjs',
]);
export const FROZEN_PLATFORM_BROWSER_MJS = new Set([
  'apps/platform/tests/microfrontend/debug-browser.mjs',
  'apps/platform/tests/microfrontend/pangu-deployment-browser.mjs',
  'apps/platform/tests/microfrontend/production-browser.mjs',
  'apps/platform/tests/workbench/actions-browser.mjs',
  'apps/platform/tests/workbench/apply-page-browser.mjs',
  'apps/platform/tests/workbench/authoring-browser.mjs',
  'apps/platform/tests/workbench/authoring-history-browser.mjs',
  'apps/platform/tests/workbench/authoring-language-browser.mjs',
  'apps/platform/tests/workbench/authoring-language-recovery-browser.mjs',
  'apps/platform/tests/workbench/authoring-publication-browser.mjs',
  'apps/platform/tests/workbench/authoring-recovery-browser.mjs',
  'apps/platform/tests/workbench/authoring-storage-browser.mjs',
  'apps/platform/tests/workbench/canvas-experience-browser.mjs',
  'apps/platform/tests/workbench/chart-value-browser.mjs',
  'apps/platform/tests/workbench/inline-parameter-browser.mjs',
  'apps/platform/tests/workbench/ioc-auto-back-browser.mjs',
  'apps/platform/tests/workbench/java-assets-browser.mjs',
  'apps/platform/tests/workbench/main-flow-browser.mjs',
  'apps/platform/tests/workbench/platform-management-browser.mjs',
  'apps/platform/tests/workbench/property-edit-browser.mjs',
  'apps/platform/tests/workbench/revision-preview-execution-browser.mjs',
]);
export const FROZEN_ROOT_BROWSER_MJS = new Set(['tests/dev-server-proxy-browser.mjs']);
export const FROZEN_LEGACY_BROWSER_MJS = new Set([
  ...FROZEN_PLAYGROUND_BROWSER_MJS,
  ...FROZEN_PLATFORM_BROWSER_MJS,
  ...FROZEN_ROOT_BROWSER_MJS,
]);

const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const SUBMODULE_MODE = '160000';

export function normalizeRepoPath(filePath) {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

function runGit(args, cwd, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
  });
}

function splitNulList(output) {
  return output.split('\0').filter(Boolean);
}

function readFileByteSize(cwd, filePath) {
  try {
    const stat = lstatSync(resolve(cwd, filePath));
    if (!stat.isFile() && !stat.isSymbolicLink()) return null;
    return stat.size;
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') return null;
    throw error;
  }
}

export function readTrackedEntries(cwd = process.cwd()) {
  const paths = splitNulList(runGit(['ls-files', '-z'], cwd));
  const entries = [];
  for (const filePath of paths) {
    const size = readFileByteSize(cwd, filePath);
    if (size === null) continue;
    entries.push({ path: normalizeRepoPath(filePath), size });
  }
  return entries;
}

export function parseStageIndex(raw) {
  const index = new Map();
  for (const record of splitNulList(raw)) {
    const tabIndex = record.indexOf('\t');
    if (tabIndex === -1) continue;
    const [mode, oid] = record.slice(0, tabIndex).split(' ');
    if (!mode || !oid || mode === SUBMODULE_MODE) continue;
    const filePath = normalizeRepoPath(record.slice(tabIndex + 1));
    index.set(filePath, { mode, oid });
  }
  return index;
}

function readBlobSizes(oids, cwd) {
  if (oids.length === 0) return [];
  const raw = runGit(['cat-file', '--batch-check=%(objectsize)'], cwd, `${oids.join('\n')}\n`);
  return raw
    .trimEnd()
    .split('\n')
    .map((line) => Number.parseInt(line, 10));
}

export function readStagedEntries(cwd = process.cwd()) {
  const stagedPaths = splitNulList(
    runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], cwd),
  ).map(normalizeRepoPath);
  if (stagedPaths.length === 0) return [];

  const stageIndex = parseStageIndex(runGit(['ls-files', '--stage', '-z'], cwd));
  const stagedBlobs = [];
  for (const filePath of stagedPaths) {
    const meta = stageIndex.get(filePath);
    if (!meta) continue;
    stagedBlobs.push({ path: filePath, oid: meta.oid });
  }

  const sizes = readBlobSizes(
    stagedBlobs.map((item) => item.oid),
    cwd,
  );
  return stagedBlobs.map((item, idx) => ({ path: item.path, size: sizes[idx] }));
}

function compareViolations(a, b) {
  if (a.rule !== b.rule) return a.rule.localeCompare(b.rule);
  return a.path.localeCompare(b.path);
}

function checkRootEntry(normalized, allowedRootFiles, allowedRootDirs) {
  const slashIndex = normalized.indexOf('/');
  if (slashIndex === -1) {
    if (!allowedRootFiles.has(normalized)) {
      return { rule: 'forbidden-root-entry', path: normalized };
    }
    return null;
  }
  const topDir = normalized.slice(0, slashIndex);
  if (!allowedRootDirs.has(topDir)) {
    return { rule: 'forbidden-root-entry', path: normalized };
  }
  return null;
}

export function isForbiddenSrcArtifact(normalized) {
  return SRC_TREE_RE.test(normalized) && FORBIDDEN_SRC_ARTIFACT_RE.test(normalized);
}

export function isForbiddenLegacyBrowserMjs(
  normalized,
  frozenLegacyBrowserMjs = FROZEN_LEGACY_BROWSER_MJS,
) {
  return LEGACY_BROWSER_MJS_RE.test(normalized) && !frozenLegacyBrowserMjs.has(normalized);
}

function collectEntryViolations(entry, options) {
  const normalized = normalizeRepoPath(entry.path);
  const items = [];
  if (entry.size > options.maxBytes) {
    items.push({
      rule: 'max-file-size',
      path: normalized,
      size: entry.size,
      limit: options.maxBytes,
    });
  }
  if (normalized.startsWith(EVIDENCE_PREFIX) && !options.allowedEvidencePaths.has(normalized)) {
    items.push({ rule: 'forbidden-evidence-path', path: normalized });
  }
  if (isForbiddenSrcArtifact(normalized)) {
    items.push({ rule: 'forbidden-src-artifact', path: normalized });
  }
  if (isForbiddenLegacyBrowserMjs(normalized, options.frozenPlaygroundBrowserMjs)) {
    items.push({ rule: 'forbidden-legacy-browser-mjs', path: normalized });
  }
  if (options.enforceRootAllowlist) {
    const rootViolation = checkRootEntry(normalized, options.allowedRootFiles, options.allowedRootDirs);
    if (rootViolation) items.push(rootViolation);
  }
  return items;
}

export function evaluateRepoHygiene(entries, options = {}) {
  const resolved = {
    maxBytes: options.maxBytes ?? MAX_FILE_BYTES,
    allowedEvidencePaths: options.allowedEvidencePaths ?? ALLOWED_EVIDENCE_PATHS,
    enforceRootAllowlist: options.enforceRootAllowlist ?? false,
    allowedRootFiles: options.allowedRootFiles ?? ALLOWED_ROOT_FILES,
    allowedRootDirs: options.allowedRootDirs ?? ALLOWED_ROOT_DIRS,
    frozenPlaygroundBrowserMjs:
      options.frozenLegacyBrowserMjs ??
      options.frozenPlaygroundBrowserMjs ??
      FROZEN_LEGACY_BROWSER_MJS,
  };
  const violations = entries.flatMap((entry) => collectEntryViolations(entry, resolved));

  violations.sort(compareViolations);
  return {
    ok: violations.length === 0,
    checkedFiles: entries.length,
    violations,
  };
}

export function formatViolation(violation) {
  if (violation.rule === 'max-file-size') {
    return `[max-file-size] ${violation.path}: ${violation.size} bytes exceeds limit of ${violation.limit} bytes`;
  }
  if (violation.rule === 'forbidden-root-entry') {
    return `[forbidden-root-entry] ${violation.path}: root files/directories must belong to the repository root allowlist`;
  }
  if (violation.rule === 'forbidden-src-artifact') {
    return `[forbidden-src-artifact] ${violation.path}: verification/evidence artifacts must not be tracked under src/`;
  }
  if (violation.rule === 'forbidden-legacy-browser-mjs') {
    return `[forbidden-legacy-browser-mjs] ${violation.path}: legacy *-browser.mjs scripts are frozen repo-wide; write new browser tests as Playwright *.browser.ts`;
  }
  return `[forbidden-evidence-path] ${violation.path}: files under ${EVIDENCE_PREFIX} are disallowed except docs/evidence/README.md`;
}

export function formatHygieneReport(result, mode = 'tracked') {
  const header = `Repo hygiene (${mode}): checked ${result.checkedFiles} files, ${result.violations.length} violation(s).`;
  if (result.ok) return header;
  return [header, ...result.violations.map((item) => `  - ${formatViolation(item)}`)].join('\n');
}

export function checkRepoHygiene(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const staged = Boolean(options.staged);
  const entries = staged ? readStagedEntries(cwd) : readTrackedEntries(cwd);
  return evaluateRepoHygiene(entries, {
    maxBytes: options.maxBytes ?? MAX_FILE_BYTES,
    allowedEvidencePaths: options.allowedEvidencePaths ?? ALLOWED_EVIDENCE_PATHS,
    enforceRootAllowlist: options.enforceRootAllowlist ?? true,
    allowedRootFiles: options.allowedRootFiles,
    allowedRootDirs: options.allowedRootDirs,
    frozenPlaygroundBrowserMjs: options.frozenPlaygroundBrowserMjs,
  });
}

function main(argv = process.argv.slice(2)) {
  const staged = argv.includes('--staged');
  const unknownFlags = argv.filter((arg) => arg !== '--staged');
  if (unknownFlags.length > 0) {
    console.error(`Unknown argument(s): ${unknownFlags.join(', ')}`);
    process.exitCode = 2;
    return;
  }

  const mode = staged ? 'staged' : 'tracked';
  const result = checkRepoHygiene({ staged });
  const report = formatHygieneReport(result, mode);
  if (result.ok) {
    console.log(report);
  } else {
    console.error(report);
    process.exitCode = 1;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
