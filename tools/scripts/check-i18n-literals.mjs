#!/usr/bin/env node
/**
 * 硬编码中文（CJK）单向棘轮门禁：
 * 扫描 UI 渲染与运行时源码中的用户可见硬编码中文，阻止任何新增或恶化；
 * 随着 Wave 2–4 清零逐步通过 `--update` 收紧台账直至归零锁定。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');
export const DEFAULT_LEDGER_PATH = path.join(SCRIPT_DIR, 'i18n-literals-ledger.json');

export const SCAN_ROOTS = [
  'packages/ui/src',
  'packages/engine/widgets/src',
  'packages/engine/runtime-ui/src',
  'packages/metric-canvas/src',
];

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'tests',
  'prototypes',
  '__tests__',
  'fixtures',
]);

/** 明确属于中文规则/词典真源或生成物的文件，不计入硬编码违规。 */
export const EXEMPT_FILES = new Set([
  'packages/ui/src/shared/messages.ts',
  'packages/engine/widgets/src/shared/formatting/numeric-scale.ts',
  'packages/engine/widgets/src/shared/formatting/adaptive-money-format.ts',
  'packages/engine/widgets/src/shared/formatting/display-unit.ts',
  'packages/engine/widgets/src/shared/formatting/time-format.ts',
  'packages/engine/widgets/src/shared/charts/chart-axis-presentation.ts',
  'packages/engine/runtime-ui/src/ai-summary/adapters/yunbao-assistant.ts',
  'packages/engine/runtime-ui/src/report-export/report-pdf-worker-source.ts',
  'packages/engine/runtime-ui/src/report-export/report-png-worker-source.ts',
]);

const CJK_RE = /[\u4e00-\u9fff]/;
const DIAGNOSTIC_RE =
  /\b(?:debugWarn|warnRuntimeFallback|console\.(?:warn|error|info|log))\s*\(|font-family/;

function collectFiles(rootAbs, repoRoot, out = []) {
  if (!fs.existsSync(rootAbs)) {
    return out;
  }
  for (const entry of fs.readdirSync(rootAbs, { withFileTypes: true })) {
    const abs = path.join(rootAbs, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        collectFiles(abs, repoRoot, out);
      }
      continue;
    }
    if (!/\.(?:svelte|ts|js)$/.test(entry.name)) {
      continue;
    }
    if (/\.(?:test|spec)\.(?:ts|js)$/.test(entry.name)) {
      continue;
    }
    const rel = path.relative(repoRoot, abs).replaceAll(path.sep, '/');
    if (!EXEMPT_FILES.has(rel)) {
      out.push({ abs, rel });
    }
  }
  return out;
}

export function stripNonCodeSections(source) {
  return source
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, (block) =>
      '\n'.repeat((block.match(/\n/g) ?? []).length),
    )
    .replace(/\/\*[\s\S]*?\*\//g, (block) => '\n'.repeat((block.match(/\n/g) ?? []).length))
    .replace(/<!--[\s\S]*?-->/g, (block) => '\n'.repeat((block.match(/\n/g) ?? []).length));
}

export function findCjkLiteralLines(source) {
  const cleaned = stripNonCodeSections(source);
  const hits = [];
  const lines = cleaned.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const code = lines[i].replace(/\/\/.*$/, '');
    if (!CJK_RE.test(code) || DIAGNOSTIC_RE.test(code)) {
      continue;
    }
    hits.push({ line: i + 1, text: code.trim().slice(0, 120) });
  }
  return hits;
}

export function scanRepositoryI18nLiterals(repoRoot = REPO_ROOT) {
  const counts = {};
  const details = {};
  for (const relRoot of SCAN_ROOTS) {
    const files = collectFiles(path.join(repoRoot, relRoot), repoRoot);
    for (const file of files) {
      const hits = findCjkLiteralLines(fs.readFileSync(file.abs, 'utf8'));
      if (hits.length > 0) {
        counts[file.rel] = hits.length;
        details[file.rel] = hits;
      }
    }
  }
  const sortedCounts = Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
  );
  return { counts: sortedCounts, details };
}

export function evaluateI18nRatchet(currentCounts, ledgerCounts) {
  const violations = [];
  const improved = [];
  for (const [file, count] of Object.entries(currentCounts)) {
    const allowed = ledgerCounts[file] ?? 0;
    if (count > allowed) {
      violations.push({ file, current: count, allowed });
      continue;
    }
    if (count < allowed) {
      improved.push({ file, current: count, allowed });
    }
  }
  for (const [file, allowed] of Object.entries(ledgerCounts)) {
    if (!(file in currentCounts) && allowed > 0) {
      improved.push({ file, current: 0, allowed });
    }
  }
  return { ok: violations.length === 0, violations, improved };
}

function readLedger(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) {
    return {};
  }
  const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  return parsed && typeof parsed.files === 'object' && parsed.files ? parsed.files : {};
}

function writeLedger(ledgerPath, counts) {
  const totalLines = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const payload = {
    schemaVersion: 1,
    totalFiles: Object.keys(counts).length,
    totalLines,
    files: counts,
  };
  fs.writeFileSync(ledgerPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function main() {
  const update = process.argv.includes('--update');
  const { counts, details } = scanRepositoryI18nLiterals(REPO_ROOT);
  if (update) {
    writeLedger(DEFAULT_LEDGER_PATH, counts);
    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    process.stdout.write(
      `Updated i18n literals ledger: ${Object.keys(counts).length} files, ${total} lines.\n`,
    );
    return;
  }
  const ledger = readLedger(DEFAULT_LEDGER_PATH);
  const result = evaluateI18nRatchet(counts, ledger);
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  if (!result.ok) {
    process.stderr.write(
      'i18n literals ratchet failed — new or increased hardcoded CJK strings detected:\n',
    );
    for (const v of result.violations) {
      process.stderr.write(`  ${v.file}: ${v.current} line(s) > allowed ${v.allowed}\n`);
      for (const hit of (details[v.file] ?? []).slice(0, 5)) {
        process.stderr.write(`    L${hit.line}: ${hit.text}\n`);
      }
    }
    process.exit(1);
  }
  process.stdout.write(
    `i18n literals ratchet: ok (${Object.keys(counts).length} files, ${total} lines; ${result.improved.length} file(s) improved).\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
