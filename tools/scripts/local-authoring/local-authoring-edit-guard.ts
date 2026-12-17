import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { validatePageFile } from './local-authoring-validator';

const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const MANIFEST_NAME = 'snapshot-manifest.txt';
const SNAPSHOT_USAGE =
  'Usage: node cli.mjs snapshot <page.json> [new-attempt-dir] | --check <attempt-dir>';
const FINISH_USAGE =
  'cli.mjs finish-edit --page file --baseline frozen-file --baseline-sha256 hash --allow /pointer [--allow /pointer] [--expected-layout dashboard|report]';

export interface SnapshotReceipt {
  ok: true;
  folder: string;
  file: string;
  sha256: string;
}

export async function capturePageSnapshot(
  sourceArg: string,
  targetDir?: string,
): Promise<SnapshotReceipt> {
  const source = resolve(sourceArg);
  const bytes = await readFile(source);
  if (!source.endsWith('.json')) {
    throw new Error('Snapshot source must be a JSON page file');
  }
  const folder = targetDir
    ? resolve(targetDir)
    : await mkdtemp(join(tmpdir(), 'metriccanvas-attempt-'));
  if (targetDir) {
    await mkdir(folder);
  }
  const target = join(folder, basename(source));
  const sha256 = digest(bytes);
  await writeFile(target, bytes, { flag: 'wx' });
  await writeFile(
    join(folder, MANIFEST_NAME),
    `${JSON.stringify({ file: basename(source), sha256 }, null, 2)}\n`,
    { flag: 'wx' },
  );
  await chmod(target, 0o444);
  await chmod(join(folder, MANIFEST_NAME), 0o444);
  return { ok: true, folder, file: target, sha256 };
}

async function checkSnapshot(folderArg: string): Promise<SnapshotReceipt> {
  const folder = resolve(folderArg);
  const manifest = JSON.parse(await readFile(join(folder, MANIFEST_NAME), 'utf8')) as {
    file: string;
    sha256: string;
  };
  if (manifest.file !== basename(manifest.file)) {
    throw new Error('Invalid snapshot filename');
  }
  const actual = digest(await readFile(join(folder, manifest.file)));
  if (actual !== manifest.sha256) {
    throw new Error('Snapshot bytes changed after capture');
  }
  return { ok: true, folder, file: manifest.file, sha256: actual };
}

function writeStdoutJson(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function writeStderrJson(payload: unknown): void {
  process.stderr.write(`${JSON.stringify(payload)}\n`);
}

export async function runSnapshotCli(args: string[]): Promise<number> {
  try {
    if (args.length === 1 && args[0] === '--help') {
      writeStdoutJson({
        usage: SNAPSHOT_USAGE,
        defaultOutput: 'A unique directory in the system temporary directory',
        output: 'JSON with folder, file and sha256; input bytes are preserved without parsing',
      });
      return 0;
    }
    if (args.length === 2 && args[0] === '--check') {
      writeStdoutJson(await checkSnapshot(args[1]));
      return 0;
    }
    if ((args.length === 1 || args.length === 2) && !args[0].startsWith('--')) {
      writeStdoutJson(await capturePageSnapshot(args[0], args[1]));
      return 0;
    }
    throw new Error(SNAPSHOT_USAGE);
  } catch (error) {
    writeStderrJson({ ok: false, message: String(error) });
    return 1;
  }
}

interface FinishOptions {
  page: string;
  baseline: string;
  baselineSha256: string;
  expectedLayout?: 'dashboard' | 'report';
  allow: string[];
}

function parseFinishOptions(args: string[]): FinishOptions {
  if (args.length % 2 !== 0) {
    throw new Error(FINISH_USAGE);
  }
  const map: Record<string, string> = Object.create(null);
  const allow: string[] = [];
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    const value = args[i + 1];
    if (key === '--allow') {
      allow.push(value);
    } else {
      if (
        !['--page', '--baseline', '--baseline-sha256', '--expected-layout'].includes(key) ||
        key in map
      ) {
        throw new Error(FINISH_USAGE);
      }
      map[key] = value;
    }
  }
  return validateFinishOptions(map, allow);
}

