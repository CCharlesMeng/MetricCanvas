import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export type RecordRow = Record<string, string>;
export interface Feedback {
  batchId: string;
  source: string;
  combinationId?: string;
  supersedes?: string;
  tasks: RecordRow[];
  runs: RecordRow[];
  turns: RecordRow[];
  checks: RecordRow[];
  evidence: Record<string, string>;
}
const files = ['tasks', 'runs', 'turns', 'checks'] as const;
export function sha256(data: string): string {
  return createHash('sha256').update(data).digest('hex');
}
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const FORBIDDEN_PATTERNS = [
  /https?:\/\/|(?:^|\s)(?:10|127|192\.168)\.\d+\./i,
  /\b\S+@\S+\.\w+|\b1[3-9]\d{9}\b|\b(?:bearer\s+|sk-|ghp_|github_pat_)/i,
  /(?:password|api[_-]?key|token|cookie|secret)\s*[:=]/i,
];
const RESTRICTED_KEY_PATTERNS = [
  /^(?:.*rows|initial|document|password|secret|credentials?|authorization|cookie)$/i,
  /^(?:api[_-]?key|access[_-]?token|token|raw.*|private[_-]?key|systemPrompt)$/i,
  /^(?:__proto__|constructor|prototype)$/i,
];
function isForbiddenText(text: string): boolean {
  return FORBIDDEN_PATTERNS.some((pattern): boolean => pattern.test(text));
}
function isRestrictedKey(key: string): boolean {
  return RESTRICTED_KEY_PATTERNS.some((pattern): boolean => pattern.test(key));
}
function ensure(condition: unknown, reason: string): asserts condition {
  if (!condition) {
    throw new Error(reason);
  }
}

function scrub(value: unknown, depth = 0): void {
  ensure(depth < 24, 'excessive nesting');
  if (typeof value === 'string') {
    ensure(!isForbiddenText(value.normalize('NFKC')) && !value.includes('\0'), 'sensitive content');
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    ensure(!isRestrictedKey(key) && !isForbiddenText(key), 'restricted field');
    scrub(child, depth + 1);
  }
}
interface ParsedManifest extends Record<string, unknown> {
  format?: unknown;
  redacted?: unknown;
  files?: Record<string, string>;
  batchId: string;
  source: string;
  combinationId?: string;
  supersedes?: string;
}

interface ManualPayload extends Record<string, unknown> {
  format?: unknown;
  batchId: string;
  combinationId?: string;
  supersedes?: string;
  taskId?: string;
  runId?: string;
  messages?: string[];
  events?: RecordRow[];
  source?: unknown;
  sessionId?: string;
  releaseId?: string;
  status?: string;
  goal?: string;
  expected?: string;
  actual?: string;
  outcome?: string;
  reason?: string;
  userId?: string;
  change?: string;
  issueId?: string;
}

function parsed(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('invalid JSON');
  }
  scrub(value);
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'expected object');
  return value as Record<string, unknown>;
}

