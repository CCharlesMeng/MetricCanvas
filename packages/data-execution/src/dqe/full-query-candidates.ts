import { dqeRecord, type EffectiveQuery, type Row } from '@metriccanvas/page/internal';
import { candidateKey, sortColumnCandidates } from '../candidates/column-candidates';
import type {
  ColumnCandidate,
  ColumnCandidateProgress,
  ColumnCandidatesPage,
  ColumnCandidatesQuery,
  DataGateway,
  DataGatewayResult,
  QueryDiagnosticContext,
} from '../ports';

export interface FullQueryCandidatesConfig {
  mode: 'fullQuery';
  /** Source rows per HTTP read, independent of table and candidate display pages. */
  batchSize?: number;
  /** Maximum original-result rows to scan; larger ranges require an explicit override. */
  maxRows?: number;
}

const rowError = (message: string): Error & { code: string } =>
  Object.assign(new Error(message), { code: 'DQE_ROW_CONTRACT_ERROR' });

function assertActive(signal?: AbortSignal): void {
  if (signal?.aborted === true) {
    throw Object.assign(new Error('列候选读取已取消'), { code: 'DQE_CANCELLED' });
  }
}

/** A limit without offset selects a business TopN; table windows carry an offset. */
function businessLimit(query: EffectiveQuery): number | undefined {
  const order = dqeRecord(query.body.dsl_list[0].order);
  if (order.offset !== undefined || order.limit === undefined) {
    return undefined;
  }
  if (!Number.isSafeInteger(order.limit) || Number(order.limit) < 1) {
    throw rowError('候选查询的业务窗口不合法');
  }
  return Number(order.limit);
}

function checkedTotal(
  result: DataGatewayResult,
  expected: number | undefined,
  offset: number,
  limit: number,
): number {
  const total = result.totalCount;
  if (total === undefined || !Number.isSafeInteger(total) || total < 0) {
    throw rowError('完整列候选查询需要准确的原始结果总数');
  }
  if (expected !== undefined && total !== expected) {
    throw rowError('列候选分批读取期间总数变化，请重试');
  }
  if (result.rows.length !== Math.min(limit, Math.max(0, total - offset))) {
    throw rowError('列候选原始结果被截断，不能使用部分候选');
  }
  return total;
}

function collectValues(
  values: Map<string, ColumnCandidate>,
  rows: readonly Row[],
  field: string,
  search: string,
): void {
  for (const row of rows) {
    const value = row[field];
    if (typeof value !== 'string' && typeof value !== 'number') {
      continue;
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      continue;
    }
    const label = String(value);
    if (label.toLowerCase().includes(search)) {
      values.set(candidateKey(value), { value, label });
    }
  }
}

function positiveSize(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw Object.assign(new Error(`列候选${name}必须为正安全整数`), { code: 'DQE_CONFIG_ERROR' });
  }
  return value;
}

function assertWithinBudget(total: number, top: number | undefined, maxRows: number): void {
  if (Math.min(total, top ?? total) > maxRows) {
    throw Object.assign(
      new Error(
        `候选数据超过${maxRows}条查询上限，无法提供完整选项；请缩小筛选范围，或联系管理员显式提高上限。`,
      ),
      { code: 'DQE_CANDIDATE_LIMIT_EXCEEDED' },
    );
  }
}

/** Preserve the original projection and grain; publish the final count only after reading its full range. */
export async function fullQueryColumnCandidates(
  request: ColumnCandidatesQuery,
  fetchData: DataGateway['fetchData'],
  config: FullQueryCandidatesConfig,
  {
    context,
    signal,
    onProgress,
  }: {
    context?: QueryDiagnosticContext;
    signal?: AbortSignal;
    onProgress?: ColumnCandidateProgress;
  } = {},
): Promise<ColumnCandidatesPage> {
  const batchSize = positiveSize(config.batchSize ?? 200, '批量大小');
  const maxRows = positiveSize(config.maxRows ?? 1000, '查询上限');
  const query = structuredClone(request.query);
  const top = businessLimit(query);
  const values = new Map<string, ColumnCandidate>();
  const search = request.search.toLowerCase();
  let offset = 0;
  let total: number | undefined;
  do {
    assertActive(signal);
    const limit = Math.min(batchSize, maxRows - offset, (top ?? maxRows) - offset);
    const result = await fetchData({ ...query, pagination: { offset, limit } }, context, signal);
    assertActive(signal);
    total = checkedTotal(result, total, offset, limit);
    assertWithinBudget(total, top, maxRows);
    const previousSize = values.size;
    collectValues(values, result.rows, request.field, search);
    if (onProgress != null && request.offset === 0 && values.size > previousSize) {
      onProgress([...values.values()]);
    }
    offset += result.rows.length;
    // A fast transport must still give input/paint tasks a turn between source batches.
    if (offset < Math.min(total, top ?? total)) {
      await new Promise<void>((resolve): ReturnType<typeof setTimeout> => setTimeout(resolve, 0));
    }
  } while (offset < Math.min(total, top ?? total));
  const candidates = sortColumnCandidates([...values.values()]);
  return {
    kind: 'values',
    candidates: candidates.slice(request.offset, request.offset + request.limit),
    totalCount: candidates.length,
  };
}
