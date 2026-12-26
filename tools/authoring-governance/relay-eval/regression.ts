import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { Feedback } from './feedback';
import { requireValue } from './require-value';
import { analyze } from './triage';

const ROW_DATA_KEYS = new Set([
  'rows',
  'initial',
  'initialrows',
  'previewrows',
  'rawrows',
  'samplerows',
  'data',
]);

const SECRET_KEY_TOKENS = [
  'token',
  'secret',
  'password',
  'passwd',
  'apikey',
  'api_key',
  'authorization',
  'cookie',
  'credential',
  'private_key',
  'privatekey',
  'access_key',
  'accesskey',
  'bearer',
  'session_id',
  'sessionid',
] as const;

const SECRET_VALUE_RE =
  /(?:bearer\s+[A-Za-z0-9._-]{8,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16})/gi;

const MAX_SUMMARY_STR_LEN = 120;
const MAX_SUMMARY_ITEMS = 8;

type SensitiveKind = 'secret' | 'row_data' | null;
type DiffOp = 'add' | 'remove' | 'replace';

interface DiffEntry {
  path: string;
  op: DiffOp;
  before: unknown;
  after: unknown;
  redacted: boolean;
}

export interface RegressionDraftResult {
  batchId: string;
  taskId: string;
  review: { reason: string; reviewer: string };
  caseId: string;
  workItems: string[];
  before: string;
  after: string;
  result: Record<string, unknown>;
}

function fingerprint(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isConfirmedCorrectionReview(
  review: { reason: string; reviewer: string },
  task: { change?: unknown },
): boolean {
  if (task.change !== 'correction') {
    return false;
  }
  return review.reason === 'correction' && review.reviewer.trim().length > 0;
}

function escapePointerToken(token: string | number): string {
  return String(token).replaceAll('~', '~0').replaceAll('/', '~1');
}

function joinPointer(base: string, token: string | number): string {
  const escaped = escapePointerToken(token);
  return base ? `${base}/${escaped}` : `/${escaped}`;
}

function isRowDataKey(key: string, value: unknown): boolean {
  const lowered = key.trim().toLowerCase();
  if (lowered === 'data') {
    return Array.isArray(value);
  }
  return ROW_DATA_KEYS.has(lowered);
}

function isSecretKey(key: string): boolean {
  const lowered = key.trim().toLowerCase();
  return SECRET_KEY_TOKENS.some((token): boolean => lowered.includes(token));
}

function classifySensitiveKey(key: string, beforeVal: unknown, afterVal: unknown): SensitiveKind {
  if (isSecretKey(key)) {
    return 'secret';
  }
  if (isRowDataKey(key, beforeVal) || isRowDataKey(key, afterVal)) {
    return 'row_data';
  }
  return null;
}

function truncateString(text: string): string {
  if (text.length <= MAX_SUMMARY_STR_LEN) {
    return text;
  }
  return `${text.slice(0, MAX_SUMMARY_STR_LEN)}...`;
}

function redactString(text: string): [string, boolean] {
  SECRET_VALUE_RE.lastIndex = 0;
  if (SECRET_VALUE_RE.test(text)) {
    SECRET_VALUE_RE.lastIndex = 0;
    const cleaned = text.replace(SECRET_VALUE_RE, '[REDACTED_SECRET]');
    return [truncateString(cleaned), true];
  }
  return [truncateString(text), false];
}

function summarizeRowPayload(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) {
    return { redacted: 'row_data', rowCount: value.length };
  }
  if (isRecordObject(value)) {
    return { redacted: 'row_data', keyCount: Object.keys(value).length };
  }
  return { redacted: 'row_data' };
}

function sanitizeArray(items: unknown[], depth: number): [unknown[], boolean] {
  let redacted = false;
  const out: unknown[] = [];
  for (const item of items.slice(0, MAX_SUMMARY_ITEMS)) {
    const [clean, itemRedacted] = sanitizeValue(item, depth + 1);
    out.push(clean);
    redacted = redacted || itemRedacted;
  }
  if (items.length > MAX_SUMMARY_ITEMS) {
    out.push(`...(+${items.length - MAX_SUMMARY_ITEMS} items)`);
  }
  return [out, redacted];
}

