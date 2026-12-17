import { debugWarn } from '../debug-warnings';
import { recordJoinReader } from './records-reader';
import { isObjectDqeItem, queryLeaves } from '@metriccanvas/page/internal';
import type { Row, DataSnapshot, DataWarning } from '@metriccanvas/page/internal';
import type { PagedJoinPlan } from './plan';
import type { QueryRunner } from '../query-runner';
import { executePagedJoin } from './execute';
import { rawSnapshot } from '../snapshots';
import {
  assertCompleteRowLimit,
  DEFAULT_COMPLETE_READ_MAX_ROWS,
  SourceRangeError,
} from '../source-program/range-policy';
import { describeExportSource } from '../source-program/export-diagnostics';
import { mergeJoinWarnings, joinWarningSnapshot } from './warnings';

export async function exportPagedJoin(
  plan: PagedJoinPlan,
  runner: QueryRunner,
  scope: string,
  {
    signal,
    allowPartial = false,
    maxRows,
  }: { signal?: AbortSignal; allowPartial?: boolean; maxRows?: number } = {},
): Promise<Awaited<ReturnType<typeof executePagedJoin>>> {
  if (plan.source.source.records != null && plan.strategy !== 'queryPage') {
    return recordJoinReader(runner).read(
      plan,
      scope,
      signal,
      true,
      maxRows ?? DEFAULT_COMPLETE_READ_MAX_ROWS,
    );
  }
  if (!plan.selection) {
    return executePagedJoin(plan, runner, scope, { signal, complete: true, maxRows });
  }
  const rows: Row[] = [];
  const warnings: DataWarning[] = [];
  const keys = new Set<unknown>();
  const canReturnPartial = plan.strategy !== 'queryPage' && partialAllowed(plan, allowPartial);
  let expected: number | undefined;
  function partial(): { snapshot: DataSnapshot & { warnings: DataWarning[] } } {
    debugWarn(
      '[MetricCanvas][EXPORT_PARTIAL_DATA] 后续组合分页取数失败；导出已取得的数据，完整性未确认',
      {
        code: 'EXPORT_PARTIAL_DATA',
        pageId: plan.page.id,
        ...describeExportSource(plan.page, plan.sourceId),
        accumulatedRowCount: rows.length,
        expectedTotalCount: expected,
        completeness: 'unverified',
      },
    );
    return {
      snapshot: {
        ...rawSnapshot(rows, rows.length),
        warnings: [
          {
            code: 'TABLE_RESULT_RECOVERED' as const,
            sourceId: plan.sourceId,
            message: '后续分页不可用，导出仅包含已取得的数据',
            count: 1,
          },
        ],
      },
    };
  }
  let completed: Awaited<ReturnType<typeof executePagedJoin>> | undefined;
  let pageIndex = 0;
  while (completed === undefined) {
    signal?.throwIfAborted();
    let result: Awaited<ReturnType<typeof executePagedJoin>>;
    try {
      result = await executePagedJoin(
        { ...plan, view: { ...plan.view, pageIndex } },
        runner,
        scope,
        { signal, complete: false, maxRows },
      );
    } catch (cause) {
      signal?.throwIfAborted();
      if (canReturnPartial && rows.length > 0) {
        return partial();
      }
      throw cause;
    }
    const snapshot = result.snapshot;
    signal?.throwIfAborted();
    if (snapshot.status !== 'ready' && snapshot.status !== 'empty') {
      if (canReturnPartial && rows.length > 0) {
        return partial();
      }
      throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '组合导出执行失败');
    }
    mergeJoinWarnings(warnings, snapshot.warnings);
    expected = appendExportChunk(
      plan,
      snapshot,
      !!result.viewCorrection,
      {
        keys,
        rows,
        maxRows,
      },
      expected,
    );
    if (rows.length === expected) {
      completed = { snapshot: joinWarningSnapshot(rows, warnings, expected) };
    }
    pageIndex++;
  }
  return completed;
}

function hasObjectMember(plan: PagedJoinPlan): boolean {
  return [...plan.members.values()].some((member): boolean =>
    queryLeaves(member.source.query).some((query): boolean => isObjectDqeItem(query.body.dsl_list[0])),
  );
}

function partialAllowed(plan: PagedJoinPlan, requested: boolean): boolean {
  return requested && !hasObjectMember(plan);
}

interface ExportBuffer {
  keys: Set<unknown>;
  rows: Row[];
  maxRows?: number;
}

function appendExportChunk(
  plan: PagedJoinPlan,
  snapshot: Extract<DataSnapshot, { status: 'ready' | 'empty' }>,
  corrected: boolean,
  { keys, rows, maxRows }: ExportBuffer,
  expected?: number,
): number {
  const total = snapshot.totalCount;
  if (total === undefined || corrected) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '组合导出总数或窗口发生变化');
  }
  if (expected !== undefined && expected !== total) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '组合导出总数或窗口发生变化');
  }
  assertCompleteRowLimit(total, maxRows);
  const chunk = snapshot.status === 'ready' ? snapshot.rows : [];
  for (const row of chunk) {
    const key = row[plan.source.source.rowKey];
    if (keys.has(key)) {
      throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '组合导出出现重复业务键');
    }
    keys.add(key);
    rows.push(row);
  }
  if (rows.length !== total && (!chunk.length || rows.length > total)) {
    throw new SourceRangeError('EXPORT_INCOMPLETE_DATA', '组合导出提前结束或超出总数');
  }
  return total;
}
