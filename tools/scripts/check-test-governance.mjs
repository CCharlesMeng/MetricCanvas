import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LEDGER_PATH = 'tools/scripts/test-health-ledger.json';
export const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.scratch',
  'dist',
  'build',
  '.svelte-kit',
  '.worktrees',
  'coverage',
  'test-results',
  'playwright-report',
]);
const TEST_FILE_RE = /\.(?:test|spec|browser)\.(?:ts|mjs|js)$|(?:[-.]browser)\.mjs$/;
const BROWSER_TEST_RE = /\.(?:spec|browser)\.ts$|(?:[-.]browser)\.mjs$/;
const PROD_SRC_RE = /^(?:packages|apps)\/(?:engine\/)?[^/]+\/src\//;
const FORBIDDEN_FOCUS_RE = /\b(?:test|it|describe)\.(?:skip|only)\s*\(|\btest\.fixme\s*\(/;
const WAIT_FOR_TIMEOUT_RE = /\bwaitForTimeout\s*\(/;
const BROWSER_SETTIMEOUT_RE = /new\s+Promise\s*\([\s\S]{0,60}setTimeout/;
const ALLOW_ASSERTION_CHANGE_RE = /\bfloor-allow:\s*\S+|@test-governance-allow-assertion-change:/;
const STRICT_MATCHER_RE =
  /\.(?:toBe|toEqual|toStrictEqual|toHaveText|toContainEqual|toHaveAttribute|toHaveURL)\s*\(/;
const VACUOUS_MATCHER_RE = /\.(?:toBeDefined|toBeTruthy)\s*\(|\bnot\.toThrow\s*\(/;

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
  if (!existsSync(fullDir)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(fullDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const rel = normalizePath(relativeDir ? join(relativeDir, entry.name) : entry.name);
    if (entry.isDirectory()) {
      results.push(...collectWorkspaceTestFiles(cwd, rel));
      continue;
    }
    if (entry.isFile() && isTestFile(rel)) {
      results.push(rel);
    }
  }
  return results.sort((a, b) => a.localeCompare(b));
}

function checkOneWayRatchet(rule, actualPaths, debtList) {
  const actualSet = new Set(actualPaths);
  const debtSet = new Set(debtList);
  const violations = [];
  const stale = [];
  for (const filePath of actualPaths) {
    if (!debtSet.has(filePath)) {
      violations.push({ rule, path: filePath, detail: `new ${rule} is disallowed` });
    }
  }
  for (const filePath of debtList) {
    if (!actualSet.has(filePath)) {
      stale.push({
        rule,
        path: filePath,
        detail: `${filePath} no longer triggers ${rule}; run \`pnpm sync\` to tighten ${LEDGER_PATH}`,
      });
    }
  }
  return { violations, stale };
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
    if (WAIT_FOR_TIMEOUT_RE.test(entry.content)) {
      waitForTimeoutHits.push(filePath);
    }
    if (isBrowserTestFile(filePath) && BROWSER_SETTIMEOUT_RE.test(entry.content)) {
      browserSetTimeoutHits.push(filePath);
    }
  }
  const waitRatchet = checkOneWayRatchet(
    'forbidden-wait-for-timeout',
    waitForTimeoutHits,
    debt.waitForTimeout ?? [],
  );
  const setTimeoutRatchet = checkOneWayRatchet(
    'forbidden-browser-settimeout',
    browserSetTimeoutHits,
    debt.browserSetTimeout ?? [],
  );
  violations.push(...waitRatchet.violations, ...setTimeoutRatchet.violations);
  const staleDebt = [...waitRatchet.stale, ...setTimeoutRatchet.stale];
  return {
    ok: violations.length === 0,
    checkedFiles: entries.length,
    waitForTimeoutCount: waitForTimeoutHits.length,
    browserSetTimeoutCount: browserSetTimeoutHits.length,
    waitForTimeoutHits,
    browserSetTimeoutHits,
    staleDebt,
    violations,
  };
}

export function tightenTestHealthDebt(cwd = process.cwd()) {
  const ledgerPath = resolve(cwd, LEDGER_PATH);
  const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  const files = collectWorkspaceTestFiles(cwd);
  const entries = files.map((filePath) => ({
    path: filePath,
    content: readFileSync(resolve(cwd, filePath), 'utf8'),
  }));
  const result = evaluateStaticTestRules(entries, ledger.debt ?? {});
  const activeWait = new Set(result.waitForTimeoutHits);
  const activeSetTimeout = new Set(result.browserSetTimeoutHits);
  const prevWait = ledger.debt?.waitForTimeout ?? [];
  const prevSetTimeout = ledger.debt?.browserSetTimeout ?? [];
  const nextWait = prevWait.filter((item) => activeWait.has(item));
  const nextSetTimeout = prevSetTimeout.filter((item) => activeSetTimeout.has(item));
  const changed =
    nextWait.length !== prevWait.length || nextSetTimeout.length !== prevSetTimeout.length;
  if (changed) {
    const updated = {
      ...ledger,
      debt: {
        ...ledger.debt,
        waitForTimeout: nextWait,
        browserSetTimeout: nextSetTimeout,
      },
    };
    writeFileSync(ledgerPath, `${JSON.stringify(updated, null, 2)}\n`);
  }
  return {
    changed,
    removedCount:
      prevWait.length - nextWait.length + (prevSetTimeout.length - nextSetTimeout.length),
  };
}

function splitDiffByFile(diffText) {
  const chunks = [];
  let current = null;
  for (const line of diffText.split(/\r?\n/)) {
    const header = line.match(/^diff --git a\/(?<oldPath>.+) b\/(?<newPath>.+)$/);
    if (header) {
      current = {
        oldPath: normalizePath(header.groups.oldPath),
        newPath: normalizePath(header.groups.newPath),
        added: [],
        removed: [],
        isNew: false,
        isDeleted: false,
      };
      chunks.push(current);
      continue;
    }
    if (!current) {
      continue;
    }
    if (line === '--- /dev/null') {
      current.isNew = true;
      continue;
    }
    if (line === '+++ /dev/null') {
      current.isDeleted = true;
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++ ')) {
      current.added.push(line.slice(1));
      continue;
    }
    if (line.startsWith('-') && !line.startsWith('--- ')) {
      current.removed.push(line.slice(1));
    }
  }
  return chunks;
}

function countMatches(lines, regex) {
  let count = 0;
  for (const line of lines) {
    const matches = line.match(regex);
    if (matches) {
      count += matches.length;
    }
  }
  return count;
}

function inspectModifiedTestChunk(chunk, prodSrcChanged) {
  const violations = [];
  const addedText = chunk.added.join('\n');
  if (FORBIDDEN_FOCUS_RE.test(addedText)) {
    violations.push({
      rule: 'diff-added-skip-or-only',
      path: chunk.newPath,
      detail: 'PR diff adds skip/only/fixme',
    });
  }
  if (WAIT_FOR_TIMEOUT_RE.test(addedText)) {
    violations.push({
      rule: 'diff-added-wait-for-timeout',
      path: chunk.newPath,
      detail: 'PR diff adds waitForTimeout',
    });
  }
  if (!prodSrcChanged || chunk.isNew || chunk.isDeleted) {
    return violations;
  }
  if (ALLOW_ASSERTION_CHANGE_RE.test(addedText)) {
    return violations;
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
    if (!isTestFile(chunk.newPath)) {
      continue;
    }
    violations.push(...inspectModifiedTestChunk(chunk, prodSrcChanged));
  }
  return { ok: violations.length === 0, prodSrcChanged, violations };
}

export class GitBaseError extends Error {}

function runGit(cwd, args) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const detail = String(error.stderr || error.message).trim();
    throw new GitBaseError(detail, { cause: error });
  }
}

const ZERO_SHA = /^0+$/;

function isShallowRepository(cwd) {
  try {
    return runGit(cwd, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
  } catch {
    return false;
  }
}

/** Returns the diff text plus the range actually audited (three-dot, or direct base..HEAD on shallow clones). */
export function readGitDiff(cwd, baseRef) {
  const hint =
    'fetch the base commit (e.g. `git fetch origin <base>`, or actions/checkout fetch-depth: 0) or fix the git environment';
  try {
    runGit(cwd, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`]);
  } catch (error) {
    throw new GitBaseError(
      `base ref "${baseRef}" is not readable (${error.message || 'unknown ref or git unavailable'}); ${hint}.`,
    );
  }
  let range = `${baseRef}...HEAD`;
  try {
    runGit(cwd, ['merge-base', baseRef, 'HEAD']);
  } catch (error) {
    // CI checks out depth 1 and fetches the base commit alone; a direct diff then equals the PR change.
    if (!isShallowRepository(cwd)) {
      throw new GitBaseError(
        `base ref "${baseRef}" has no common ancestor with HEAD (${error.message || 'unrelated history'}); ${hint}.`,
      );
    }
    range = `${baseRef}..HEAD (shallow clone, direct diff)`;
  }
  const diffArgs = range.includes('...') ? [`${baseRef}...HEAD`] : [baseRef, 'HEAD'];
  try {
    return { text: runGit(cwd, ['diff', '--unified=0', ...diffArgs]), range };
  } catch (error) {
    throw new GitBaseError(`git diff against "${baseRef}" failed (${error.message}); ${hint}.`);
  }
}

function parseCliArgs(argv) {
  let baseRef = process.env.METRICCANVAS_TEST_BASE ?? '';
  // GitHub sends an all-zero `before` when a branch is first pushed: there is no base to audit.
  if (ZERO_SHA.test(baseRef)) {
    baseRef = '';
  }
  const baseIdx = argv.indexOf('--base');
  if (baseIdx !== -1 && argv[baseIdx + 1]) {
    baseRef = argv[baseIdx + 1];
  }
  const writeDebt = argv.includes('--write-debt');
  const requireBase =
    argv.includes('--require-base') || process.env.METRICCANVAS_REQUIRE_TEST_BASE === '1';
  return { baseRef, writeDebt, requireBase };
}

function main(argv = process.argv.slice(2)) {
  const cwd = process.cwd();
  const { baseRef, writeDebt, requireBase } = parseCliArgs(argv);
  if (writeDebt) {
    const tightened = tightenTestHealthDebt(cwd);
    const debtMessage = tightened.changed
      ? `Test health ledger tightened (${tightened.removedCount} resolved entry(s) pruned).`
      : 'Test health ledger already tight.';
    process.stdout.write(`${debtMessage}\n`);
    return;
  }
  const ledger = JSON.parse(readFileSync(resolve(cwd, LEDGER_PATH), 'utf8'));
  const files = collectWorkspaceTestFiles(cwd);
  const entries = files.map((filePath) => ({
    path: filePath,
    content: readFileSync(resolve(cwd, filePath), 'utf8'),
  }));
  const staticResult = evaluateStaticTestRules(entries, ledger.debt ?? {});
  if (!baseRef && requireBase) {
    process.stderr.write(
      'Test governance: a diff audit is required but no base was given; pass --base <ref> or set METRICCANVAS_TEST_BASE (fetch the base commit first).\n',
    );
    process.exitCode = 2;
    return;
  }
  let diffResult = { ok: true, violations: [] };
  let auditNote = 'Diff audit: skipped (no base specified; static checks only).';
  if (baseRef) {
    let diffText;
    let range;
    try {
      ({ text: diffText, range } = readGitDiff(cwd, baseRef));
    } catch (error) {
      if (!(error instanceof GitBaseError)) {
        throw error;
      }
      process.stderr.write(`Test governance: diff audit failed: ${error.message}\n`);
      process.exitCode = 2;
      return;
    }
    diffResult = evaluateTestTamperingDiff(diffText);
    const changed = splitDiffByFile(diffText).length;
    auditNote = `Diff audit: audited ${range}, ${changed} changed file(s)${changed === 0 ? ' (empty diff)' : ''}.`;
  }
  const violations = [...staticResult.violations, ...diffResult.violations];
  process.stdout.write(
    `Test governance: checked ${staticResult.checkedFiles} test files, ${violations.length} violation(s).\n`,
  );
  process.stdout.write(`${auditNote}\n`);
  if (staticResult.staleDebt.length > 0) {
    process.stderr.write(
      `[advisory] ${staticResult.staleDebt.length} resolved test debt entry(s) in ${LEDGER_PATH}; run \`pnpm sync\` to tighten.\n`,
    );
  }
  if (violations.length > 0) {
    for (const item of violations) {
      process.stderr.write(`  - [${item.rule}] ${item.path}: ${item.detail}\n`);
    }
    process.exitCode = 1;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