function safeText(path: string): string {
  const stat = lstatSync(path);
  ensure(stat.isFile() && stat.nlink === 1 && stat.size <= 1_000_000, 'restricted attachment');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

function attachments(root: string, hashes: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const dir = join(root, 'evidence');
  if (existsSync(dir)) {
    ensure(lstatSync(dir).isDirectory(), 'restricted evidence directory');
    for (const name of readdirSync(dir)) {
      const key = `evidence/${name}`;
      ensure(/^[a-zA-Z0-9_-]+\.(?:txt|json)$/.test(name), 'restricted attachment path');
      const content = safeText(join(dir, name));
      ensure(sha256(content) === hashes[key], 'attachment digest mismatch');
      ensure(content.trim(), 'empty attachment');
      if (name.endsWith('.json')) {
        parsed(content);
      } else {
        scrub(content);
        ensure(!/[{}\[\]]|(?:rows|口令|密钥|原始数据)\s*[:：]/i.test(content), 'restricted text');
      }
      out[key] = content;
    }
  }
  return out;
}

function standard(root: string): Feedback {
  ensure(lstatSync(root).isDirectory(), 'invalid batch root');
  const manifest = parsed(safeText(join(root, 'manifest.json'))) as ParsedManifest;
  ensure(manifest.format === 'dashboard-feedback/1', 'unknown format');
  ensure(
    manifest.redacted === true && manifest.files && typeof manifest.files === 'object',
    'redaction or digest missing',
  );
  const manifestFiles = manifest.files as Record<string, string>;
  const evidence = attachments(root, manifestFiles);
  const allowed = new Set([...files.map((f): string => `${f}.jsonl`), ...Object.keys(evidence)]);
  ensure(
    Object.keys(manifestFiles).every((path): boolean => allowed.has(path)),
    'unexpected attachment',
  );
  ensure(
    readdirSync(root).every(
      (path): boolean => allowed.has(path) || ['manifest.json', 'evidence'].includes(path),
    ),
    'unexpected file',
  );
  const read = (file: string): RecordRow[] => {
    const name = `${file}.jsonl`;
    const text = safeText(join(root, name));
    ensure(sha256(text) === manifestFiles[name], `digest mismatch: ${name}`);
    return text
      .split(/\r?\n/)
      .filter((line): string => line.trim())
      .map((line): RecordRow => parsed(line) as RecordRow);
  };
  const { batchId, source, combinationId, supersedes } = manifest;
  return {
    batchId,
    source,
    combinationId,
    supersedes,
    evidence,
    tasks: read('tasks'),
    runs: read('runs'),
    turns: read('turns'),
    checks: read('checks'),
  };
}

export function manual(text: string): Feedback {
  const m = parsed(text) as ManualPayload;
  ensure(m.format === 'dashboard-manual/1', 'unknown manual format');
  const { batchId, combinationId, supersedes } = m;
  const taskId = m.taskId ?? batchId;
  const runId = m.runId ?? `${batchId}-run`;
  const messages: string[] = m.messages ?? [];
  ensure(
    Array.isArray(messages) && messages.every((v): boolean => typeof v === 'string'),
    'invalid dialogue',
  );
  ensure(Array.isArray(m.events ?? []), 'invalid events');
  const task = manualTask(m as RecordRow, taskId);
  const turns = messages.map((message, i): RecordRow => ({ runId, turnId: String(i + 1), message }));
  const checks = (m.events ?? []).map((event: RecordRow, i: number): RecordRow => ({
    ...event,
    runId,
    checkId: `event-${i + 1}`,
  }));
  const batch = {
    batchId,
    source: m.source === 'synthetic' ? 'synthetic' : 'manual',
    combinationId,
    supersedes,
    evidence: {},
    tasks: [task],
    runs: [
      {
        runId,
        taskId,
        sessionId: m.sessionId ?? '',
        releaseId: m.releaseId ?? '',
        status: m.status ?? 'unknown',
      },
    ],
    turns,
    checks,
  };
  validate(batch);
  return batch;
}

function keysFor(kind: (typeof files)[number], row: RecordRow): string[] {
  if (kind === 'tasks') {
    return [row.taskId];
  }
  if (kind === 'runs') {
    return [row.runId];
  }
  if (kind === 'turns') {
    return [row.runId, row.turnId, row.eventId ?? 'turn'];
  }
  return [row.runId, row.turnId ?? 'final', row.checkId, row.graderVersion ?? 'manual'];
}
function rowId(kind: (typeof files)[number], row: RecordRow): string {
  const parts = keysFor(kind, row);
  ensure(
    parts.every((id): boolean => typeof id === 'string' && idPattern.test(id)),
    'invalid record ID',
  );
  return parts.join('/');
}

function validateRows(batch: Feedback): void {
  const seen = new Set<string>();
  for (const kind of files) {
    for (const row of batch[kind]) {
      ensure(
        Object.values(row).every((v): boolean => typeof v === 'string'),
        'only redacted scalar summaries accepted',
      );
      const key = `${kind}/${rowId(kind, row)}`;
      ensure(!seen.has(key), 'duplicate row');
      seen.add(key);
      if (row.attachment) {
        ensure(Object.hasOwn(batch.evidence, row.attachment), 'missing evidence');
      }
    }
  }
}

function validate(batch: Feedback): void {
  scrub(batch);
  ensure(typeof batch.batchId === 'string' && idPattern.test(batch.batchId), 'invalid batch ID');
  ensure(['synthetic', 'manual', 'relay'].includes(batch.source), 'unknown source');
  if (batch.combinationId) {
    ensure(
      typeof batch.combinationId === 'string' && idPattern.test(batch.combinationId),
      'invalid combination',
    );
  }
  ensure(batch.tasks.length > 0, 'missing tasks');
  validateRows(batch);
  validateReferences(batch);
}

function validateReferences(batch: Feedback): void {
  const tasks = new Set(batch.tasks.map((t): string => t.taskId));
  const runs = new Map(batch.runs.map((r): [string, string] => [r.runId, r.taskId]));
  const turns = new Set(batch.turns.map((t): string => `${t.runId}/${t.turnId}`));
  for (const run of batch.runs) {
    ensure(tasks.has(run.taskId), 'dangling task');
    if (run.retryOf) {
      ensure(runs.get(run.retryOf) === run.taskId && run.retryOf !== run.runId, 'dangling retry');
    }
  }
  const events = new Set(batch.turns.map((t): string => [t.runId, t.turnId, t.eventId].join('/')));
  for (const row of [...batch.turns, ...batch.checks]) {
    if (row.eventId) {
      ensure(events.has([row.runId, row.turnId, row.eventId].join('/')), 'dangling event');
    }
    ensure(runs.has(row.runId), 'dangling run');
    if (row.turnId) {
      ensure(turns.has(`${row.runId}/${row.turnId}`), 'dangling turn');
    }
    if (row.parentTurnId) {
      ensure(
        row.parentTurnId !== row.turnId && turns.has(`${row.runId}/${row.parentTurnId}`),
        'dangling parent',
      );
    }
  }
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key: string, v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]): number => a.localeCompare(b)))
      : v,
  );
}
function detectConflict(history: Feedback[], batch: Feedback): void {
  if (batch.supersedes) {
    ensure(
      history.some((b): boolean => b.batchId === batch.supersedes),
      'missing original',
    );
  }
  for (const kind of files) {
    const incoming = new Map(batch[kind].map((row): [string, string] => [rowId(kind, row), canonical(row)]));
    for (const old of history) {
      for (const row of old[kind]) {
        const current = incoming.get(rowId(kind, row));
        if (current !== undefined && current !== canonical(row)) {
          throw new Error(`record conflict: ${kind}/${rowId(kind, row)}`);
        }
      }
    }
  }
}

