import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LEDGER_PATH = 'tools/scripts/test-health-ledger.json';
export const SKIP_DIRS = new Set(['node_modules', '.git', '.scratch', 'dist', 'build', '.svelte-kit', '.worktrees', 'coverage', 'test-results', 'playwright-report']);
const TEST_FILE_RE = /\.(?:test|spec|browser)\.(?:ts|mjs|js)$|(?:[-.]browser)\.mjs$/;
const BROWSER_TEST_RE = /\.(?:spec|browser)\.ts$|(?:[-.]browser)\.mjs$/;
const PROD_SRC_RE = /^(?:packages|apps)\/(?:engine\/)?[^/]+\/src\//;
const FORBIDDEN_FOCUS_RE = /\b(?:test|it|describe)\.(?:skip|only)\s*\(|\btest\.fixme\s*\(/;
const WAIT_FOR_TIMEOUT_RE = /\bwaitForTimeout\s*\(/;
const BROWSER_SETTIMEOUT_RE = /new\s+Promise\s*\([\s\S]{0,60}setTimeout/;
const ALLOW_ASSERTION_CHANGE_RE = /@test-governance-allow-assertion-change:/;
const STRICT_MATCHER_RE = /\.(?:toBe|toEqual|toStrictEqual|toHaveText|toContainEqual|toHaveAttribute|toHaveURL)\s*\(/;
const VACUOUS_MATCHER_RE = /\.(?:toBeDefined|toBeTruthy)\s*\(|\bnot\.toThrow\s*\(/;
const EXPECT_CALL_RE = /\bexpect\s*\(/g;
const TEST_CASE_RE = /\b(?:it|test)(?:\.each\([^)]*\))?\s*\(/g;
const DAY_MS = 86_400_000;

export function normalizePath(filePath) {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isTestFile(filePath) {
  return TEST_FILE_RE.test(normalizePath(filePath));
}

export function isBrowserTestFile(filePath) {
  return BROWSER_TEST_RE.test(normalizePath(filePath));
}

export function collectWorkspaceTestFiles(cwd = process.cwd(), relativeDir = '') {
  const fullDir = relativeDir ? resolve(cwd, relativeDir) : cwd;
  if (!existsSync(fullDir)) return [];
  const results = [];
  for (const entry of readdirSync(fullDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = normalizePath(relativeDir ? join(relativeDir, entry.name) : entry.name);
    if (entry.isDirectory()) {
      results.push(...collectWorkspaceTestFiles(cwd, rel));
    } else if (entry.isFile() && isTestFile(rel)) {
      results.push(rel);
    }
  }
  return results.sort((a, b) => a.localeCompare(b));
}

function checkRatchetRule(rule, actualPaths, debtList) {
  const actualSet = new Set(actualPaths);
  const debtSet = new Set(debtList);
  const violations = [];
  for (const filePath of actualPaths) {
    if (!debtSet.has(filePath)) {
      violations.push({ rule, path: filePath, detail: `new ${rule} is disallowed` });
    }
  }
  for (const filePath of debtList) {
    if (!actualSet.has(filePath)) {
      violations.push({
        rule: 'stale-governance-debt',
        path: filePath,
        detail: `${filePath} no longer triggers ${rule}; tighten ${LEDGER_PATH}`,
      });
    }
  }
  return violations;
}

export function evaluateStaticTestRules(entries, debt) {
  const violations = [];
  const waitForTimeoutHits = [];
  const browserSetTimeoutHits = [];
  for (const entry of entries) {
    const filePath = normalizePath(entry.path);
    if (FORBIDDEN_FOCUS_RE.test(entry.content)) {
      violations.push({
        rule: 'forbidden-skip-or-only',
        path: filePath,
        detail: 'skip/only/fixme is disallowed across repository tests',
      });
    }
    if (WAIT_FOR_TIMEOUT_RE.test(entry.content)) waitForTimeoutHits.push(filePath);
    if (isBrowserTestFile(filePath) && BROWSER_SETTIMEOUT_RE.test(entry.content)) {
      browserSetTimeoutHits.push(filePath);
    }
  }
  violations.push(...checkRatchetRule('forbidden-wait-for-timeout', waitForTimeoutHits, debt.waitForTimeout ?? []));
  violations.push(...checkRatchetRule('forbidden-browser-settimeout', browserSetTimeoutHits, debt.browserSetTimeout ?? []));
  return {
    ok: violations.length === 0,
    checkedFiles: entries.length,
    waitForTimeoutCount: waitForTimeoutHits.length,
    browserSetTimeoutCount: browserSetTimeoutHits.length,
    violations,
  };
}

function splitDiffByFile(diffText) {
  const chunks = [];
  let current = null;
  for (const line of diffText.split(/\r?\n/)) {
    const header = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (header) {
      current = { oldPath: normalizePath(header[1]), newPath: normalizePath(header[2]), added: [], removed: [], isNew: false, isDeleted: false };
      chunks.push(current);
      continue;
    }
    if (!current) continue;
    if (line === '--- /dev/null') current.isNew = true;
    else if (line === '+++ /dev/null') current.isDeleted = true;
    else if (line.startsWith('+') && !line.startsWith('+++ ')) current.added.push(line.slice(1));
    else if (line.startsWith('-') && !line.startsWith('--- ')) current.removed.push(line.slice(1));
  }
  return chunks;
}

function countMatches(lines, regex) {
  let count = 0;
  for (const line of lines) {
    const matches = line.match(regex);
    if (matches) count += matches.length;
  }
  return count;
}

function inspectModifiedTestChunk(chunk, prodSrcChanged) {
  const violations = [];
  const addedText = chunk.added.join('\n');
  if (FORBIDDEN_FOCUS_RE.test(addedText)) {
    violations.push({ rule: 'diff-added-skip-or-only', path: chunk.newPath, detail: 'PR diff adds skip/only/fixme' });
  }
  if (WAIT_FOR_TIMEOUT_RE.test(addedText)) {
    violations.push({ rule: 'diff-added-wait-for-timeout', path: chunk.newPath, detail: 'PR diff adds waitForTimeout' });
  }
  if (!prodSrcChanged || chunk.isNew || chunk.isDeleted || ALLOW_ASSERTION_CHANGE_RE.test(addedText)) {
    return violations;
  }
  const removedExpects = countMatches(chunk.removed, EXPECT_CALL_RE);
  const addedExpects = countMatches(chunk.added, EXPECT_CALL_RE);
  if (removedExpects > addedExpects) {
    violations.push({
      rule: 'tampering-reduced-assertions',
      path: chunk.newPath,
      detail: `expect() calls decreased (${removedExpects} removed vs ${addedExpects} added) alongside src/ edits`,
    });
  }
  const removedCases = countMatches(chunk.removed, TEST_CASE_RE);
  const addedCases = countMatches(chunk.added, TEST_CASE_RE);
  if (removedCases > addedCases) {
    violations.push({
      rule: 'tampering-removed-cases',
      path: chunk.newPath,
      detail: `test cases decreased (${removedCases} removed vs ${addedCases} added) alongside src/ edits`,
    });
  }
  const removedStrict = countMatches(chunk.removed, STRICT_MATCHER_RE);
  const addedStrict = countMatches(chunk.added, STRICT_MATCHER_RE);
  const addedVacuous = countMatches(chunk.added, VACUOUS_MATCHER_RE);
  const removedVacuous = countMatches(chunk.removed, VACUOUS_MATCHER_RE);
  if (removedStrict > addedStrict && addedVacuous > removedVacuous) {
    violations.push({
      rule: 'tampering-weakened-matcher',
      path: chunk.newPath,
      detail: 'strict assertion matcher replaced with weaker vacuous matcher alongside src/ edits',
    });
  }
  return violations;
}

export function evaluateTestTamperingDiff(diffText) {
  const chunks = splitDiffByFile(diffText);
  const prodSrcChanged = chunks.some((chunk) => PROD_SRC_RE.test(chunk.newPath));
  const violations = [];
  for (const chunk of chunks) {
    if (!isTestFile(chunk.newPath)) continue;
    violations.push(...inspectModifiedTestChunk(chunk, prodSrcChanged));
  }
  return { ok: violations.length === 0, prodSrcChanged, violations };
}

export function evaluateLedgerFreshness(ledger, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const lastAt = new Date(ledger.lastAuditAt);
  const daysSince = Math.max(0, Math.floor((now.getTime() - lastAt.getTime()) / DAY_MS));
  const commitsSince = options.commitsSince ?? null;
  const thresholds = ledger.thresholds ?? { advisoryDays: 14, advisoryCommits: 30, strictDays: 30, strictCommits: 80 };
  const isOverdue =
    daysSince > thresholds.strictDays ||
    (commitsSince !== null && commitsSince > thresholds.strictCommits);
  const isAdvisory =
    daysSince > thresholds.advisoryDays ||
    (commitsSince !== null && commitsSince > thresholds.advisoryCommits);
  const status = isOverdue ? 'overdue' : isAdvisory ? 'advisory' : 'ok';
  const commitText = commitsSince === null ? 'unknown commits' : `${commitsSince} commits`;
  const message =
    status === 'ok'
      ? `Test health ledger fresh (${daysSince}d, ${commitText}).`
      : `[TEST-HEALTH ${status.toUpperCase()}] Last audit was ${daysSince}d / ${commitText} ago; run \`pnpm test:audit --write-ledger\` to prune test debt and refresh ${LEDGER_PATH}.`;
  return { status, daysSince, commitsSince, message };
}

function countCommitsSince(cwd, commitSha) {
  if (!commitSha) return null;
  try {
    const out = execFileSync('git', ['rev-list', '--count', `${commitSha}..HEAD`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const parsed = Number.parseInt(out, 10);
    return Number.isNaN(parsed) ? null : parsed;
  } catch {
    return null;
  }
}

function readGitDiff(cwd, baseRef) {
  try {
    return execFileSync('git', ['diff', '--unified=0', `${baseRef}...HEAD`], { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  } catch {
    return '';
  }
}

function parseCliArgs(argv) {
  const strictFreshness = argv.includes('--strict-freshness');
  let baseRef = process.env.METRICCANVAS_TEST_BASE ?? '';
  const baseIdx = argv.indexOf('--base');
  if (baseIdx !== -1 && argv[baseIdx + 1]) baseRef = argv[baseIdx + 1];
  return { strictFreshness, baseRef };
}

function appendStepSummary(text) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  try {
    appendFileSync(summaryPath, `\n${text}\n`);
  } catch {
    // Ignore non-writable summary paths locally.
  }
}

function main(argv = process.argv.slice(2)) {
  const cwd = process.cwd();
  const { strictFreshness, baseRef } = parseCliArgs(argv);
  const ledger = JSON.parse(readFileSync(resolve(cwd, LEDGER_PATH), 'utf8'));
  const files = collectWorkspaceTestFiles(cwd);
  const entries = files.map((filePath) => ({ path: filePath, content: readFileSync(resolve(cwd, filePath), 'utf8') }));
  const staticResult = evaluateStaticTestRules(entries, ledger.debt ?? {});
  const diffResult = baseRef ? evaluateTestTamperingDiff(readGitDiff(cwd, baseRef)) : { ok: true, violations: [] };
  const freshness = evaluateLedgerFreshness(ledger, { commitsSince: countCommitsSince(cwd, ledger.lastAuditCommit) });
  const violations = [...staticResult.violations, ...diffResult.violations];
  if (strictFreshness && freshness.status === 'overdue') {
    violations.push({ rule: 'overdue-test-health-audit', path: LEDGER_PATH, detail: freshness.message });
  }
  console.log(`Test governance: checked ${staticResult.checkedFiles} test files, ${violations.length} violation(s). ${freshness.message}`);
  if (freshness.status !== 'ok') appendStepSummary(`> ${freshness.message}`);
  if (violations.length > 0) {
    for (const item of violations) console.error(`  - [${item.rule}] ${item.path}: ${item.detail}`);
    process.exitCode = 1;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