function sanitizeRecord(
  record: Record<string, unknown>,
  depth: number,
): [Record<string, unknown>, boolean] {
  let redacted = false;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const val = record[key];
    if (isSecretKey(key)) {
      out[key] = '[REDACTED_SECRET]';
      redacted = true;
    } else if (isRowDataKey(key, val)) {
      out[key] = summarizeRowPayload(val);
      redacted = true;
    } else {
      const [clean, valRedacted] = sanitizeValue(val, depth + 1);
      out[key] = clean;
      redacted = redacted || valRedacted;
    }
  }
  return [out, redacted];
}

function sanitizeValue(value: unknown, depth = 0): [unknown, boolean] {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return [value, false];
  }
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (depth >= 4) {
    return [`<${Array.isArray(value) ? 'array' : typeof value}>`, false];
  }
  if (Array.isArray(value)) {
    return sanitizeArray(value, depth);
  }
  if (isRecordObject(value)) {
    return sanitizeRecord(value, depth);
  }
  return [truncateString(String(value)), false];
}

function makeDiffEntry(
  path: string,
  op: DiffOp,
  beforeVal: unknown,
  afterVal: unknown,
  forceKind: SensitiveKind = null,
): DiffEntry {
  const hasBefore = op === 'remove' || op === 'replace';
  const hasAfter = op === 'add' || op === 'replace';
  if (forceKind === 'secret') {
    return {
      path,
      op,
      before: hasBefore ? '[REDACTED_SECRET]' : null,
      after: hasAfter ? '[REDACTED_SECRET]' : null,
      redacted: true,
    };
  }
  if (forceKind === 'row_data') {
    return {
      path,
      op,
      before: hasBefore ? summarizeRowPayload(beforeVal) : null,
      after: hasAfter ? summarizeRowPayload(afterVal) : null,
      redacted: true,
    };
  }
  const [beforeClean, beforeRedacted] = hasBefore ? sanitizeValue(beforeVal) : [null, false];
  const [afterClean, afterRedacted] = hasAfter ? sanitizeValue(afterVal) : [null, false];
  return {
    path,
    op,
    before: beforeClean,
    after: afterClean,
    redacted: beforeRedacted || afterRedacted,
  };
}

function diffRecords(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  basePath: string,
  out: DiffEntry[],
): void {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const key of keys) {
    const childPath = joinPointer(basePath, key);
    const inBefore = Object.hasOwn(before, key);
    const inAfter = Object.hasOwn(after, key);
    const bVal = before[key];
    const aVal = after[key];
    const forceKind = classifySensitiveKey(key, bVal, aVal);

    if (!inBefore) {
      out.push(makeDiffEntry(childPath, 'add', null, aVal, forceKind));
      continue;
    }
    if (!inAfter) {
      out.push(makeDiffEntry(childPath, 'remove', bVal, null, forceKind));
      continue;
    }
    if (!isDeepStrictEqual(bVal, aVal)) {
      if (forceKind !== null) {
        out.push(makeDiffEntry(childPath, 'replace', bVal, aVal, forceKind));
      } else {
        diffNodes(bVal, aVal, childPath, out);
      }
    }
  }
}

function diffArrays(before: unknown[], after: unknown[], basePath: string, out: DiffEntry[]): void {
  const shared = Math.min(before.length, after.length);
  for (let idx = 0; idx < shared; idx += 1) {
    if (!isDeepStrictEqual(before[idx], after[idx])) {
      diffNodes(before[idx], after[idx], joinPointer(basePath, idx), out);
    }
  }
  for (let idx = shared; idx < after.length; idx += 1) {
    out.push(makeDiffEntry(joinPointer(basePath, idx), 'add', null, after[idx]));
  }
  for (let idx = shared; idx < before.length; idx += 1) {
    out.push(makeDiffEntry(joinPointer(basePath, idx), 'remove', before[idx], null));
  }
}

function diffNodes(before: unknown, after: unknown, basePath: string, out: DiffEntry[]): void {
  if (isDeepStrictEqual(before, after)) {
    return;
  }
  if (isRecordObject(before) && isRecordObject(after)) {
    diffRecords(before, after, basePath, out);
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    diffArrays(before, after, basePath, out);
    return;
  }
  out.push(makeDiffEntry(basePath || '/', 'replace', before, after));
}

function countSectionComponents(sections: unknown[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const section of sections) {
    if (!isRecordObject(section) || !Array.isArray(section.components)) {
      continue;
    }
    for (const comp of section.components) {
      if (isRecordObject(comp) && typeof comp.type === 'string') {
        counts[comp.type] = (counts[comp.type] ?? 0) + 1;
      }
    }
  }
  return counts;
}

