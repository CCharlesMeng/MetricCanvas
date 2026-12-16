import { createJoinProgress } from './progress';
import type { ScreenProgressSink } from '../screen-progress';
import { recordJoinReader } from './records-reader';
import { isObjectDqeItem, type EffectiveQuery } from '@metriccanvas/page/internal';
import { fetchComplete } from '../source-program/range-policy';
import type { DataSnapshot, TableQueryView } from '@metriccanvas/page/internal';
import type { QueryRunner } from '../query-runner';
import { evaluateTableView } from '../table/table-view';
import { rawSnapshot } from '../snapshots';
import { memberQuery, restrictKeys } from './member-query';
import { memberRows, projectRows, ordinalRows, rowFailure } from './rows';
import { pageSelection, type PagedJoinPlan } from './plan';
import { executeQueryPagedJoin } from './query-page';
import { executeAutoPage } from './auto-page';

export async function executePagedJoin(
  plan: PagedJoinPlan,
  runner: QueryRunner,
  scope: string,
  {
    signal,
    complete = false,
    progress,
    maxRows,
  }: {
    signal?: AbortSignal;
    complete?: boolean;
    progress?: ScreenProgressSink;
    maxRows?: number;
  } = {},
): Promise<{ snapshot: DataSnapshot; viewCorrection?: TableQueryView }> {
  signal?.throwIfAborted();
  if (plan.strategy === 'queryPage') {
    return executeQueryPagedJoin(plan, runner, scope, signal, progress);
  }
  if (plan.strategy === 'autoPage' && !complete) {
    return executeAutoPage(plan, runner, scope, signal, progress);
  }
  if (plan.source.source.records) {
    return recordJoinReader(runner).read(plan, scope, signal, complete);
  }
  const run = (id: string, query = memberQuery(plan, id)): Promise<DataSnapshot> =>
    runMemberQuery(plan, id, query, { runner, scope, signal, maxRows });
  if (!plan.selection) {
    return executeCompleteJoin(plan, run, signal, complete);
  }
  return executeSelectedJoin(plan, run, signal, progress);
}

async function executeSelectedJoin(
  plan: PagedJoinPlan,
  run: (id: string, query?: EffectiveQuery) => Promise<DataSnapshot>,
  signal?: AbortSignal,
  progress?: ScreenProgressSink,
): Promise<{ snapshot: DataSnapshot; viewCorrection?: TableQueryView }> {
  const owner = pageSelection(plan);
  let pageIndex = plan.view.pageIndex;
  let selection = await run(owner, memberQuery(plan, owner, pageIndex));
  if (selection.status === 'ready' || selection.status === 'empty') {
    const total = selection.totalCount;
    if (total !== undefined && pageIndex > 0 && pageIndex * plan.view.pageSize >= total) {
      pageIndex = Math.max(0, Math.ceil(total / plan.view.pageSize) - 1);
      selection = await run(owner, memberQuery(plan, owner, pageIndex));
    }
  }
  const selected = memberRows(plan, owner, selection, {
    window: {
      offset: pageIndex * plan.view.pageSize,
      limit: plan.view.pageSize,
    },
  });
  const keys = [...selected.keys()];
  const state = createJoinProgress(
    plan,
    {
      rows: [...selected.values()],
      keys,
      total: 'totalCount' in selection ? selection.totalCount : undefined,
      pageIndex,
    },
    progress &&
      ((value): void => {
        signal?.throwIfAborted();
        progress(value);
      }),
  );
  state.accept(owner, selected, keys);
  const members = state.members;
  if (keys.length > 0) {
    await Promise.all(
      [...plan.members.keys()]
        .filter((id): boolean => id !== plan.selection)
        .map(async (id): Promise<void> => {
          const query = memberQuery(plan, id);
          const member = plan.source.source.members[id];
          const allowed = restrictKeys(query, member.key.queryField, keys);
          try {
            state.accept(
              id,
              memberRows(plan, id, allowed.length > 0 ? await run(id, query) : rawSnapshot([], 0), {
                keys: allowed,
              }),
              allowed,
            );
          } catch (cause) {
            signal?.throwIfAborted();
            state.fail(id, cause);
          }
        }),
    );
  }
  signal?.throwIfAborted();
  state.finish();
  const rows = keys.length > 0 ? projectRows(plan, keys, members) : [];
  if (selection.status !== 'ready' && selection.status !== 'empty') {
    throw rowFailure('选页未完成');
  }
  return {
    snapshot: rawSnapshot(
      ordinalRows(plan, rows, pageIndex * plan.view.pageSize),
      selection.totalCount,
    ),
    ...(pageIndex === plan.view.pageIndex ? {} : { viewCorrection: { ...plan.view, pageIndex } }),
  };
}

interface MemberExecution {
  runner: QueryRunner;
  scope: string;
  signal?: AbortSignal;
  maxRows?: number;
}

async function runMemberQuery(
  plan: PagedJoinPlan,
  id: string,
  query: EffectiveQuery,
  { runner, scope, signal, maxRows }: MemberExecution,
): Promise<DataSnapshot> {
  const diagnostics = {
    pageId: plan.page.id,
    dataSourceIds: [plan.source.source.members[id].source],
  };
  if (isObjectDqeItem(query.body.dsl_list[0]) && !query.pagination) {
    return fetchComplete(query, { runner, scope, signal }, diagnostics, {
      trustedComplete: true,
      maxRows,
    });
  }
  return runner.run(query, diagnostics, scope, signal);
}

async function executeCompleteJoin(
  plan: PagedJoinPlan,
  run: (id: string, query?: EffectiveQuery) => Promise<DataSnapshot>,
  signal: AbortSignal | undefined,
  complete: boolean,
): Promise<{ snapshot: DataSnapshot; viewCorrection?: TableQueryView }> {
  const domainId = plan.source.source.domainMember;
  const domain = memberRows(plan, domainId, await run(domainId));
  const keys = [...domain.keys()];
  const members = new Map([[domainId, domain]]);
  if (keys.length > 0) {
    await Promise.all(
      [...plan.members.keys()]
        .filter((id): boolean => id !== domainId)
        .map(async (id): Promise<void> => {
          const query = memberQuery(plan, id);
          const member = plan.source.source.members[id];
          const allowed = restrictKeys(query, member.key.queryField, keys);
          members.set(
            id,
            memberRows(plan, id, allowed.length > 0 ? await run(id, query) : rawSnapshot([], 0), {
              keys: allowed,
            }),
          );
        }),
    );
  }
  signal?.throwIfAborted();
  const rows = projectRows(plan, keys, members);
  const sort = [...plan.view.sort];
  if (!sort.some((rule): boolean => rule.field === plan.source.source.rowKey)) {
    sort.push({ field: plan.source.source.rowKey, direction: 'asc' });
  }
  const result = evaluateTableView(rows, { ...plan.view, sort }, complete);
  return {
    snapshot: rawSnapshot(
      ordinalRows(plan, result.rows, complete ? 0 : result.pageIndex * plan.view.pageSize),
      result.totalCount,
    ),
    ...(result.pageIndex === plan.view.pageIndex
      ? {}
      : { viewCorrection: { ...plan.view, pageIndex: result.pageIndex } }),
  };
}
