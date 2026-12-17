import { linkAbortSignals } from '../abort-signals';
import { debugWarn } from '../debug-warnings';
import { dqeTimeoutMs, MIN_DQE_TIMEOUT_MS } from '../dqe-timeout';
import { createJoinProgress } from './progress';
import type { ScreenProgressSink } from '../screen-progress';
import {
  type FieldValue,
  isPagedJoinQuery,
  hasQueryFieldMapping,
  restoreCellFallbacks,
  dqeDefaultSort,
  pagedJoinHasComparison,
  type EffectiveQuery,
  type DataSnapshot,
  type DataWarning,
  type TableQueryView,
  type Row,
} from '@metriccanvas/page/internal';
import type { QueryRunner } from '../query-runner';
import { joinMember, pageSelection, type PagedJoinPlan } from './plan';
import { memberQuery, restrictKeys } from './member-query';
import { memberRows, projectRows, ordinalRows, rowFailure } from './rows';
import { projectRecordRows } from './record-rows';
import { validateRecordRows } from './record-batches';
import { joinWarningSnapshot } from './warnings';

function readyRows(snapshot: DataSnapshot): Row[] {
  if (snapshot.status === 'error') {
    throw Object.assign(new Error(snapshot.error.message), { code: snapshot.error.code });
  }
  if (snapshot.status === 'loading') {
    throw rowFailure('查询分页尚未完成');
  }
  if (snapshot.status === 'ready') {
    restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
  }
  return snapshot.status === 'ready' ? snapshot.rows : [];
}

interface PageExecution {
  runner: QueryRunner;
  scope: string;
  signal?: AbortSignal;
}

async function runPageQuery(
  plan: PagedJoinPlan,
  id: string,
  query: EffectiveQuery,
  { runner, scope, signal: input }: PageExecution,
): Promise<DataSnapshot> {
  const timeout = pageQueryTimeout(plan);
  const { signal, dispose } = linkAbortSignals([input, timeout]);
  try {
    const result = await runner.run(
      query,
      { pageId: plan.page.id, dataSourceIds: [plan.source.source.members[id].source] },
      scope,
      signal,
    );
    signal.throwIfAborted();
    return result;
  } catch (cause) {
    input?.throwIfAborted();
    if (timeout?.aborted === true) {
      throw Object.assign(
        new Error(
          plan.source.source.records ? '记录分页单批查询超时' : '当前页比较查询超时，请重试',
        ),
        { code: 'DQE_TIMEOUT' },
      );
    }
    throw cause;
  } finally {
    dispose();
  }
}

function pageQueryTimeout(plan: PagedJoinPlan): AbortSignal | undefined {
  const milliseconds =
    plan.source.source.records?.timeoutMs ??
    (pagedJoinHasComparison(plan.page, plan.source) ? MIN_DQE_TIMEOUT_MS : undefined);
  return milliseconds ? AbortSignal.timeout(dqeTimeoutMs(milliseconds)) : undefined;
}

function selectionQuery(plan: PagedJoinPlan, selection: string, pageIndex: number): EffectiveQuery {
  const query = memberQuery(plan, selection, pageIndex);
  if (!plan.view.sort.length && !dqeDefaultSort(query.body.dsl_list[0]).length) {
    const member = plan.source.source.members[selection];
    query.sort = [{ queryField: member.key.queryField, direction: 'asc' }];
  }
  return query;
}

function isCompletePageWindow(
  rowCount: number,
  pageSize: number,
  pageIndex: number,
  total?: number,
): total is number {
  if (total === undefined || !Number.isSafeInteger(total) || total < 0) {
    return false;
  }
  const expectedCount = Math.min(pageSize, Math.max(0, total - (pageIndex * pageSize)));
  return rowCount === expectedCount;
}

export async function selectPage(
  plan: PagedJoinPlan,
  runner: QueryRunner,
  scope: string,
  signal?: AbortSignal,
): Promise<{ rows: Row[]; total: number; pageIndex: number }> {
  const selection = pageSelection(plan);
  const run = (index: number): Promise<DataSnapshot> =>
    runPageQuery(plan, selection, selectionQuery(plan, selection, index), {
      runner,
      scope,
      signal,
    });
  let pageIndex = plan.view.pageIndex;
  let snapshot = await run(pageIndex);
  readyRows(snapshot);
  if (snapshot.status === 'ready' || snapshot.status === 'empty') {
    const snapshotTotal = snapshot.totalCount;
    if (snapshotTotal !== undefined && pageIndex > 0 && pageIndex * plan.view.pageSize >= snapshotTotal) {
      pageIndex = Math.max(0, Math.ceil(snapshotTotal / plan.view.pageSize) - 1);
      snapshot = await run(pageIndex);
    }
  }
  const rows = readyRows(snapshot);
  const total = 'totalCount' in snapshot ? snapshot.totalCount : undefined;
  if (!isCompletePageWindow(rows.length, plan.view.pageSize, pageIndex, total)) {
    throw rowFailure('当前页没有完整窗口或准确总数');
  }
  validateRecordRows(rows, joinMember(plan.members, selection).fields);
  return { rows, total, pageIndex };
}

