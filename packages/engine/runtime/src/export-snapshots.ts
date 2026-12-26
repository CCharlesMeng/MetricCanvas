import {
  createSourceProgram,
  visibleSourceIds,
  SourceRangeError,
  EXPORT_PREPARATION_TIMEOUT_MS,
  type SourceProgram,
} from '@metriccanvas/data-execution/runtime';
import type {
  Page,
  DataSnapshot,
  EffectiveQuery,
  TableQueryView,
} from '@metriccanvas/page/internal';
import { observeAuxiliary } from './inspection/session';
import type { DataGateway, QueryDiagnosticContext } from './ports';
import type { FilterValues } from './filter-state';
export {
  DEFAULT_EXPORT_BATCH_SIZE,
  EXPORT_MAX_ROWS,
  EXPORT_PREPARATION_TIMEOUT_MS,
} from '@metriccanvas/data-execution/runtime';
export class ExportViewError extends Error {
  constructor(
    public readonly code:
      | 'EXPORT_NOT_READY'
      | 'EXPORT_BUSY'
      | 'EXPORT_ROW_LIMIT'
      | 'EXPORT_TIMEOUT'
      | 'EXPORT_INCOMPLETE_DATA'
      | 'EXPORT_RENDER_FAILED'
      | 'EXPORT_CHART_FAILED'
      | 'EXPORT_CANCELLED',
    message: string,
  ) {
    super(message);
    this.name = 'ExportViewError';
  }
}
interface ExportSnapshotRequest {
  queries: ReadonlyMap<string, EffectiveQuery>;
  filters: FilterValues;
  signal: AbortSignal;
  diagnosticBase?: QueryDiagnosticContext;
  currentYear?: number;
  completeSources?: readonly string[];
  views?: ReadonlyMap<string, TableQueryView>;
  sharedProgram?: SourceProgram;
  options?: {
    ordinaryQueryBatchSize?: number;
    completeReadMaxRows?: number;
    allowPartial?: boolean;
    displayInputs?: import('@metriccanvas/page/internal').DisplayInputsSnapshot;
    filterRevision?: number;
    now?: Date;
    pinnedViews?: ReadonlyMap<string, TableQueryView>;
    pause?: () => Promise<void> | undefined;
  };
}

/** A thin complete-read adapter. Existing callers may supply captured ordinary queries. */
export async function prepareExportSnapshots(
  page: Page,
  gateway: DataGateway,
  {
    queries,
    filters,
    signal,
    diagnosticBase,
    currentYear = new Date().getFullYear(),
    completeSources = [],
    views,
    sharedProgram,
    options = {},
  }: ExportSnapshotRequest,
): Promise<Map<string, DataSnapshot>> {
  const program =
    sharedProgram ?? createSourceProgram(page, { gateway, diagnostics: diagnosticBase });
  const result = new Map<string, DataSnapshot>();
  try {
    for await (const update of program.read({
      roots: [
        ...visibleSourceIds(
          page,
          {
            declarations: page.filters ?? [],
            filters,
            displaySnapshot: options.displayInputs,
            filterRevision: options.filterRevision,
          },
          views,
        ),
      ],
      presentation: { sections: page.sections, detailViews: page.detailViews },
      conditions: filters,
      queries,
      views,
      pinnedViews: options.pinnedViews,
      purpose: 'complete',
      onQuery: observeAuxiliary('export', sharedProgram),
      ordinaryQueryBatchSize: options.ordinaryQueryBatchSize,
      completeReadMaxRows: options.completeReadMaxRows,
      completeReadTimeoutMs: EXPORT_PREPARATION_TIMEOUT_MS,
      freshness: exportFreshness(sharedProgram, views),
      signal,
      currentYear,
      completeSources,
      allowPartial: options.allowPartial,
      displayInputs: options.displayInputs,
      filterRevision: options.filterRevision,
      now: options.now,
    })) {
      result.set(update.sourceId, update.snapshot);
      const pending = options.pause?.();
      if (pending) {
        await pending;
      }
    }
    if (!options.allowPartial) {
      for (const value of result.values()) {
        if (value.status === 'error' || value.status === 'loading') {
          throw new ExportViewError('EXPORT_INCOMPLETE_DATA', '导出查询或数据计算未完成');
        }
      }
    }
    return result;
  } catch (cause) {
    throw normalizeExportSnapshotError(cause, signal);
  } finally {
    if (!sharedProgram) {
      program.dispose();
    }
  }
}

function normalizeExportSnapshotError(cause: unknown, signal: AbortSignal): unknown {
  if (cause instanceof SourceRangeError) {
    return new ExportViewError(cause.code, cause.message);
  }
  if (cause instanceof Error && cause.name === 'TimeoutError') {
    return new ExportViewError(
      'EXPORT_TIMEOUT',
      `导出准备超过 ${EXPORT_PREPARATION_TIMEOUT_MS / 60_000} 分钟`,
    );
  }
  if (!signal.aborted && !(cause instanceof ExportViewError)) {
    return new ExportViewError('EXPORT_INCOMPLETE_DATA', '导出查询或数据计算未完成');
  }
  return cause;
}

function exportFreshness(
  program?: SourceProgram,
  views?: ReadonlyMap<string, import('@metriccanvas/page/internal').TableQueryView>,
): 'reuse' | 'refresh' {
  const materialized = [...(views?.values() ?? [])].some(
    (view): string | false | undefined =>
      view.search?.data && view.search.data !== 'main' && view.search.query.trim(),
  );
  return program != null && materialized ? 'reuse' : 'refresh';
}