function validateFinishOptions(map: Record<string, string>, allow: string[]): FinishOptions {
  if (!map['--page'] || !map['--baseline'] || !map['--baseline-sha256']) {
    throw new Error(FINISH_USAGE);
  }
  if (!/^[a-f0-9]{64}$/.test(map['--baseline-sha256'])) {
    throw new Error('Invalid baseline SHA256');
  }
  if (!allow.length || allow.some((ptr): boolean => !/^\/.+/.test(ptr) || /~(?![01])/u.test(ptr))) {
    throw new Error('At least one non-root JSON Pointer is required');
  }
  const layout = map['--expected-layout'];
  if (layout && layout !== 'dashboard' && layout !== 'report') {
    throw new Error('Invalid expected layout');
  }
  return {
    page: map['--page'],
    baseline: map['--baseline'],
    baselineSha256: map['--baseline-sha256'],
    expectedLayout: layout as 'dashboard' | 'report' | undefined,
    allow,
  };
}

const encodePointer = (key: string): string => key.replaceAll('~', '~0').replaceAll('/', '~1');

function isNonNullObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function changedPaths(before: unknown, after: unknown, at = ''): string[] {
  if (before === after) {
    return [];
  }
  if (!isNonNullObject(before) || !isNonNullObject(after)) {
    return [at];
  }
  if (Array.isArray(before) !== Array.isArray(after)) {
    return [at];
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length !== after.length) {
    return [at];
  }
  const beforeRec = before as Record<string, unknown>;
  const afterRec = after as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(beforeRec), ...Object.keys(afterRec)])].sort();
  return keys.flatMap((key): string[] => {
    const next = `${at}/${encodePointer(key)}`;
    if (!Object.hasOwn(beforeRec, key) || !Object.hasOwn(afterRec, key)) {
      return [next];
    }
    return changedPaths(beforeRec[key], afterRec[key], next);
  });
}

interface ScopeComparison {
  ok: boolean;
  changedCount: number;
  changedPaths: string[];
  unexpectedCount: number;
  unexpectedPaths: string[];
  pathsTruncated: boolean;
  comparison: string;
}

type ScopeCheck = ScopeComparison | { ok: false; error: string };

function scopeCheck(before: string, after: string, allowed: string[]): ScopeCheck {
  try {
    const changes = changedPaths(JSON.parse(before), JSON.parse(after));
    const unexpected = changes.filter(
      (at): boolean => !allowed.some((root): boolean => at === root || at.startsWith(`${root}/`)),
    );
    return {
      ok: unexpected.length === 0,
      changedCount: changes.length,
      changedPaths: changes.slice(0, 100),
      unexpectedCount: unexpected.length,
      unexpectedPaths: unexpected.slice(0, 100),
      pathsTruncated: changes.length > 100,
      comparison:
        'JSON values; object key order and number spelling are ignored; array order and value types are preserved',
    };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

export async function runFinishEditCli(
  args: string[],
  hooks?: { afterSnapshot?: (snapshotFile: string) => void },
): Promise<number> {
  try {
    if (args.length === 1 && args[0] === '--help') {
      writeStdoutJson({
        usage: FINISH_USAGE,
        output: [
          'One receipt: frozen candidate, allowed-scope comparison and full page validation.',
          'Does not write the target or establish business/runtime acceptance.',
        ].join(' '),
      });
      return 0;
    }
    const opts = parseFinishOptions(args);
    const baseline = await readFile(opts.baseline);
    if (digest(baseline) !== opts.baselineSha256) {
      throw new Error('Baseline identity mismatch; retain the original baseline');
    }
    const snapshot = await capturePageSnapshot(opts.page);
    hooks?.afterSnapshot?.(snapshot.file);
    const candidate = await readFile(snapshot.file);
    const outcome = validatePageFile(snapshot.file, { expectedLayout: opts.expectedLayout });
    const validation = { exitCode: outcome.failed ? 1 : 0, receipt: outcome.receipt };
    const scope = scopeCheck(baseline.toString('utf8'), candidate.toString('utf8'), opts.allow);
    const snapshotIntact = digest(await readFile(snapshot.file)) === snapshot.sha256;
    const currentMatchesSnapshot = digest(await readFile(opts.page)) === snapshot.sha256;
    const ok =
      scope.ok &&
      validation.exitCode === 0 &&
      Boolean(validation.receipt.ok) &&
      snapshotIntact &&
      currentMatchesSnapshot;
    writeStdoutJson({
      ok,
      status: ok ? 'static-verified' : 'rejected',
      baselineSha256: digest(baseline),
      snapshot,
      scope,
      validation,
      snapshotIntact,
      currentMatchesSnapshot,
      intent: 'not-assessed',
      runtime: 'not-assessed',
    });
    return ok ? 0 : 1;
  } catch (error) {
    writeStderrJson({ ok: false, status: 'call-error', error: String(error) });
    return 2;
  }
}