interface MemberSelection {
  id: string;
  keys: Array<string | number>;
}

async function fillMember(
  plan: PagedJoinPlan,
  { id, keys }: MemberSelection,
  warnings: DataWarning[],
  { runner, scope, signal }: PageExecution,
  accept: (rows: Map<string | number, Row>, keys: ReadonlyArray<string | number>) => void,
): Promise<Map<string | number, Row>> {
  const pagination = plan.source.source.pagination;
  if (!('batchSize' in pagination)) {
    throw rowFailure('查询分页缺少补列批次');
  }
  const index = new Map<string | number, Row>();
  for (let offset = 0; offset < keys.length; offset += pagination.batchSize) {
    const query = memberQuery(plan, id);
    const member = plan.source.source.members[id];
    const allowed = restrictKeys(
      query,
      member.key.queryField,
      keys.slice(offset, offset + pagination.batchSize),
    );
    if (!allowed.length) {
      continue;
    }
    query.pagination = { offset: 0, limit: pagination.batchSize };
    const snapshot = await runPageQuery(plan, id, query, { runner, scope, signal });
    const rows = memberRows(plan, id, snapshot, { keys: allowed, warnings });
    for (const [key, row] of rows) {
      if (index.has(key)) {
        throw rowFailure('补列成员返回重复关联键');
      }
      index.set(key, row);
    }
    accept(index, allowed);
  }
  return index;
}

export function selectedKeys(plan: PagedJoinPlan, rows: Row[]): Array<string | number> {
  const selection = pageSelection(plan);
  const member = plan.source.source.members[selection];
  const field = joinMember(plan.members, selection).fields[member.key.field];
  if (!hasQueryFieldMapping(field)) {
    throw rowFailure('关联字段缺少查询映射');
  }
  const keys = rows.map((row): FieldValue => row[member.key.field]);
  if (
    keys.some(
      (key): boolean =>
        !(
          (typeof key === 'number' && Number.isFinite(key)) ||
          (typeof key === 'string' && key.trim())
        ),
    )
  ) {
    throw rowFailure('当前页存在无效关联键');
  }
  return [...new Set(keys)] as Array<string | number>;
}

/** Never reads the next business page or the complete record population. */
export async function executeQueryPagedJoin(
  plan: PagedJoinPlan,
  runner: QueryRunner,
  scope: string,
  signal?: AbortSignal,
  progress?: ScreenProgressSink,
): Promise<{ snapshot: DataSnapshot; viewCorrection?: TableQueryView }> {
  signal?.throwIfAborted();
  if (!isPagedJoinQuery(plan.source.source) || !plan.selection) {
    throw rowFailure('查询分页计划无效');
  }
  const selected = await selectPage(plan, runner, scope, signal);
  const keys = selectedKeys(plan, selected.rows);
  const { selection } = plan;
  const warnings: DataWarning[] = [];
  const rowKeys = selected.rows.map(
    (row): string | number => row[plan.source.source.members[selection].key.field] as string | number,
  );
  const state = createJoinProgress(
    plan,
    { ...selected, keys: rowKeys },
    progress &&
      ((update): void => {
        signal?.throwIfAborted();
        enforcePageBudget(plan, update.snapshot.rows);
        progress(update);
      }),
  );
  state.accept(
    plan.selection,
    new Map(selected.rows.map((row, index): [string | number, Row] => [rowKeys[index], row])),
    keys,
  );
  await Promise.all(
    [...plan.members.keys()]
      .filter((id): boolean => id !== plan.selection)
      .map(async (id): Promise<void> => {
        try {
          await fillMember(
            plan,
            { id, keys },
            warnings,
            { runner, scope, signal },
            (batchRows, done): void => state.accept(id, batchRows, done),
          );
        } catch (cause) {
          signal?.throwIfAborted();
          state.fail(id, cause);
        }
      }),
  );
  state.finish();
  const members = state.members;
  signal?.throwIfAborted();
  const rows = plan.source.source.records
    ? projectRecordRows(plan, selected.rows, members)
    : projectRows(plan, keys, members);
  enforcePageBudget(plan, rows);
  if (warnings.length > 0) {
    debugWarn('[MetricCanvas][TABLE_RESULT_RECOVERED] 已忽略空关联编号的补充记录', {
      pageId: plan.page.id,
      sourceId: plan.sourceId,
      warnings,
    });
  }
  return {
    snapshot: joinWarningSnapshot(
      ordinalRows(plan, rows, selected.pageIndex * plan.view.pageSize),
      warnings,
      selected.total,
    ),
    ...(selected.pageIndex === plan.view.pageIndex
      ? {}
      : { viewCorrection: { ...plan.view, pageIndex: selected.pageIndex } }),
  };
}

function enforcePageBudget(plan: PagedJoinPlan, rows: Row[]): void {
  const budget = plan.source.source.records;
  if (budget != null && new TextEncoder().encode(JSON.stringify(rows)).byteLength > budget.maxBytes) {
    throw Object.assign(new Error('当前页关联超过字节预算'), { code: 'DQE_QUERY_REJECTED' });
  }
}