function extractSanitizedMetadata(doc: Record<string, unknown>): Record<string, unknown> {
  const dataSources = isRecordObject(doc.dataSources) ? doc.dataSources : {};
  const sections = Array.isArray(doc.sections) ? doc.sections : [];
  return {
    schemaVersion: doc.schemaVersion ?? null,
    layoutForm: doc.layoutForm ?? doc.layout ?? null,
    dataSourceIds: Object.keys(dataSources).sort(),
    sectionCount: sections.length,
    componentTypes: countSectionComponents(sections),
  };
}

function resolveDocLayout(
  beforeDoc: Record<string, unknown>,
  afterDoc: Record<string, unknown>,
): string | null {
  const candidates = [afterDoc.layoutForm, afterDoc.layout, beforeDoc.layoutForm, beforeDoc.layout];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function buildRegressionCase(
  caseId: string,
  prompt: string,
  beforeDoc: Record<string, unknown>,
  afterDoc: Record<string, unknown>,
): Record<string, unknown> {
  const diffs: DiffEntry[] = [];
  diffNodes(beforeDoc, afterDoc, '', diffs);
  const preserveExcept = diffs.map((entry): string => entry.path);
  const touchesDataSources = preserveExcept.some(
    (path): boolean => path === '/dataSources' || path.startsWith('/dataSources/'),
  );
  const noDataQuery = !touchesDataSources;
  const [cleanPrompt] = redactString(prompt.trim());
  const expected: Record<string, unknown> = {
    preserveExcept,
    noDataQuery,
    ...(noDataQuery ? {} : { requiresDataQuery: true }),
  };
  const layout = resolveDocLayout(beforeDoc, afterDoc);
  return {
    id: caseId.trim(),
    workflow: 'edit',
    layer: noDataQuery && preserveExcept.length <= 3 ? 'foundation' : 'endToEnd',
    componentStage: noDataQuery ? 'assembly' : 'execution',
    dimensions: noDataQuery
      ? { analysisAndInsights: 0.1, visualizationPresentation: 0.3, stabilityRobustness: 0.6 }
      : { analysisAndInsights: 0.4, visualizationPresentation: 0.2, stabilityRobustness: 0.4 },
    targetedFailureTags: noDataQuery
      ? ['edit_scope_leak', 'schema_or_assembly_error']
      : ['dqe_semantic_drift', 'edit_scope_leak'],
    expectedFailureTags: [],
    prompt: cleanPrompt,
    expected,
    diffSummary: diffs,
    sanitizedMetadata: {
      before: extractSanitizedMetadata(beforeDoc),
      after: extractSanitizedMetadata(afterDoc),
    },
    sourceProvenance: 'sanitized-workbench-diff',
    ...(layout ? { layout } : {}),
  };
}

function readJsonDocument(filePath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!isRecordObject(parsed)) {
    throw new Error('before and after must both be JSON objects');
  }
  return parsed;
}

// Caller selects sanitized local documents; attachment names and commands are never taken from feedback.
export function regressionDraft(
  batch: Feedback,
  taskId: string,
  before: string,
  after: string,
  review: { reason: string; reviewer: string },
  python?: string,
): RegressionDraftResult;
export function regressionDraft(
  batch: Feedback,
  taskId: string,
  before: string,
  after: string,
  ...tail: [{ reason: string; reviewer: string }, string?]
): RegressionDraftResult {
  const [review] = tail;
  const task = batch.tasks.find((t): boolean => t.taskId === taskId);
  if (!task || !isConfirmedCorrectionReview(review, task)) {
    throw new Error('Requires confirmed correction');
  }
  const items = analyze([batch]).drafts.filter((d): boolean => d.taskId === taskId);
  if (!items.length) {
    throw new Error('Requires traceable issue');
  }
  const firstItem = requireValue('traceable regression draft', items[0]);
  const caseId = `feedback-${firstItem.workItemId.slice(0, 16)}`;
  const result = buildRegressionCase(
    caseId,
    task.goal,
    readJsonDocument(before),
    readJsonDocument(after),
  );
  if (!Array.isArray(result.diffSummary) || result.diffSummary.length === 0) {
    throw new Error('Missing change');
  }
  return {
    batchId: batch.batchId,
    taskId,
    review,
    caseId,
    workItems: items.map((item): string => item.workItemId),
    before: fingerprint(before),
    after: fingerprint(after),
    result,
  };
}
