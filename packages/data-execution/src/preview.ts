import {
  conditionSourceIds,
  type DataSnapshot,
  type DisplayInputsSnapshot,
  type Page,
  type QueryErrorCode,
  sourceFilterIds,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import { resolveFinalizationDates } from './finalization/finalization';
import type { QueryDiagnosticContext, RuntimeDataGateway } from './ports';
import { type FilterValues, initialFilterValues } from './query/filter-values';
import { preservedQueryError } from './query/query-error';
import { compileSources, executionSourceIds } from './source-program/compiler';
import { createSourceProgram } from './source-program/session';
import { initialTableViews } from './table/table-defaults';

export interface PageDataSourcePreviewRequest {
  page: Page;
  targetSourceId: string;
  gateway: RuntimeDataGateway;
  signal?: AbortSignal;
  maxRows?: number;
  diagnostics?: QueryDiagnosticContext;
  onQuery?: (fact: import('./query/inspection').QueryObservation) => void;
  displayInputs?: () => DisplayInputsSnapshot | undefined;
  filterRevision?: () => number;
  now?: Date;
  getLocale?: () => string | undefined;
}

export type PageDataSourcePreviewResult =
  | { status: 'ready'; rows: Record<string, unknown>[]; totalCount?: number }
  | { status: 'empty'; rows: []; totalCount?: number }
  | { status: 'error'; error: { code: QueryErrorCode | 'UNKNOWN'; message: string } };

function cancelledPreview(): PageDataSourcePreviewResult {
  return {
    status: 'error',
    error: { code: 'DQE_CANCELLED', message: '试跑已取消' },
  };
}

function previewErrorResult(
  cause: unknown,
  signal?: AbortSignal,
): PageDataSourcePreviewResult {
  if (signal?.aborted) {
    return cancelledPreview();
  }
  const error = preservedQueryError(cause);
  return { status: 'error', error: { code: error.code, message: error.message } };
}

function targetFilters(page: Page, targetSourceId: string): NonNullable<Page['filters']> {
  const relevantIds = new Set(
    [...conditionSourceIds(page, targetSourceId)].flatMap((id): string[] =>
      sourceFilterIds(page.dataSources[id]),
    ),
  );
  return (page.filters ?? []).filter((filter): boolean => relevantIds.has(filter.id));
}

function targetPreviewViews(
  page: Page,
  targetSourceId: string,
  conditions: FilterValues,
  filterRevision: number,
  displayInputs?: DisplayInputsSnapshot,
): Map<string, TableQueryView> {
  const compiled = compileSources(page);
  const initialized = initialTableViews(
    page,
    {
      declarations: page.filters ?? [],
      filters: conditions,
      displaySnapshot: displayInputs,
      filterRevision,
    },
    new Map(),
    compiled.limits,
  );
  const scope = executionSourceIds(page, [targetSourceId]);
  return new Map(
    [...initialized.views].filter(([id]): boolean => scope.has(id)),
  );
}

function finalizePreviewSnapshot(
  targetSourceId: string,
  snapshot?: DataSnapshot,
  maxRows?: number,
): PageDataSourcePreviewResult {
  if (!snapshot || snapshot.status === 'loading') {
    return {
      status: 'error',
      error: {
        code: 'UNKNOWN',
        message: `数据源 ${targetSourceId} 未能产出预览结果`,
      },
    };
  }
  if (snapshot.status === 'error') {
    return {
      status: 'error',
      error: { code: snapshot.error.code, message: snapshot.error.message },
    };
  }
  if (snapshot.status === 'empty') {
    return { status: 'empty', rows: [], totalCount: snapshot.totalCount };
  }
  const rows = (
    maxRows === undefined ? [...snapshot.rows] : snapshot.rows.slice(0, maxRows)
  ) as Record<string, unknown>[];
  return { status: 'ready', rows, totalCount: snapshot.totalCount };
}

function raceWithAbort<T>(
  work: Promise<T>,
  onAbort: () => T,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) {
    return work;
  }
  if (signal.aborted) {
    return Promise.resolve(onAbort());
  }
  return new Promise<T>((resolve, reject): void => {
    const handleAbort = (): void => resolve(onAbort());
    signal.addEventListener('abort', handleAbort, { once: true });
    work.then(
      (value): void => {
        signal.removeEventListener('abort', handleAbort);
        resolve(value);
      },
      (cause: unknown): void => {
        signal.removeEventListener('abort', handleAbort);
        reject(cause);
      },
    );
  });
}

/**
 * 显式目标源单源预览执行：仅编译并执行 `targetSourceId` 及其必需依赖（`resultSourceIds`
 * 与组合源 `members`），支持组合子源、非首页签源、未绑组件草稿源与查询模式详情源，
 * 绝不触发页面内无关数据源请求。
 */
export async function previewPageDataSource(
  request: PageDataSourcePreviewRequest,
): Promise<PageDataSourcePreviewResult> {
  const { page, targetSourceId, gateway, signal, maxRows } = request;
  if (signal?.aborted) {
    return cancelledPreview();
  }
  if (!Object.hasOwn(page.dataSources, targetSourceId)) {
    return {
      status: 'error',
      error: {
        code: 'DQE_QUERY_REJECTED',
        message: `页面数据源不存在：${targetSourceId}`,
      },
    };
  }
  const now = request.now ?? new Date();
  const displayInputs = structuredClone(request.displayInputs?.());
  const filterRevision = request.filterRevision?.() ?? 0;
  const scopedFilters = targetFilters(page, targetSourceId);
  const dates =
    scopedFilters.length > 0
      ? await raceWithAbort(
          resolveFinalizationDates(
            { id: page.id, schemaVersion: page.schemaVersion, filters: scopedFilters },
            gateway,
            now,
            signal,
          ),
          (): ReadonlyMap<string, string> => new Map(),
          signal,
        )
      : new Map<string, string>();
  if (signal?.aborted) {
    return cancelledPreview();
  }
  const conditions = initialFilterValues(
    page.filters ?? [],
    now,
    displayInputs,
    filterRevision,
    dates,
  );
  const views = targetPreviewViews(page, targetSourceId, conditions, filterRevision, displayInputs);
  const program = createSourceProgram(page, {
    gateway,
    diagnostics: request.diagnostics,
    now,
    displayInputs: (): DisplayInputsSnapshot | undefined => displayInputs,
    filterRevision: (): number => filterRevision,
    getLocale: request.getLocale,
  });
  const readTask = (async (): Promise<PageDataSourcePreviewResult> => {
    let latest: DataSnapshot | undefined;
    for await (const update of program.read({
      roots: [targetSourceId],
      onQuery: request.onQuery,
      conditions,
      views,
      presentation: { sections: [], detailViews: [] },
      freshness: 'reuse',
      useInitial: false,
      signal,
      now,
      displayInputs,
      filterRevision,
    })) {
      if (update.sourceId === targetSourceId) {
        latest = update.snapshot;
      }
    }
    return signal?.aborted
      ? cancelledPreview()
      : finalizePreviewSnapshot(targetSourceId, latest, maxRows);
  })().catch((cause: unknown): PageDataSourcePreviewResult => previewErrorResult(cause, signal));
  try {
    return await raceWithAbort(readTask, cancelledPreview, signal);
  } finally {
    program.dispose();
  }
}
