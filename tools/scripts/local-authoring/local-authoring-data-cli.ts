import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkAnalysis,
  draftAnalysis,
  findBlocks,
  hashBytes,
  markdownBlocks,
} from './local-authoring-data-analysis';
import {
  type DataUse,
  projectDataSources,
  scanPageData,
} from '../../../metriccanvas-authoring/core/page/data-scan';
import { scopePageData } from '../../../metriccanvas-authoring/core/page/data-scope';
import { parsePage } from '../../../packages/page/src/validate';
import { versionPolicy } from '../../../packages/page/src/version';
import { readLocalPage, validateDataReadCommand } from './local-authoring-data-read';

function options(args: string[]): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  if (args.length % 2 !== 0) {
    throw new TypeError('Arguments must be --name value pairs');
  }
  for (let i = 0; i < args.length; i += 2) {
    if (
      ![
        '--page',
        '--md',
        '--report',
        '--search',
        '--limit',
        '--proposals',
        '--component',
        '--at',
        '--select',
        '--field',
        '--source',
        '--cursor',
      ].includes(args[i])
    ) {
      throw new TypeError(`Unknown argument ${args[i]}`);
    }
    (result[args[i]] ??= []).push(args[i + 1]);
  }
  return result;
}
function required(flags: Record<string, string[]>, key: string): string {
  if (flags[key]?.length !== 1) {
    throw new TypeError(`Exactly one ${key} is required`);
  }
  return flags[key][0];
}
function run(args: string[]): unknown {
  if (args.length === 1 && args[0] === '--help') {
    return {
      commands: [
        'scan --page file [--component id] [--component id]',
        [
          'scan --page file (--at component-pointer | --component unique-id) --select config|bindings|fields|consumers|samples',
          '[--field name] [--source id] [--limit 1..30] [--cursor returned-cursor]',
          '(field: fields/bindings/samples; source: fields/samples; consumers: source-dependency closure without field filter)',
        ].join(' '),
        'index --md file',
        'find --md file --search text [--search text] [--limit 1..30]',
        'draft --page file --md file',
        'check --page file --md file --report file',
        'prepare --page file --md file --report file --proposals file',
      ],
      output:
        'JSON; draft is a report template; matched entries require metricName/reason/evidence; execution remains not-run',
      evidence: '{from:1-based line,to:inclusive line,quote:verbatim text}',
      scope:
        '--component is a scan-only reading view; draft/check/prepare retain full-page coverage',
      sideEffects: 'reads only; outputs stdout; never writes input pages',
      errors: '1 report/candidate; 2 usage/file',
    };
  }
  const [command, ...rest] = args;
  const opt = options(rest);
  validateDataReadCommand(command, opt);
  if (opt['--component'] && command !== 'scan') {
    throw new TypeError(
      '--component is supported only by scan; report checks require full-page coverage',
    );
  }
  if (command === 'index' || command === 'find') {
    return readMarkdown(command, opt);
  }
  if (!['scan', 'draft', 'check', 'prepare'].includes(command)) {
    throw new TypeError(
      [
        'Usage: analyze-data.mjs scan --page file | index/find --md file [--search text]',
        '| draft --page file --md file | check/prepare --page file --md file --report file [--proposals file]',
      ].join(' '),
    );
  }
  const schema = readSchema();
  const pageText = readFileSync(required(opt, '--page'), 'utf8');
  const page: Record<string, unknown> = JSON.parse(pageText);
  if (command === 'scan') {
    if (opt['--select']) {
      return readLocalPage(
        page,
        schema,
        opt,
        hashBytes(pageText),
        hashBytes(JSON.stringify(schema)),
      );
    }
    const scan = scanPageData(page, schema);
    return {
      pageSha256: hashBytes(pageText),
      ...(opt['--component'] ? scopePageData(page, scan, opt['--component']) : scan),
    };
  }
  return analyzeReport(command, opt, page, schema, pageText);
}

interface MarkdownBlockInfo { bytes: number; id: string; heading: string; from: number; to: number }

function readMarkdown(command: string, opt: Record<string, string[]>): unknown {
  const text = readFileSync(required(opt, '--md'), 'utf8');
  const blocks = markdownBlocks(text);
  if (command === 'index') {
    return {
      mdSha256: hashBytes(text),
      blocks: blocks.map(({ text: blockText, ...b }): MarkdownBlockInfo => ({ ...b, bytes: Buffer.byteLength(blockText) })),
    };
  }
  const limit = Number(opt['--limit']?.[0] ?? 5);
  const validLimit = Number.isInteger(limit) && limit >= 1 && limit <= 30;
  if (!validLimit || !opt['--search']?.length) {
    throw new TypeError('find requires --search and limit 1..30');
  }
  return { mdSha256: hashBytes(text), ...findBlocks(blocks, opt['--search'], limit) };
}

function readSchema(): Record<string, unknown> {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const root =
    path.basename(scriptDir) === 'lib'
      ? path.resolve(scriptDir, '../..')
      : path.resolve(scriptDir, '..');
  const schemaText = readFileSync(path.join(root, 'references/page-metadata/schema.json'), 'utf8');
  const manifest: {schemaVersion?: unknown; schemaSha256?: unknown} = JSON.parse(readFileSync(path.join(root, 'references/knowledge.json'), 'utf8'));
  if (manifest.schemaVersion !== versionPolicy.current) {
    throw new Error('Validator version mismatch; replace the complete Skill');
  }
  if (manifest.schemaSha256 !== hashBytes(schemaText)) {
    throw new Error('Schema hash mismatch; replace the complete Skill');
  }
  return JSON.parse(schemaText);
}

