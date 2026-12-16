import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  scaffoldTablePage,
  type TableScaffoldIntent,
  type TableScaffoldKind,
} from '../../../metriccanvas-authoring/core/page/table-scaffold';
import { lintPageTables } from '../../../packages/page/src/lint/table-linter';
import { versionPolicy } from '../../../packages/page/src/version';

const VALID_KINDS = new Set<TableScaffoldKind>([
  'multi-metric-paged-join',
  'multi-metric-record-join',
  'multi-object-paged-union',
  'pinned-summary',
]);

function readFlag(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function parseIntent(args: string[]): TableScaffoldIntent | undefined {
  const intentFile = readFlag(args, '--intent');
  if (intentFile) {
    return JSON.parse(readFileSync(resolve(intentFile), 'utf8')) as TableScaffoldIntent;
  }
  const kind = readFlag(args, '--kind') as TableScaffoldKind | undefined;
  const pageId = readFlag(args, '--page-id');
  const title = readFlag(args, '--title');
  if (!kind || !VALID_KINDS.has(kind) || !pageId || !title) {
    return undefined;
  }
  return { kind, pageId, title };
}

export function runScaffoldTableCli(args: string[]): number {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      'Usage: node scaffold-table.mjs (--intent <intent.json> | --kind <multi-metric-paged-join|multi-metric-record-join|multi-object-paged-union|pinned-summary> --page-id <id> --title <title>) [--output <file.json>] [--force]',
    );
    return 0;
  }
  const intent = parseIntent(args);
  if (!intent || !VALID_KINDS.has(intent.kind)) {
    console.error('Invalid or missing scaffold intent. Run with --help for usage.');
    return 2;
  }
  const document = scaffoldTablePage(intent);
  const lint = lintPageTables(document);
  const outputPath = readFlag(args, '--output');
  if (outputPath) {
    const abs = resolve(outputPath);
    if (existsSync(abs) && !args.includes('--force')) {
      console.error(`Refusing to overwrite existing file without --force: ${abs}`);
      return 2;
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
    console.log(
      JSON.stringify({
        ok: lint.ok,
        output: abs,
        kind: intent.kind,
        pageId: intent.pageId,
        schemaVersion: versionPolicy.current,
        warnings: lint.warnings,
        runtimePreconditions: lint.runtimePreconditions,
      }),
    );
    return lint.ok ? 0 : 1;
  }
  console.log(
    JSON.stringify({
      ok: lint.ok,
      document,
      warnings: lint.warnings,
      runtimePreconditions: lint.runtimePreconditions,
    }),
  );
  return lint.ok ? 0 : 1;
}

if (
  !/(?:^|\/)(?:cli\.mjs|local-authoring-cli-core[^/]*)$/.test(fileURLToPath(import.meta.url)) &&
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = runScaffoldTableCli(process.argv.slice(2));
}
