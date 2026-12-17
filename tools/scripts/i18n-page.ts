import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalizeJson, validate } from '../../packages/page/src/index';
import {
  checkPageI18n,
  extractPageI18n,
  formatPageI18n,
  mineGlossaryCandidates,
  normalizeLocale,
} from '../../packages/page/src/internal';

interface ParsedArgs {
  command: string;
  flags: Record<string, string[]>;
  booleans: Set<string>;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const [command = 'help', ...rest] = argv;
  const flags: Record<string, string[]> = Object.create(null);
  const booleans = new Set<string>();
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) {
      continue;
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      (flags[key] ??= []).push(next);
      i++;
    } else {
      booleans.add(key);
    }
  }
  return { command, flags, booleans };
}

function flagValue(args: ParsedArgs, name: string): string | undefined {
  return args.flags[name]?.at(-1);
}

function collectJsonFiles(inputs: readonly string[]): string[] {
  const files: string[] = [];
  for (const target of inputs) {
    const resolved = path.resolve(target);
    const stat = statSync(resolved);
    if (stat.isFile()) {
      if (resolved.endsWith('.json') && !path.basename(resolved).includes('glossary')) {
        files.push(resolved);
      }
      continue;
    }
    walkDirectory(resolved, files);
  }
  return [...new Set(files)].sort();
}

function walkDirectory(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
        walkDirectory(full, out);
      }
      continue;
    }
    if (entry.name.endsWith('.json') && !entry.name.includes('glossary')) {
      out.push(full);
    }
  }
}

function readGlossaryFile(filePath: string, locale: string): Record<string, string> {
  const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  const locales = raw.locales as Record<string, Record<string, string>> | undefined;
  if (locales && typeof locales === 'object' && Object.hasOwn(locales, locale)) {
    const localeEntries = locales[locale];
    if (localeEntries) {
      return { ...localeEntries };
    }
  }
  const flat: Record<string, string> = Object.create(null);
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      flat[k] = v;
    }
  }
  return flat;
}