interface Proposal {
  source?: { type?: string; initial?: unknown };
  initial?: unknown;
}

interface AnalysisPage extends Record<string, unknown> {
  dataSources?: Record<string, unknown>;
}

function analyzeReport(
  command: string,
  opt: Record<string, string[]>,
  page: AnalysisPage,
  schema: Record<string, unknown>,
  pageText: string,
): unknown {
  const md = readFileSync(required(opt, '--md'), 'utf8');
  const draft = draftAnalysis(page, schema, hashBytes(pageText), md);
  draft.inputs = { page: required(opt, '--page'), md: required(opt, '--md') };
  if (command === 'draft') {
    return draft;
  }
  const report: Parameters<typeof prepareCandidates>[2] = JSON.parse(readFileSync(required(opt, '--report'), 'utf8'));
  const errors = checkAnalysis(report, draft, md);
  if (command === 'prepare' && !errors.length) {
    return prepareCandidates(
      JSON.parse(readFileSync(required(opt, '--proposals'), 'utf8')),
      page,
      report,
      md,
    );
  }
  if (errors.length > 0) {
    process.exitCode = 1;
  }
  return { errors, execution: 'not-run', pageUnchanged: true };
}

interface CheckedEntry {
  use: DataUse;
  matching: string;
  missing?: unknown[];
  evidence: Array<{ from: number; to: number }>;
}

interface CandidateField {
  type?: string;
  queryField?: string;
  items?: { fields?: Record<string, CandidateField> };
}

function prepareCandidates(
  proposals: Record<string, Proposal>,
  page: AnalysisPage,
  report: { entries: CheckedEntry[]; pageSha256: string; mdSha256: string },
  md: string,
): unknown {
  const errors: string[] = [];
  if (!proposals || Array.isArray(proposals) || !Object.keys(proposals).length) {
    throw new TypeError('proposals must be a nonempty dataSources object');
  }
  const projected = projectDataSources(proposals);
  const lines = md.split('\n');
  for (const [id, definition] of Object.entries(proposals)) {
    const entries = report.entries.filter((entry): boolean => entry.use.source === id);
    if (
      !entries.length ||
      entries.some((entry): number | true | undefined => entry.matching !== 'matched' || entry.missing?.length)
    ) {
      errors.push(`${id}: all affected data uses must be matched without unresolved gaps`);
    }
    if (definition?.source?.type !== 'query') {
      errors.push(`${id}: expected a query source proposal`);
    }
    if (definition?.source?.initial || definition?.initial) {
      errors.push(`${id}: unexecuted proposals cannot include initial rows`);
    }
    errors.push(...candidateFieldErrors(id, projected.sources[id]?.fields ?? {}, entries, lines));
  }
  const candidate = structuredClone(page);
  candidate.dataSources = { ...candidate.dataSources, ...proposals };
  const parsed = parsePage(candidate);
  if (!parsed.ok) {
    errors.push(...parsed.errors.map((error): string => `${error.type} ${error.path} ${error.message}`));
  }
  if (errors.length > 0) {
    process.exitCode = 1;
  }
  return {
    errors,
    execution: 'not-run',
    pageUnchanged: true,
    pageSha256: report.pageSha256,
    mdSha256: report.mdSha256,
    dataSources: errors.length > 0 ? undefined : proposals,
    next: '真实执行并核对字段/粒度/条件/完整性后，才可写回目标页面；静态候选不是执行回执。',
  };
}

function fieldMappingErrors(
  fields: Record<string, CandidateField>,
  entries: CheckedEntry[],
  lines: string[],
  location: string,
): string[] {
  const errors: string[] = [];
  for (const [fieldId, field] of Object.entries(fields)) {
    const evidence = entries
      .filter((entry): boolean => entry.use.field === fieldId)
      .flatMap((entry): Array<{ from: number; to: number }> => entry.evidence);
    const queryField = field?.queryField;
    if (
      typeof queryField !== 'string' ||
      !evidence.some((item): boolean =>
        lines
          .slice(item.from - 1, item.to)
          .join('\n')
          .includes(queryField),
      )
    ) {
      errors.push(`${location}/${fieldId}: queryField requires cited document evidence`);
    }
  }
  return errors;
}

function candidateFieldErrors(
  id: string,
  fields: Record<string, CandidateField>,
  entries: CheckedEntry[],
  lines: string[],
): string[] {
  const errors = fieldMappingErrors(
    fields,
    entries.filter((entry): boolean => entry.use.recordListField === undefined),
    lines,
    id,
  );
  for (const [fieldId, field] of Object.entries(fields)) {
    if (field?.type !== 'recordList') {
      continue;
    }
    errors.push(
      ...fieldMappingErrors(
        field.items?.fields ?? {},
        entries.filter((entry): boolean => entry.use.recordListField === fieldId),
        lines,
        `${id}/${fieldId}/items`,
      ),
    );
  }
  return errors;
}
export function runAnalyzeDataCli(args: string[]): number {
  let exitCode = 0;
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  try {
    process.stdout.write(`${JSON.stringify(run(args))}\n`);
    exitCode = Number(process.exitCode ?? 0);
  } catch (error) {
    process.stderr.write(
      `${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n`,
    );
    exitCode = 2;
  } finally {
    process.exitCode = previousExitCode;
  }
  return exitCode;
}

if (
  !/^cli\.mjs$|^local-authoring-cli-core/.test(path.basename(fileURLToPath(import.meta.url))) &&
  process.argv[1] &&
  realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = runAnalyzeDataCli(process.argv.slice(2));
}
