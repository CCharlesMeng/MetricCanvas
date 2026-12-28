#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_BASE_REF = 'origin/main';

const IGNORED_DIR_RE =
  /(?:^|\/)(?:node_modules|dist|\.scratch|artifacts|test-results|\.svelte-kit)(?:\/|$)/;
const BINARY_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|tar|woff2?|ttf|eot|otf|wasm|mp4|mov|webm|mp3|wav|exe|dll|so|dylib|pyc|class|jar)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:test_[^/]+\.py|[^/]+\.(?:test|spec|browser)\.[^/]+)$/;
const NON_PROD_PATH_RE = /(?:^|\/)(?:tests?|fixtures?|__fixtures__|__tests__|test-harness)(?:\/|$)/;
const GENERATED_AUTHORING_BUNDLE_RE =
  /^metriccanvas-authoring\/(?:scripts\/page-validation-bridge\.mjs|skill\/[^/]+\/scripts\/[^/]+\.mjs)$/;
const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?|svelte|py)$/;
const TS_OR_SVELTE_RE = /\.(?:[cm]?tsx?|svelte)$/;
const DTS_RE = /\.d\.[cm]?ts$/;
const FLOOR_ALLOW_RE = /\bfloor-allow:\s*\S+/;
const COMMENT_LINE_RE = /^\s*(?:\/\/|\/\*|\*|<!--|#)/;
const ASSERTION_RE = /\bexpect\s*\(|\bassert(?:\b|[A-Z]\w*\s*\()/;
const CLOSE_BRACE_RE = /^\s*\}\s*(?:finally\b|;)?\s*$/;
const PLACEHOLDER_SECRET_RE = /(?:placeholder|example|dummy|changeme|your[_-]|xxxx+|0000+|\*{4,})/i;
const BINARY_PROBE_BYTES = 8192;

// Build rule patterns from parts so this module does not self-trigger its own rules.
const JS_SUPPRESS_RE = new RegExp(
  `(?:\\/\\/|\\/\\*|<!--|^\\s*\\*)[^\\n]*?(?:${[
    ['@ts', 'ignore'].join('-'),
    ['@ts', 'expect', 'error'].join('-'),
    ['@ts', 'nocheck'].join('-'),
    `\\b${['biome', 'ignore'].join('-')}\\b`,
    `\\b${['eslint', 'disable'].join('-')}\\b`,
  ].join('|')})`,
);
const PY_SUPPRESS_RE = new RegExp(
  `#\\s*(?:${['noqa\\b', ['type:', '\\s*ignore\\b'].join('')].join('|')})`,
);
const TEST_SKIP_RE = new RegExp(
  [
    `\\.(?:${['ski' + 'p', 'to' + 'do'].join('|')})\\s*\\(`,
    `\\b(?:${['xi' + 't', 'xdes' + 'cribe'].join('|')})\\s*\\(`,
    `@${['unittest', 'skip'].join('\\.')}\\b`,
  ].join('|'),
);
const INLINE_EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/;
const OPEN_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/;
const STUB_THROW_RE = new RegExp(
  `\\b(?:throw|raise)\\b[^\\n]*(?:${['not\\s+imple' + 'mented', 'NotImple' + 'mentedError'].join('|')})`,
  'i',
);
const EXPLICIT_ANY_RE = new RegExp(`(?::\\s*${'a' + 'ny'}\\b|\\bas\\s+${'a' + 'ny'}\\b)`);
const PRIVATE_KEY_RE = new RegExp(['-----BEG', 'IN [A-Z0-9 ]*PRI', 'VATE KEY-----'].join(''));
const AWS_AKIA_RE = new RegExp(`\\b${'AK' + 'IA'}[0-9A-Z]{16}\\b`);
const GH_TOKEN_RE = new RegExp(
  `\\b(?:${'gh' + 'p_'}[A-Za-z0-9]{20,}|${'github_' + 'pat_'}[A-Za-z0-9_]{20,})\\b`,
);
const SECRET_ASSIGN_RE = new RegExp(
  `(?:${[
    'api[_-]?key',
    'api[_-]?secret',
    'access[_-]?token',
    'secret[_-]?key',
    'private[_-]?key',
    'client[_-]?secret',
    'auth[_-]?token',
    'db[_-]?password',
    'password',
  ].join('|')})\\s*[:=]\\s*['"\`](?<secret>[A-Za-z0-9+/_=-]{16,})['"\`]`,
  'i',
);

const ADVICE = {
  'silenced-checker':
    '修复底层类型或静态检查问题，禁止新增消音注释；确属不可避免的边界例外须同行写明 `floor-allow: <具体原因>`',
  'test-weakened-skip': '移除新增的跳过/待办测试标记，修复根因使测试恢复执行',
  'test-weakened-assertions':
    '测试文件删除断言后已无剩余断言，请补回独立行为断言（禁止靠删断言过绿）',
  'empty-catch-or-stub':
    '禁止在生产源码中保留空 catch 块或未实现占位抛错；请显式处理/上抛错误或补全实现',
  'new-explicit-any':
    '用精确类型、`unknown` 配合类型收窄或泛型替代新增的裸 `any`；确有外部边界例外须同行写明 `floor-allow: <具体原因>`',
  'staged-secret-suspect':
    '疑似包含私钥、令牌或密钥字面量，请立即移除并通过环境变量或集成应用凭据注入（原文已脱敏）',
};

export function normalizePath(filePath) {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isIgnoredPath(filePath) {
  const normalized = normalizePath(filePath);
  return IGNORED_DIR_RE.test(normalized) || BINARY_EXT_RE.test(normalized);
}

export function isTestFile(filePath) {
  return TEST_FILE_RE.test(normalizePath(filePath));
}

export function isProductionSourceFile(filePath) {
  const normalized = normalizePath(filePath);
  if (!CODE_EXT_RE.test(normalized) || normalized.endsWith('.md')) {
    return false;
  }
  if (isTestFile(normalized) || NON_PROD_PATH_RE.test(normalized)) {
    return false;
  }
  if (GENERATED_AUTHORING_BUNDLE_RE.test(normalized)) {
    return false;
  }
  return true;
}

export function isMaintainedTsOrSvelteFile(filePath) {
  const normalized = normalizePath(filePath);
  return TS_OR_SVELTE_RE.test(normalized) && !DTS_RE.test(normalized);
}

export function isBinaryBuffer(buffer) {
  const limit = Math.min(buffer.length, BINARY_PROBE_BYTES);
  for (let i = 0; i < limit; i++) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  return false;
}

function stripDiffHeaderPath(raw) {
  return normalizePath(raw.replace(/^[ab]\//, '').replace(/\t.*$/, ''));
}

function createFileEntry(filePath) {
  return { file: filePath, added: [], removed: [], isDeleted: false };
}

function getOrCreateFileEntry(byFile, filePath) {
  const existing = byFile.get(filePath);
  if (existing) {
    return existing;
  }
  const created = createFileEntry(filePath);
  byFile.set(filePath, created);
  return created;
}

function parseHunkHeader(line) {
  const match = /^@@ -(?<oldLine>\d+)(?:,\d+)? \+(?<newLine>\d+)/.exec(line);
  if (!match) {
    return null;
  }
  return { oldLine: Number(match.groups.oldLine), newLine: Number(match.groups.newLine) };
}

export function parseUnifiedDiff(diffText) {
  const byFile = new Map();
  let state = {
    file: '',
    oldFile: '',
    inHeader: false,
    oldLine: 0,
    newLine: 0,
  };

  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('diff ')) {
      state = {
        file: '',
        oldFile: '',
        inHeader: true,
        oldLine: 0,
        newLine: 0,
      };
      continue;
    }
    if (line.startsWith('@@')) {
      const hunk = parseHunkHeader(line);
      if (hunk) {
        state.inHeader = false;
        state.oldLine = hunk.oldLine;
        state.newLine = hunk.newLine;
      }
      continue;
    }
    if (state.inHeader) {
      applyDiffHeaderLine(state, line, byFile);
      continue;
    }
    applyDiffBodyLine(state, line, byFile);
  }
  return [...byFile.values()];
}

function applyDiffHeaderLine(state, line, byFile) {
  if (line.startsWith('--- ')) {
    state.oldFile = stripDiffHeaderPath(line.slice(4));
    return;
  }
  if (!line.startsWith('+++ ')) {
    return;
  }
  const target = stripDiffHeaderPath(line.slice(4));
  const isDeleted = target === '/dev/null';
  state.file = isDeleted ? state.oldFile : target;
  if (!state.file || state.file === '/dev/null') {
    return;
  }
  const entry = getOrCreateFileEntry(byFile, state.file);
  if (isDeleted) {
    entry.isDeleted = true;
  }
}

function applyDiffBodyLine(state, line, byFile) {
  if (!state.file || state.file === '/dev/null') {
    return;
  }
  if (line.startsWith('+')) {
    getOrCreateFileEntry(byFile, state.file).added.push({
      line: state.newLine++,
      text: line.slice(1),
    });
    return;
  }
  if (line.startsWith('-')) {
    getOrCreateFileEntry(byFile, state.file).removed.push({
      line: state.oldLine++,
      text: line.slice(1),
    });
    return;
  }
  if (line.startsWith(' ')) {
    state.oldLine++;
    state.newLine++;
  }
}

function stripTrailingLineComment(text) {
  return text.replace(/(?<prefix>^|[^:])\/\/.*$/, '$<prefix>');
}

function hasSecretSuspect(text) {
  if (PRIVATE_KEY_RE.test(text) || AWS_AKIA_RE.test(text) || GH_TOKEN_RE.test(text)) {
    return true;
  }
  const match = SECRET_ASSIGN_RE.exec(text);
  if (!match) {
    return false;
  }
  return !PLACEHOLDER_SECRET_RE.test(match[1]);
}

function isNextNonBlankClosingBrace(fileLines, addedByLine, startLine) {
  if (fileLines) {
    for (let idx = startLine; idx < fileLines.length; idx++) {
      if (fileLines[idx].trim() === '') {
        continue;
      }
      return CLOSE_BRACE_RE.test(fileLines[idx]);
    }
    return false;
  }
  for (let lineNo = startLine + 1; lineNo <= startLine + 5; lineNo++) {
    const nextText = addedByLine.get(lineNo);
    if (nextText === undefined) {
      return false;
    }
    if (nextText.trim() === '') {
      continue;
    }
    return CLOSE_BRACE_RE.test(nextText);
  }
  return false;
}

function countActiveAssertions(content) {
  let count = 0;
  for (const line of content.split(/\r?\n/)) {
    if (COMMENT_LINE_RE.test(line)) {
      continue;
    }
    if (ASSERTION_RE.test(line)) {
      count++;
    }
  }
  return count;
}

function isSilencedCheckerLine(file, text, hasAllow) {
  if (file.endsWith('.md') || hasAllow) {
    return false;
  }
  return JS_SUPPRESS_RE.test(text) || PY_SUPPRESS_RE.test(text);
}

function isExplicitAnyLine(context, text, hasAllow) {
  if (!context.isTsOrSvelte || hasAllow || COMMENT_LINE_RE.test(text)) {
    return false;
  }
  return EXPLICIT_ANY_RE.test(stripTrailingLineComment(text));
}

function checkAddedLineRules(entry, item, context, findings) {
  const { file } = entry;
  const { line, text } = item;
  const hasAllow = FLOOR_ALLOW_RE.test(text);
  const isComment = COMMENT_LINE_RE.test(text);

  if (hasSecretSuspect(text)) {
    findings.push({
      rule: 'staged-secret-suspect',
      file,
      line,
      advice: ADVICE['staged-secret-suspect'],
    });
  }
  if (isSilencedCheckerLine(file, text, hasAllow)) {
    findings.push({ rule: 'silenced-checker', file, line, advice: ADVICE['silenced-checker'] });
  }
  if (context.isTest && !isComment && TEST_SKIP_RE.test(text)) {
    findings.push({ rule: 'test-weakened', file, line, advice: ADVICE['test-weakened-skip'] });
  }
  if (context.isProd && !isComment) {
    checkProdEmptyCatchOrStub(file, item, context, findings);
  }
  if (isExplicitAnyLine(context, text, hasAllow)) {
    findings.push({ rule: 'new-explicit-any', file, line, advice: ADVICE['new-explicit-any'] });
  }
}

function checkProdEmptyCatchOrStub(file, item, context, findings) {
  const { line, text } = item;
  const isInlineCatch = INLINE_EMPTY_CATCH_RE.test(text);
  const isOpenEmptyCatch =
    OPEN_CATCH_RE.test(text) &&
    isNextNonBlankClosingBrace(context.fileLines, context.addedByLine, line);
  const isStubThrow = STUB_THROW_RE.test(text);
  if (isInlineCatch || isOpenEmptyCatch || isStubThrow) {
    findings.push({
      rule: 'empty-catch-or-stub',
      file,
      line,
      advice: ADVICE['empty-catch-or-stub'],
    });
  }
}

function checkRemovedTestAssertions(entry, currentContent, findings) {
  if (entry.isDeleted || !isTestFile(entry.file) || currentContent === null) {
    return;
  }
  const removedAssertion = entry.removed.find(
    (item) => !COMMENT_LINE_RE.test(item.text) && ASSERTION_RE.test(item.text),
  );
  if (!removedAssertion) {
    return;
  }
  if (countActiveAssertions(currentContent) === 0) {
    findings.push({
      rule: 'test-weakened',
      file: entry.file,
      line: removedAssertion.line,
      advice: ADVICE['test-weakened-assertions'],
    });
  }
}

function buildAddedLineMap(added) {
  const map = new Map();
  for (const item of added) {
    map.set(item.line, item.text);
  }
  return map;
}

export function evaluateDiffEntries(entries, options = {}) {
  const readCurrentFile = options.readCurrentFile ?? (() => null);
  const findings = [];
  let checkedFiles = 0;
  let checkedAddedLines = 0;

  for (const entry of entries) {
    if (isIgnoredPath(entry.file)) {
      continue;
    }
    checkedFiles++;
    checkedAddedLines += entry.added.length;
    const isTest = isTestFile(entry.file);
    const isProd = isProductionSourceFile(entry.file);
    const isTsOrSvelte = isMaintainedTsOrSvelteFile(entry.file);
    const needsCurrentFile = !entry.isDeleted && (isTest || isProd);
    const currentContent = needsCurrentFile ? readCurrentFile(entry.file) : null;
    const context = {
      isTest,
      isProd,
      isTsOrSvelte,
      fileLines: currentContent === null ? null : currentContent.split(/\r?\n/),
      addedByLine: buildAddedLineMap(entry.added),
    };
    for (const item of entry.added) {
      checkAddedLineRules(entry, item, context, findings);
    }
    checkRemovedTestAssertions(entry, currentContent, findings);
  }

  return { ok: findings.length === 0, checkedFiles, checkedAddedLines, findings };
}

function runGit(cwd, args) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
}

function resolveDiffBase(cwd, baseRef) {
  const mergeBase = runGit(cwd, ['merge-base', baseRef, 'HEAD'])?.trim();
  if (mergeBase) {
    return mergeBase;
  }
  const verified = runGit(cwd, ['rev-parse', '--verify', `${baseRef}^{commit}`])?.trim();
  return verified || null;
}

function readUntrackedFileEntry(repoRoot, filePath) {
  if (isIgnoredPath(filePath)) {
    return null;
  }
  const fullPath = resolve(repoRoot, filePath);
  if (!existsSync(fullPath)) {
    return null;
  }
  const stat = lstatSync(fullPath);
  if (!stat.isFile()) {
    return null;
  }
  const buffer = readFileSync(fullPath);
  if (isBinaryBuffer(buffer)) {
    return null;
  }
  const content = buffer.toString('utf8');
  const lines = content.split(/\r?\n/);
  const added = lines.map((text, idx) => ({ line: idx + 1, text }));
  return { file: normalizePath(filePath), added, removed: [], isDeleted: false };
}

function collectUntrackedEntries(repoRoot) {
  const raw = runGit(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (raw === null) {
    return null;
  }
  const entries = [];
  for (const rel of raw.split('\0')) {
    if (!rel) {
      continue;
    }
    const entry = readUntrackedFileEntry(repoRoot, rel);
    if (entry) {
      entries.push(entry);
    }
  }
  return entries;
}

function createCurrentFileReader(repoRoot, staged) {
  return (filePath) => {
    if (staged) {
      return runGit(repoRoot, ['show', `:${filePath}`]);
    }
    const fullPath = resolve(repoRoot, filePath);
    if (!existsSync(fullPath)) {
      return null;
    }
    const stat = lstatSync(fullPath);
    if (!stat.isFile()) {
      return null;
    }
    const buffer = readFileSync(fullPath);
    return isBinaryBuffer(buffer) ? null : buffer.toString('utf8');
  };
}

function collectStagedEntries(repoRoot) {
  const diffText = runGit(repoRoot, ['diff', '--cached', '--unified=0', '--']);
  if (diffText === null) {
    return { error: 'failed to read staged git diff', entries: null };
  }
  return { error: null, entries: parseUnifiedDiff(diffText) };
}

function collectWorkingTreeEntries(repoRoot, baseRef) {
  const resolvedBase = resolveDiffBase(repoRoot, baseRef);
  if (!resolvedBase) {
    return { error: `could not resolve merge-base or commit for "${baseRef}"`, entries: null };
  }
  const diffText = runGit(repoRoot, ['diff', '--unified=0', resolvedBase, '--']);
  if (diffText === null) {
    return { error: `failed to diff against ${resolvedBase}`, entries: null };
  }
  const untracked = collectUntrackedEntries(repoRoot);
  if (untracked === null) {
    return { error: 'failed to list untracked files', entries: null };
  }
  return { error: null, entries: [...parseUnifiedDiff(diffText), ...untracked] };
}

export function checkDiffFloor(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const staged = Boolean(options.staged);
  const baseRef = options.baseRef ?? (process.env.METRICCANVAS_FLOOR_BASE || DEFAULT_BASE_REF);
  const repoRoot = runGit(cwd, ['rev-parse', '--show-toplevel'])?.trim();
  if (!repoRoot) {
    return { ok: false, exitCode: 2, error: 'not inside a git work tree', findings: [] };
  }

  const collected = staged
    ? collectStagedEntries(repoRoot)
    : collectWorkingTreeEntries(repoRoot, baseRef);
  if (collected.error) {
    return { ok: false, exitCode: 2, error: collected.error, findings: [] };
  }

  const result = evaluateDiffEntries(collected.entries, {
    readCurrentFile: createCurrentFileReader(repoRoot, staged),
  });
  return { ...result, exitCode: result.ok ? 0 : 1, error: null };
}

export function formatFloorFinding(finding) {
  return `[${finding.rule}] ${finding.file}:${finding.line} — ${finding.advice}`;
}

export function formatFloorReport(result) {
  if (result.error) {
    return `Diff floor guard error: ${result.error}`;
  }
  if (result.ok) {
    return `Diff floor guard: clean (${result.checkedFiles} file(s), ${result.checkedAddedLines} added line(s)).`;
  }
  const header = `Diff floor guard: ${result.findings.length} violation(s) found:`;
  const lines = result.findings.map((finding) => `  ${formatFloorFinding(finding)}`);
  return [header, ...lines].join('\n');
}

export function parseCliArgs(argv) {
  let staged = false;
  let baseRef;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--staged') {
      staged = true;
    } else if (arg === '--base') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        return { error: '--base requires a git ref argument' };
      }
      baseRef = next;
      i++;
    } else {
      return { error: `unknown argument: ${arg}` };
    }
  }
  return { staged, baseRef, error: null };
}

function main(argv = process.argv.slice(2)) {
  const parsed = parseCliArgs(argv);
  if (parsed.error) {
    process.stderr.write(`Diff floor guard error: ${parsed.error}\n`);
    process.exitCode = 2;
    return;
  }
  const result = checkDiffFloor({ staged: parsed.staged, baseRef: parsed.baseRef });
  const report = formatFloorReport(result);
  if (result.exitCode === 0) {
    process.stdout.write(`${report}\n`);
  } else {
    process.stderr.write(`${report}\n`);
    process.exitCode = result.exitCode;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