function discoverProjectGlossary(startFile: string): string | undefined {
  let current = path.dirname(path.resolve(startFile));
  for (let depth = 0; depth < 8; depth++) {
    const direct = path.join(current, 'i18n-glossary.json');
    if (existsSync(direct)) {
      return direct;
    }
    const nested = path.join(current, 'i18n', 'glossary.json');
    if (existsSync(nested)) {
      return nested;
    }
    const contractsGlossary = path.join(current, 'contracts', 'i18n', 'glossary.json');
    if (existsSync(contractsGlossary)) {
      return contractsGlossary;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return undefined;
}

function loadMergedGlossary(
  targetFiles: readonly string[],
  explicitPaths: readonly string[],
  locale: string,
): Record<string, string> {
  const merged: Record<string, string> = {};
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const skillRoot =
    path.basename(scriptDir) === 'lib'
      ? path.resolve(scriptDir, '../..')
      : path.resolve(scriptDir, '..');
  const skillBuiltIn = path.resolve(skillRoot, 'references/i18n-glossary.json');
  if (existsSync(skillBuiltIn)) {
    Object.assign(merged, readGlossaryFile(skillBuiltIn, locale));
  }
  if (targetFiles[0]) {
    const discovered = discoverProjectGlossary(targetFiles[0]);
    if (discovered) {
      Object.assign(merged, readGlossaryFile(discovered, locale));
    }
  }
  for (const p of explicitPaths) {
    Object.assign(merged, readGlossaryFile(path.resolve(p), locale));
  }
  return merged;
}

function stripI18nAndVersion(doc: Record<string, unknown>): Record<string, unknown> {
  const { schemaVersion: _v, i18n: _i, ...rest } = doc;
  return rest;
}

function assertBusinessUnchanged(
  before: unknown,
  after: Record<string, unknown>,
  file: string,
): void {
  const beforeHash = canonicalizeJson(stripI18nAndVersion(before as Record<string, unknown>));
  const afterHash = canonicalizeJson(stripI18nAndVersion(after));
  if (beforeHash !== afterHash) {
    throw new Error(`安全中止：${file} 的非 i18n 业务区发生变化，已拒绝写入`);
  }
}

function emitOutput(payload: unknown, outPath?: string): void {
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (outPath) {
    writeFileSync(path.resolve(outPath), text, 'utf8');
  } else {
    process.stdout.write(text);
  }
}

interface PageInput { id: string; document: { id?: string } }

function runMine(args: ParsedArgs): number {
  const dirs = args.flags.dir ?? args.flags.page ?? [];
  if (dirs.length === 0) {
    throw new Error('mine 需要 --dir <目录>');
  }
  const minPages = Number(flagValue(args, 'min-pages') ?? '2');
  const files = collectJsonFiles(dirs);
  const docs = files.map((file): PageInput => {
    const document = JSON.parse(readFileSync(file, 'utf8')) as { id?: string };
    return { id: document.id ?? path.basename(file, '.json'), document };
  });
  const candidates = mineGlossaryCandidates(docs, minPages);
  emitOutput(
    { scannedPages: files.length, minPages, candidateCount: candidates.length, candidates },
    flagValue(args, 'out'),
  );
  return 0;
}

interface ExtractionSummary {
  file: string;
  totalUnique: number;
  coveredByGlossary: number;
  coveredByPage: number;
  pendingCount: number;
  staleCount: number;
}

function runExtract(args: ParsedArgs): number {
  const targets = args.flags.page ?? args.flags.dir ?? [];
  if (targets.length === 0) {
    throw new Error('extract 需要 --page <文件或目录>');
  }
  const locale = normalizeLocale(flagValue(args, 'locale') ?? 'en-US');
  const files = collectJsonFiles(targets);
  const glossary = loadMergedGlossary(files, args.flags.glossary ?? [], locale);
  const pendingMap = new Map<string, { source: string; kind: string; pages: string[] }>();
  const fileSummaries = files.map((file): ExtractionSummary => {
    const doc: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const res = extractPageI18n(doc, { locale, glossary });
    for (const item of res.pending) {
      const existing = pendingMap.get(item.source);
      if (existing) {
        existing.pages.push(path.basename(file));
      } else {
        pendingMap.set(item.source, {
          source: item.source,
          kind: item.kind,
          pages: [path.basename(file)],
        });
      }
    }
    return {
      file: path.relative(process.cwd(), file),
      totalUnique: res.totalUnique,
      coveredByGlossary: res.coveredByGlossary,
      coveredByPage: res.coveredByPage,
      pendingCount: res.pending.length,
      staleCount: res.staleKeys.length,
    };
  });
  const pending = [...pendingMap.values()].sort((a, b): number =>
    a.source.localeCompare(b.source, 'zh-CN'),
  );
  emitOutput(
    {
      locale,
      fileCount: files.length,
      pendingCount: pending.length,
      pending,
      files: fileSummaries,
    },
    flagValue(args, 'out'),
  );
  return 0;
}

interface FormatSummary {
  file: string;
  added: number;
  updated: number;
  pruned: number;
  missingCount: number;
  versionUpgraded: boolean;
  dryRun: boolean;
}

function runFormat(args: ParsedArgs): number {
  const targets = args.flags.page ?? args.flags.dir ?? [];
  if (targets.length === 0) {
    throw new Error('format 需要 --page <文件或目录>');
  }
  const locale = normalizeLocale(flagValue(args, 'locale') ?? 'en-US');
  const files = collectJsonFiles(targets);
  const glossary = loadMergedGlossary(files, args.flags.glossary ?? [], locale);
  const translationsPath = flagValue(args, 'translations');
  const translations = translationsPath
    ? readGlossaryFile(path.resolve(translationsPath), locale)
    : {};
  const dryRun = args.booleans.has('dry-run');
  const syncGlossary = args.booleans.has('sync-glossary');
  const prune = !args.booleans.has('no-prune');

  const results = files.map((file): FormatSummary => {
    const original: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const formatted = formatPageI18n(original, {
      locale,
      glossary,
      translations,
      syncGlossary,
      prune,
    });
    assertBusinessUnchanged(original, formatted.document, file);
    const validateErrors = validate(formatted.document);
    if (validateErrors.length > 0) {
      throw new Error(
        `格式化后校验失败 (${file}): ${validateErrors[0].path} ${validateErrors[0].message}`,
      );
    }
    if (!dryRun) {
      writeFileSync(file, `${JSON.stringify(formatted.document, null, 2)}\n`, 'utf8');
    }
    return {
      file: path.relative(process.cwd(), file),
      added: formatted.added,
      updated: formatted.updated,
      pruned: formatted.pruned,
      missingCount: formatted.missing.length,
      versionUpgraded: formatted.versionUpgraded,
      dryRun,
    };
  });
  emitOutput({ locale, dryRun, fileCount: files.length, results }, flagValue(args, 'out'));
  return 0;
}

interface ValidationSummary {
  file: string;
  ok: boolean;
  validateErrorCount: number;
  validateErrors: ReturnType<typeof validate>;
  i18nIssueCount: number;
  i18nIssues: ReturnType<typeof checkPageI18n>['issues'];
}

function runCheck(args: ParsedArgs): number {
  const targets = args.flags.page ?? args.flags.dir ?? [];
  if (targets.length === 0) {
    throw new Error('check 需要 --page <文件或目录>');
  }
  const locale = normalizeLocale(flagValue(args, 'locale') ?? 'en-US');
  const verifyRender = args.booleans.has('verify-render');
  const files = collectJsonFiles(targets);
  let allOk = true;
  const results = files.map((file): ValidationSummary => {
    const doc: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const validateErrors = validate(doc);
    const i18nCheck = checkPageI18n(doc, { locale, verifyRender });
    const ok = validateErrors.length === 0 && i18nCheck.ok;
    if (!ok) {
      allOk = false;
    }
    return {
      file: path.relative(process.cwd(), file),
      ok,
      validateErrorCount: validateErrors.length,
      validateErrors,
      i18nIssueCount: i18nCheck.issues.length,
      i18nIssues: i18nCheck.issues,
    };
  });
  emitOutput(
    {
      ok: allOk,
      locale,
      verifyRender,
      fileCount: files.length,
      results,
    },
    flagValue(args, 'out'),
  );
  return allOk ? 0 : 1;
}

export function runI18nCli(argv: readonly string[]): number {
  const parsed = parseCliArgs(argv);
  const handlers: Readonly<Record<string, (args: ParsedArgs) => number>> = {
    mine: runMine,
    extract: runExtract,
    format: runFormat,
    check: runCheck,
  };
  const handler = handlers[parsed.command];
  if (!handler) {
    process.stderr.write(
      [
        '用法: i18n-page <mine|extract|format|check> --page <file|dir>',
        '[--locale en-US] [--glossary <file>] [--translations <file>]',
        '[--sync-glossary] [--dry-run] [--verify-render]\n',
      ].join(' '),
    );
    return parsed.command === 'help' ? 0 : 2;
  }
  return handler(parsed);
}

if (
  !/^cli\.mjs$|^local-authoring-cli-core/.test(path.basename(fileURLToPath(import.meta.url))) &&
  process.argv[1] &&
  realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exit(runI18nCli(process.argv.slice(2)));
}
