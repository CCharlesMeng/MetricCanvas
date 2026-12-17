import {
  activeSourceIds,
  presentationQuerySources,
} from '@metriccanvas/data-execution/runtime';
import {
  type ConditionContext,
  conditionSourceIds,
  nativeSourceFilterIds,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import type { FilterValue } from '../filter-state';
import type { OrchestratorSessionContext } from './types';

export function queryCondition(value: FilterValue | undefined): string | undefined {
  return JSON.stringify(
    value?.type === 'timeRange'
      ? {
          type: value.type,
          mode: value.mode,
          selection: value.selection,
          from: value.from,
          to: value.to,
        }
      : value,
  );
}

export function buildTableContext(ctx: OrchestratorSessionContext): ConditionContext {
  return {
    declarations: ctx.page.filters ?? [],
    filters: ctx.values,
    displaySnapshot: ctx.timeContext.displayInputs?.(),
    filterRevision: ctx.timeContext.filterRevision?.(),
  };
}

export function captureTableViews(ctx: OrchestratorSessionContext): Map<string, TableQueryView> {
  return new Map(
    [...ctx.tables].map(([id, session]): [string, TableQueryView] => [id, session.snapshot()]),
  );
}

export function captureLocalTableViews(
  ctx: OrchestratorSessionContext,
): Map<string, TableQueryView> | undefined {
  return ctx.localTableViews.size > 0
    ? new Map(
        [...ctx.localTableViews].map(([id, view]): [string, TableQueryView] => [
          id,
          structuredClone(view),
        ]),
      )
    : undefined;
}

export function demandedSourceIds(ctx: OrchestratorSessionContext): Set<string> {
  return activeSourceIds(
    ctx.page,
    ctx.getSelections(),
    buildTableContext(ctx),
    captureTableViews(ctx),
  );
}

export function isSourceGated(ctx: OrchestratorSessionContext, id: string): boolean {
  if (ctx.initialization.pending.has(id)) {
    return true;
  }
  return [...conditionSourceIds(ctx.page, id)].some((key): boolean =>
    nativeSourceFilterIds(ctx.page, key, ctx.hasMembershipCandidates).some((filterId): boolean =>
      ctx.blocked.has(filterId),
    ),
  );
}

export function projectedQuerySources(
  ctx: OrchestratorSessionContext,
): ReturnType<typeof presentationQuerySources> {
  return presentationQuerySources(ctx.page, buildTableContext(ctx), {
    selections: ctx.getSelections(),
    views: captureTableViews(ctx),
  });
}

export function computeProjectionKeys(
  ctx: OrchestratorSessionContext,
): Map<string, string | undefined> {
  return new Map(
    [...projectedQuerySources(ctx)].map(([id, source]): [string, string] => [
      id,
      JSON.stringify({ fields: Object.keys(source.fields), compute: source.compute }),
    ]),
  );
}