function readLedgerFeedback(text: string): Feedback {
  const raw = parsed(text);
  return {
    batchId: typeof raw.batchId === 'string' ? raw.batchId : '',
    source: typeof raw.source === 'string' ? raw.source : '',
    ...(typeof raw.combinationId === 'string' ? { combinationId: raw.combinationId } : {}),
    ...(typeof raw.supersedes === 'string' ? { supersedes: raw.supersedes } : {}),
    tasks: Array.isArray(raw.tasks) ? (raw.tasks as RecordRow[]) : [],
    runs: Array.isArray(raw.runs) ? (raw.runs as RecordRow[]) : [],
    turns: Array.isArray(raw.turns) ? (raw.turns as RecordRow[]) : [],
    checks: Array.isArray(raw.checks) ? (raw.checks as RecordRow[]) : [],
    evidence:
      raw.evidence && typeof raw.evidence === 'object' && !Array.isArray(raw.evidence)
        ? (raw.evidence as Record<string, string>)
        : {},
  };
}

export function importFeedback(path: string, ledger: string): { batch: Feedback; duplicate: boolean } {
  const batch = lstatSync(path).isDirectory() ? standard(path) : manual(safeText(path));
  validate(batch);
  mkdirSync(ledger, { recursive: true, mode: 0o700 });
  ensure(lstatSync(ledger).isDirectory(), 'invalid ledger');
  const lock = join(ledger, '.import');
  mkdirSync(lock);
  try {
    const history: Feedback[] = readdirSync(ledger)
      .filter((n): boolean => /^[a-f0-9]{64}\.json$/.test(n))
      .map((n): Feedback => readLedgerFeedback(safeText(join(ledger, n))));
    const existing = history.find((b): boolean => b.batchId === batch.batchId);
    if (existing) {
      ensure(canonical(existing) === canonical(batch), 'batch conflict');
      return { batch, duplicate: true };
    }
    detectConflict(history, batch);
    ensure(Buffer.byteLength(canonical(batch)) <= 1_000_000, 'batch too large');
    const tmp = join(lock, randomUUID());
    writeFileSync(tmp, canonical(batch), { flag: 'wx', mode: 0o600 });
    renameSync(tmp, join(ledger, `${sha256(batch.batchId)}.json`));
    return { batch, duplicate: false };
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function manualTask(m: RecordRow, taskId: string): RecordRow {
  return {
    taskId,
    goal: m.goal ?? '',
    expected: m.expected ?? '',
    actual: m.actual ?? '',
    outcome: m.outcome ?? 'unknown',
    reason: m.reason ?? '',
    userId: m.userId ?? '',
    change: m.change ?? 'unknown',
    issueId: m.issueId ?? taskId,
  };
}
