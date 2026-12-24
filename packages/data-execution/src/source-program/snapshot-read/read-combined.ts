import {
  canonicalizeJson,
  type DataSnapshot,
  type PagedJoinDataSource,
  type PagedUnionDataSource,
  pagedJoinHasComparison,
  snapshotCellFallbacks,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import type { executePagedJoin } from '../../paged-join/execute';
import { compilePagedJoin } from '../../paged-join/plan';
import { compileUnion, UNION_SCREEN_BATCH_SIZE } from '../../paged-union/plan';
import { readRecoverableJoin } from '../../table-recovery/join';
import { withTableRecovery } from '../../table-recovery/read';
import { recoverUnion } from '../../table-recovery/union';
import { DEFAULT_EXPORT_BATCH_SIZE } from '../range-policy';
import { handleReadStrategyFailure, runWithOptionalScreenTimeout } from './read-policy';
import type { ReadContext, SourceRead } from '../types';

function defaultJoinedView(
  ctx: ReadContext,
  id: string,
  source: PagedJoinDataSource | PagedUnionDataSource,
  applied: TableQueryView,
): boolean {
  return (
    ctx.request.purpose !== 'complete' &&
    ctx.state.defaultConditions(id, ctx.request.conditions, false) &&
    applied.pageIndex === 0 &&
    applied.pageSize === source.source.pagination.pageSize &&
    !applied.predicates.length &&
    !applied.search?.query.trim() &&
    canonicalizeJson(applied.sort) === canonicalizeJson(source.source.ordering.default)
  );
}

function captureCombinedInitial(
  ctx: ReadContext,
  id: string,
  source: PagedJoinDataSource | PagedUnionDataSource,
  capture: {
    applied: TableQueryView;
    snapshot: DataSnapshot;
    initialView: TableQueryView;
  },
): void {
  const { applied, snapshot, initialView } = capture;
  if (!defaultJoinedView(ctx, id, source, applied)) {
    return;
  }
  if (snapshot.status !== 'ready' && snapshot.status !== 'empty') {
    return;
  }
  if ((snapshot.warnings?.length ?? 0) > 0 || snapshot.totalCount === undefined) {
    return;
  }
  ctx.initials.set(id, {
    capturedAt: new Date().toISOString(),
    rows: snapshot.status === 'ready' ? snapshot.rows : [],
    ...(snapshot.status === 'ready' ? snapshotCellFallbacks(snapshot.rows) : {}),
    totalCount: snapshot.totalCount,
    view: initialView,
  });
}

function captureJoinedResult(
  ctx: ReadContext,
  id: string,
  source: PagedJoinDataSource,
  outcome: {
    view: TableQueryView;
    plan: ReturnType<typeof compilePagedJoin>;
    result: Awaited<ReturnType<typeof executePagedJoin>>;
  },
): void {
  const { view, plan, result } = outcome;
  const applied = result.viewCorrection ?? plan.view;
  if (canonicalizeJson(applied) !== canonicalizeJson(view)) {
    ctx.corrections.set(id, applied);
  }
  if ((source.compute?.length ?? 0) > 0 || pagedJoinHasComparison(ctx.state.page, source)) {
    return;
  }
  captureCombinedInitial(ctx, id, source, {
    applied,
    snapshot: result.snapshot,
    initialView: result.viewCorrection ?? { ...view, sort: plan.view.sort },
  });
}

async function executeUnion(
  ctx: ReadContext,
  id: string,
  source: PagedUnionDataSource,
  view: TableQueryView,
): Promise<void> {
  const complete = ctx.request.purpose === 'complete';
  const batchSize = complete
    ? (ctx.request.ordinaryQueryBatchSize ?? DEFAULT_EXPORT_BATCH_SIZE)
    : UNION_SCREEN_BATCH_SIZE;
  const plan = compileUnion(ctx.state.page, id, ctx.request.conditions, view, {
    now: ctx.request.now,
    batchSize,
  });
  const result = await runWithOptionalScreenTimeout(
    ctx,
    !complete,
    (signal): Promise<{ snapshot: DataSnapshot; viewCorrection?: TableQueryView }> =>
      withTableRecovery(
        (): Promise<{ snapshot: DataSnapshot; viewCorrection?: TableQueryView }> =>
          ctx.currentUnion.read(plan, ctx.scope, signal, complete, ctx.request.completeReadMaxRows, ctx.execution),
        (): Promise<{ snapshot: DataSnapshot; viewCorrection?: TableQueryView }> =>
          recoverUnion(plan, ctx.execution, ctx.scope, {
            signal,
            complete,
            maxRows: ctx.request.completeReadMaxRows,
          }),
        signal,
      ),
  );
  ctx.request.signal.throwIfAborted();
  const applied = result.viewCorrection ?? plan.view;
  ctx.raw.set(id, result.snapshot);
  if (canonicalizeJson(applied) !== canonicalizeJson(view)) {
    ctx.corrections.set(id, applied);
  }
  captureCombinedInitial(ctx, id, source, {
    applied,
    snapshot: result.snapshot,
    initialView: applied,
  });
}

async function executeJoin(
  ctx: ReadContext,
  id: string,
  source: PagedJoinDataSource,
  view: TableQueryView,
): Promise<void> {
  const plan = compilePagedJoin(ctx.state.page, id, ctx.request.conditions, view, {
    now: ctx.request.now,
    context: {
      displayInputs: ctx.frozenInputs,
      filterRevision: ctx.frozenRevision,
    },
  });
  const onProgressCallback = ctx.request.onProgress;
  const onProgress =
    ctx.request.purpose !== 'complete' && onProgressCallback != null
      ? (update: Parameters<NonNullable<SourceRead['onProgress']>>[1]): void =>
          onProgressCallback(plan.sourceId, update)
      : undefined;
  const result = await readRecoverableJoin(plan, ctx.execution, ctx.scope, {
    signal: ctx.request.signal,
    complete: ctx.request.purpose === 'complete',
    allowPartial: ctx.request.allowPartial,
    progress: onProgress,
    maxResultRows: ctx.request.completeReadMaxRows,
  });
  ctx.request.signal.throwIfAborted();
  ctx.raw.set(id, result.snapshot);
  captureJoinedResult(ctx, id, source, { view, plan, result });
}

export async function executeCombined(
  ctx: ReadContext,
  id: string,
  source: PagedJoinDataSource | PagedUnionDataSource,
  view: TableQueryView,
): Promise<void> {
  try {
    if (source.source.type === 'pagedUnion') {
      await executeUnion(ctx, id, source as PagedUnionDataSource, view);
      return;
    }
    await executeJoin(ctx, id, source as PagedJoinDataSource, view);
  } catch (cause) {
    handleReadStrategyFailure(ctx, id, cause);
  }
}
