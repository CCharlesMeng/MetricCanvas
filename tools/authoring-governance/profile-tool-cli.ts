/**
 * Standalone offline product CLI bundled into `<profile-pack>/mc-tools/cli.mjs`.
 * Zero repo imports at runtime; uses only Node 22+ built-ins + bundled product rules.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scaffoldTablePage, type TableScaffoldIntent } from '../../metriccanvas-authoring/core/page/table-scaffold';
import { fileNameErrors } from '../../packages/page/src/validate/file-name';
import { lintPageTables } from '../../packages/page/src/lint/table-linter';
import { parsePage } from '../../packages/page/src/validate';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const PACK_ROOT = resolve(THIS_DIR, '..');

function readJson(filePath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function listFiles(dir: string, root: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) listFiles(abs, root, out);
    else if (entry.isFile()) out.push(relative(root, abs).replaceAll('\\', '/'));
  }
}

function checkRelease(): number {
  const release = readJson(join(THIS_DIR, 'release.json'));
  const expectedFiles = (release.files ?? {}) as Record<string, string>;
  const actual: string[] = [];
  for (const top of ['mc-content', 'mc-tools']) {
    if (existsSync(join(PACK_ROOT, top))) listFiles(join(PACK_ROOT, top), PACK_ROOT, actual);
  }
  for (const guide of ['mc-content.md', 'mc-tools.md']) {
    if (existsSync(join(PACK_ROOT, guide))) actual.push(guide);
  }
  const filtered = actual.filter((item) => item !== 'mc-tools/release.json').sort();
  const mismatches: string[] = [];
  for (const rel of filtered) {
    if (!(rel in expectedFiles)) mismatches.push(`EXTRA_FILE:${rel}`);
    else if (sha256File(join(PACK_ROOT, rel)) !== expectedFiles[rel]) mismatches.push(`HASH_MISMATCH:${rel}`);
  }
  for (const rel of Object.keys(expectedFiles)) {
    if (!filtered.includes(rel)) mismatches.push(`MISSING_FILE:${rel}`);
  }
  console.log(JSON.stringify({ ok: mismatches.length === 0, profile: release.profile, mismatches }));
  return mismatches.length === 0 ? 0 : 3;
}

function readJsonInput(fileArg?: string): unknown {
  const raw = fileArg ? readFileSync(resolve(fileArg), 'utf8') : readFileSync(0, 'utf8');
  return JSON.parse(raw);
}

function handleValidate(fileArg?: string): number {
  const doc = readJsonInput(fileArg);
  const parsed = parsePage(doc);
  const errors = parsed.ok
    ? fileArg
      ? fileNameErrors(basename(fileArg), parsed.page)
      : []
    : parsed.errors;
  const lint = lintPageTables(doc);
  const ok = errors.length === 0;
  console.log(JSON.stringify({ ok, errors, warnings: lint.warnings, runtimePreconditions: lint.runtimePreconditions }));
  return ok ? 0 : 2;
}

function handleLint(fileArg?: string): number {
  const report = lintPageTables(readJsonInput(fileArg));
  console.log(JSON.stringify(report));
  return report.ok ? 0 : 2;
}

function handleScaffold(iface: Record<string, unknown>, fileArg?: string): number {
  const ops = (iface.operations ?? {}) as Record<string, unknown>;
  if (!('table.scaffold' in ops)) {
    console.log(JSON.stringify({ ok: false, code: 'OPERATION_NOT_SUPPORTED_IN_PROFILE' }));
    return 2;
  }
  const intent = readJsonInput(fileArg) as TableScaffoldIntent;
  const document = scaffoldTablePage(intent);
  const parsed = parsePage(document);
  const lint = lintPageTables(document);
  console.log(JSON.stringify({ ok: parsed.ok && lint.ok, document, errors: parsed.ok ? [] : parsed.errors, lint }));
  return parsed.ok && lint.ok ? 0 : 2;
}

function main(args: string[]): number {
  const [command, fileArg] = args;
  const iface = readJson(join(THIS_DIR, 'interface.json'));
  if (command === 'describe') {
    console.log(JSON.stringify(iface));
    return 0;
  }
  if (command === 'check-release') return checkRelease();
  if (command === 'validate') return handleValidate(fileArg);
  if (command === 'lint') return handleLint(fileArg);
  if (command === 'scaffold') return handleScaffold(iface, fileArg);
  console.error('Usage: node cli.mjs <describe|check-release|validate|lint|scaffold> [input.json]');
  return 3;
}

process.exitCode = main(process.argv.slice(2));
