import { linkAbortSignals } from '../abort-signals';
import { dqeTimeoutMs } from '../dqe-timeout';
import {
  type DataSnapshot,
  restoreCellFallbacks,
  queryResultFieldContract,
  validateContractRows,
  type EffectiveQuery,
  type Row,
  type FieldDefinition,
} from '@metriccanvas/page/internal';
import type { QueryRunner } from '../query-runner';
import { intersectQueryFilters } from '../query/intersect-filters';
import { joinMember, recordConfig, type PagedJoinPlan } from './plan';
import { rowFailure } from './rows';
export function recordLimit(message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: 'DQE_QUERY_REJECTED' });
}
export interface RecordBudget {
  rows: number;
  bytes: number;
  maxRows?: number;
  maxBytes: number;
  signal: AbortSignal;
}

export function chargeRows(budget: RecordBudget, rows: readonly Row[], domain: boolean): void {
  budget.signal.throwIfAborted();
  budget.bytes += new TextEncoder().encode(JSON.stringify(rows)).byteLength;
  if (domain) {
    budget.rows += rows.length;
  }
  if (budget.maxRows !== undefined && budget.rows > budget.maxRows) {
    throw recordLimit('记录关联超过行数预算，请缩小筛选范围');
  }
  if (budget.bytes > budget.maxBytes) {
    throw recordLimit('记录关联超过字节预算，请缩小筛选范围');
  }
}
function batchRows(
  result: Awaited<ReturnType<QueryRunner['run']>>,
  offset: number,
  limit: number,
  expected: number | undefined,
): { rows: Row[]; total: number } {
  if (result.status === 'error') {
    throw Object.assign(new Error(result.error.message), { code: result.error.code });
  }
  if (result.status === 'loading') {
    throw rowFailure('成员结果尚未完成');
  }
  const rows = result.status === 'ready' ? result.rows : [];
  const total = result.totalCount;
  if (total === undefined || !Number.isSafeInteger(total) || total < 0) {
    throw rowFailure('记录分批读取必须返回准确总数');
  }
  if (expected !== undefined && expected !== total) {
    throw rowFailure('记录分批读取期间总数变化，请刷新');
  }
  if (rows.length !== Math.min(limit, Math.max(0, total - offset))) {
    throw rowFailure('记录分批读取窗口被截断');
  }
  if (result.status === 'ready') {
    restoreCellFallbacks(rows, result.cellFallbacks);
  }
  return { rows, total };
}
export function validateRecordRows(rows: Row[], fields: Record<string, FieldDefinition>): void {
  const contract = Object.fromEntries(
    Object.entries(fields).map(([id, field]): [string, FieldDefinition] => [id, queryResultFieldContract(field)]),
  );
  if (!validateContractRows(rows, contract).ok) {
    throw rowFailure('记录结果违反字段契约');
  }
}
interface RecordExecution {
  runner: QueryRunner;
  scope: string;
  budget: RecordBudget;
}

async function readRecordBatch(
  plan: PagedJoinPlan,
  id: string,
  query: EffectiveQuery,
  { runner, scope, budget }: RecordExecution,
): Promise<DataSnapshot> {
  const timeout = AbortSignal.timeout(dqeTimeoutMs(recordConfig(plan).timeoutMs));
  const { signal, dispose } = linkAbortSignals([budget.signal, timeout]);
  try {
    const result = await runner.run(
      query,
      {
        pageId: plan.page.id,
        dataSourceIds: [plan.sourceId, plan.source.source.members[id].source],
      },
      scope,
      signal,
    );
    signal.throwIfAborted();
    return result;
  } catch (cause) {
    budget.signal.throwIfAborted();
    if (timeout.aborted) {
      throw Object.assign(new Error('记录关联单批读取超时'), { code: 'DQE_TIMEOUT' });
    }
    throw cause;
  } finally {
    dispose();
  }
}
export async function readRecordBatches(
  plan: PagedJoinPlan,
  id: string,
  query: EffectiveQuery,
  {
    runner,
    scope,
    budget,
    domain = false,
  }: { runner: QueryRunner; scope: string; budget: RecordBudget; domain?: boolean },
): Promise<Row[]> {
  if (!intersectQueryFilters(query)) {
    return [];
  }
  const rows: Row[] = [];
  const limit = recordConfig(plan).batchSize ?? 10;
  let expected: number | undefined;
  do {
    budget.signal.throwIfAborted();
    const result = await readRecordBatch(
      plan,
      id,
      { ...query, pagination: { offset: rows.length, limit } },
      { runner, scope, budget },
    );
    budget.signal.throwIfAborted();
    const batch = batchRows(result, rows.length, limit, expected);
    expected = batch.total;
    if (domain && budget.maxRows !== undefined && expected > budget.maxRows) {
      throw recordLimit('记录关联超过行数预算，请缩小筛选范围');
    }
    validateRecordRows(batch.rows, joinMember(plan.members, id).fields);
    chargeRows(budget, batch.rows, domain);
    rows.push(...batch.rows);
  } while (rows.length < expected);
  return rows;
}
