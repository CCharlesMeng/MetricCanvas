import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parsePage } from '../../../packages/page/src/validate';
import { upgradePageDocument } from '../../../packages/page/src/upgrade/upgrade-document';
import { pageCapabilities, versionPolicy } from '../../../packages/page/src/version';
import { indexMetricDirectory, planMetricTips } from './local-authoring-metric-tips';

type Catalog = ReturnType<typeof indexMetricDirectory>;
type PageInput = { path: string; directory: string };
type Candidate = { path: string; document: Record<string, unknown> };
type PageReport = { report: Record<string, unknown>; output?: Candidate };
const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const minimumMinor = pageCapabilities['metric-card-row-definition-tip'].minor;

function walkDirectory(root: string, directory = ''): PageInput[] {
  return readdirSync(join(root, directory), { withFileTypes: true })
    .sort((left, right): number => left.name.localeCompare(right.name))
    .flatMap((entry): PageInput[] => {
      if (entry.isDirectory()) {
        return walkDirectory(root, join(directory, entry.name));
      }
      if (entry.isFile() && entry.name.endsWith('.json')) {
        return [{ path: join(root, directory, entry.name), directory }];
      }
      return [];
    });
}

function planPage(input: PageInput, catalog: Catalog | undefined, upgrade: boolean): PageReport {
  const bytes = readFileSync(input.path);
  const baseline = { file: input.path, sha256: hash(bytes) };
  let document: Record<string, unknown>;
  try {
    document = JSON.parse(bytes.toString('utf8'));
  } catch {
    return { report: { ...baseline, status: 'invalid-page', errors: ['页面文件不是有效 JSON'] } };
  }
  const parsed = parsePage(document);
  if (!parsed.ok) {
    return { report: { ...baseline, status: 'invalid-page', errors: parsed.errors } };
  }
  const page = { ...baseline, pageId: parsed.page.id, schemaVersion: parsed.page.schemaVersion };
  const plan = planMetricTips(document, catalog);
  if (!plan.changes) {
    return { report: { ...page, status: 'unchanged', cards: plan.cards } };
  }

  const [major, minor] = parsed.page.schemaVersion.split('.').map(Number);
  if (major === versionPolicy.major && minor >= minimumMinor) {
    return validateCandidate(page, input, plan);
  }
  if (!upgrade) {
    return { report: { ...page, status: 'upgrade-required', cards: plan.cards } };
  }
  return upgradeCandidate(page, input, document, catalog);
}

function upgradeCandidate(
  page: Record<string, unknown>,
  input: PageInput,
  document: Record<string, unknown>,
  catalog: Catalog | undefined,
): PageReport {
  const upgraded = upgradePageDocument(document);
  if (!upgraded.ok) {
    return { report: { ...page, status: 'upgrade-failed', errors: upgraded.errors } };
  }
  const plan = planMetricTips(upgraded.document as unknown as Record<string, unknown>, catalog);
  const migrated = {
    ...page,
    targetSchemaVersion: upgraded.toVersion,
    migration: upgraded.changes,
  };
  if (!plan.changes) {
    return { report: { ...migrated, status: 'unchanged', cards: plan.cards } };
  }
  return validateCandidate(migrated, input, plan);
}

function validateCandidate(
  page: Record<string, unknown>,
  input: PageInput,
  plan: ReturnType<typeof planMetricTips>,
): PageReport {
  const checked = parsePage(plan.candidate);
  const detail = { ...page, cards: plan.cards };
  if (!checked.ok) {
    return { report: { ...detail, status: 'invalid-candidate', errors: checked.errors } };
  }
  return {
    report: { ...detail, status: 'ready', changes: plan.changes },
    output: { path: join(input.directory, `${checked.page.id}.json`), document: plan.candidate },
  };
}

function writeCandidates(outputDir: string, results: PageReport[]): void {
  const candidates = results.flatMap(({ output }): Candidate[] => (output ? [output] : []));
  if (!candidates.length) {
    return;
  }
  if (new Set(candidates.map((candidate): string => candidate.path)).size !== candidates.length) {
    throw new Error('候选页面输出路径重复，请拆分输入批次');
  }
  mkdirSync(outputDir);
  for (const candidate of candidates) {
    const file = join(outputDir, candidate.path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(candidate.document, null, 2)}\n`, { flag: 'wx' });
  }
}

function run(args: string[]): { usage: string; output: string } | { catalogSha256?: string; pages: Array<{ candidate?: string }> } {
  const { values } = parseArgs({
    args,
    options: {
      help: { type: 'boolean' },
      page: { type: 'string', multiple: true },
      'pages-dir': { type: 'string' },
      catalog: { type: 'string' },
      'out-dir': { type: 'string' },
      upgrade: { type: 'boolean' },
    },
  });
  if (values.help) {
    return {
      usage:
        'configure-metric-tips.mjs (--page file.json ... | --pages-dir directory) [--catalog metrics.json] [--out-dir new-directory] [--upgrade]',
      output: '默认输出 JSON 试跑清单。指定 --out-dir 时写出已通过校验的候选页。',
    };
  }
  const pages = values.page ?? [];
  if (Boolean(pages.length) === Boolean(values['pages-dir'])) {
    throw new TypeError('请在 --page 与 --pages-dir 中选择一种输入');
  }
  if (values['out-dir'] && !values.catalog) {
    throw new TypeError('写出候选需要 --catalog');
  }
  const inputs = values['pages-dir']
    ? walkDirectory(resolve(values['pages-dir']))
    : [...new Set(pages.map((file): string => resolve(file)))].map((path): { path: string; directory: string } => ({
        path,
        directory: '',
      }));
  const bytes = values.catalog ? readFileSync(values.catalog) : undefined;
  const catalog = bytes ? indexMetricDirectory(JSON.parse(bytes.toString('utf8'))) : undefined;
  const results = inputs.map((file): PageReport => planPage(file, catalog, values.upgrade === true));
  const out = values['out-dir'] ? resolve(values['out-dir']) : undefined;
  if (out) {
    writeCandidates(out, results);
  }
  return {
    catalogSha256: bytes ? hash(bytes) : undefined,
    pages: results.map(({ report, output }): { candidate?: string | undefined } => ({
      ...report,
      ...(out && output ? { candidate: join(out, output.path) } : {}),
    })),
  };
}

export function runMetricTipsCli(args: string[]): number {
  try {
    process.stdout.write(`${JSON.stringify(run(args), null, 2)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
    return 2;
  }
}

if (
  !/(?:^|\/)(?:cli\.mjs|local-authoring-cli-core[^/]*)$/.test(fileURLToPath(import.meta.url)) &&
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = runMetricTipsCli(process.argv.slice(2));
}
