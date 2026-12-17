import { linkAbortSignals } from '../abort-signals';
import { debugWarn } from '../debug-warnings';
import { dqeTimeoutMs, MIN_DQE_TIMEOUT_MS } from '../dqe-timeout';
import type {
  DataSnapshot,
  DataWarning,
  EffectiveQuery,
  Row,
  TableQueryView,
} from '@metriccanvas/page/internal';
import type { QueryRunner } from '../query-runner';
import { rawSnapshot } from '../snapshots';
import { evaluateTableView } from '../table/table-view';
import { assertCompleteRowLimit } from '../source-program/range-policy';

export interface RecoveryContext {
  pageId: string;
  sourceId: string;
  signal: AbortSignal;
  warnings: Map<string, DataWarning>;
  bytes: number;
  maxBytes: number;
  scanned: number;
  maxScan: number;
}
export function recoverable(cause: unknown): boolean {
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
  return (
    code === 'DQE_ROW_CONTRACT_ERROR' ||
    code === 'DQE_FIELD_MAPPING_ERROR' ||
    code === 'DQE_ITEM_ERROR' ||
    code === 'EXPORT_INCOMPLETE_DATA' ||
    (cause instanceof Error && 'resultIssue' in cause && cause.resultIssue === true)
  );
}
export async function withTableRecovery<T>(
  read: () => Promise<T>,
  recover: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    signal?.throwIfAborted();
    if (!recoverable(cause)) {
      throw cause;
    }
    return recover().catch((failure: unknown): never => {
      signal?.throwIfAborted();
      if (failure instanceof Error && failure.name === 'TimeoutError') {
        throw Object.assign(new Error('异常数据整理已超时'), { code: 'DQE_TIMEOUT' });
      }
      throw failure;
    });
  }
}
export function recoveryContext(
  pageId: string,
  sourceId: string,
  signal?: AbortSignal,
  timeout = MIN_DQE_TIMEOUT_MS,
  maxBytes = 64 * 1024 * 1024,
): RecoveryContext & { dispose: () => void } {
  const linked = linkAbortSignals([signal, AbortSignal.timeout(dqeTimeoutMs(timeout))]);
  return {
    pageId,
    sourceId,
    ...linked,
    warnings: new Map<string, DataWarning>(),
    bytes: 0,
    maxBytes,
    scanned: 0,
    maxScan: Infinity,
  };
}
export function warn(context: RecoveryContext, sourceId: string, message: string, count = 1): void {
  const key = JSON.stringify([sourceId, message]);
  const previous = context.warnings.get(key);
  context.warnings.set(key, {
    code: 'TABLE_RESULT_RECOVERED',
    sourceId,
    message,
    count: (previous?.count ?? 0) + count,
  });
}
export async function recoveryRows(
  query: EffectiveQuery,
  runner: QueryRunner,
  scope: string,
  context: RecoveryContext,
  { sourceId, maxRows, batchSize = 200 }: { sourceId: string; maxRows: number; batchSize?: number },
): Promise<Row[]> {
  const rows: Row[] = [];
  const limit = Math.min(batchSize, maxRows);
  let expected: number | undefined;
  let done = false;
  while (!done) {
    context.signal.throwIfAborted();
    const result = await runner.run(
      { ...query, resultPolicy: 'display', pagination: { offset: rows.length, limit } },
      { pageId: context.pageId, dataSourceIds: [context.sourceId, sourceId] },
      scope,
      context.signal,
    );
    context.signal.throwIfAborted();
    if (result.status === 'error') {
      if (!recoverable(result.error)) {
        throw Object.assign(new Error(result.error.message), { code: result.error.code });
      }
      warn(context, sourceId, '部分查询结果不可用，已保留可用数据');
      return rows;
    }
    if (result.status === 'loading') {
      throw new Error('查询尚未完成');
    }
    const batch = result.status === 'ready' ? result.rows : [];
    context.scanned += batch.length;
    if (context.scanned > context.maxScan) {
      throw recoveryLimit();
    }
    checkRecoveryBudget(context, rows.length, batch, maxRows);
    checkRecoveryCount(context, sourceId, result.totalCount, expected);
    expected = validTotal(result.totalCount) ? result.totalCount : undefined;
    rows.push(...batch);
    if (batch.length < limit || (expected !== undefined && rows.length >= expected)) {
      if (expected !== rows.length) {
        warn(context, sourceId, '上游总数与可用窗口不一致，结果可能有缺项');
      }
      done = true;
      continue;
    }
    if (rows.length >= maxRows) {
      throw recoveryLimit();
    }
  }
  return rows;
}
function checkRecoveryBudget(
  context: RecoveryContext,
  count: number,
  batch: Row[],
  maxRows: number,
): void {
  context.bytes += new TextEncoder().encode(JSON.stringify(batch)).byteLength;
  if (count + batch.length > maxRows) {
    throw recoveryLimit();
  }
  if (context.bytes > context.maxBytes) {
    throw Object.assign(new Error('异常数据整理超过字节预算，请缩小筛选范围'), {
      code: 'DQE_QUERY_REJECTED',
    });
  }
}
function checkRecoveryCount(
  context: RecoveryContext,
  sourceId: string,
  total?: number,
  expected?: number,
): void {
  if (!validTotal(total) || (expected !== undefined && total !== expected)) {
    warn(context, sourceId, '上游总数不可确认，结果可能有缺项');
  }
}
function validTotal(total?: number): total is number {
  return total !== undefined && Number.isSafeInteger(total) && total >= 0;
}
function recoveryLimit(): Error {
  return Object.assign(new Error('异常数据整理超过行数上限，请缩小筛选范围'), {
    code: 'DQE_QUERY_REJECTED',
  });
}
export function recoveryView(
  context: RecoveryContext,
  rows: Row[],
  view: TableQueryView,
  complete: boolean,
  maxRows?: number,
): { snapshot: DataSnapshot; viewCorrection?: TableQueryView } {
  context.signal.throwIfAborted();
  checkRecoveryBudget(context, 0, rows, Infinity);
  const result = evaluateTableView(rows, view, complete);
  if (complete) {
    assertCompleteRowLimit(result.totalCount, maxRows);
  }
  const warnings = [...context.warnings.values()];
  debugWarn('[MetricCanvas][TABLE_RESULT_RECOVERED] 表格已兼容异常数据，结果有缺项或经过整理', {
    pageId: context.pageId,
    sourceId: context.sourceId,
    warnings,
  });
  const snapshot = { ...rawSnapshot(result.rows, result.totalCount), warnings };
  return {
    snapshot,
    ...(result.pageIndex === view.pageIndex
      ? {}
      : { viewCorrection: { ...view, pageIndex: result.pageIndex } }),
  };
}
