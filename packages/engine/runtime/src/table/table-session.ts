import type { TableColumnPresentation } from '@metriccanvas/data-execution/runtime';
import {
  type TableHeaderFilters,
  type TableQueryView,
  tablePredicates,
  tableSessionQueryViewZ,
} from '@metriccanvas/page/internal';
import { columnViewBehaviorChanged, reconcileColumnView } from './reconcile-view';

export interface TableSession {
  snapshot: () => TableQueryView;
  invalidate: () => number;
  readonly generation: number;
  readonly signal: AbortSignal;
  setPage: (pageIndex: number) => boolean;
  setPageSize: (pageSize: number) => boolean;
  setSort: (sort: TableQueryView['sort']) => boolean;
  setHeaders: (filters: TableHeaderFilters, field?: string) => boolean;
  setSearch: (search: NonNullable<TableQueryView['search']>) => boolean;
  reconcileColumns: (columns: TableColumnPresentation, notify?: boolean) => boolean;
  initializeDefaults: (next: TableQueryView, defaults?: TableQueryView) => boolean;
  resetDefault: (next?: TableQueryView) => boolean;
  resetPresentation: () => boolean;
  resetPage: () => boolean;
  correct: (next: TableQueryView, expectedGeneration: number) => boolean;
  dispose: () => void;
}

/** Sole writer of committed table state. Draft strings never enter this module. */
export function createTableSession(
  initial: TableQueryView,
  changed: (view: TableQueryView, previous: TableQueryView) => void = (): void => {},
  prepare: (view: TableQueryView, field?: string, previous?: TableQueryView) => TableQueryView = (
    view,
  ): TableQueryView => view,
  declaredDefault: TableQueryView = initial,
): TableSession {
  let view = structuredClone(initial);
  let generation = 0;
  let userSorted = JSON.stringify(initial.sort) !== JSON.stringify(declaredDefault.sort);
  let baseline = structuredClone(declaredDefault);
  let defaultSort = structuredClone(declaredDefault.sort);
  let controller = new AbortController();
  function commit(next: TableQueryView, notify = true, advance = true): boolean {
    if (
      !tableSessionQueryViewZ.safeParse(next).success ||
      JSON.stringify(next) === JSON.stringify(view)
    ) {
      return false;
    }
    const previous = view;
    view = structuredClone(next);
    if (advance) {
      invalidate();
    }
    if (notify) {
      changed(snapshot(), previous);
    }
    return true;
  }
  function snapshot(): TableQueryView {
    return structuredClone(view);
  }
  function invalidate(): number {
    generation++;
    controller.abort();
    controller = new AbortController();
    return generation;
  }
  return {
    snapshot,
    invalidate,
    get generation(): number {
      return generation;
    },
    get signal(): AbortSignal {
      return controller.signal;
    },
    setPage(pageIndex: number): boolean {
      return commit({ ...view, pageIndex });
    },
    setPageSize(pageSize: number): boolean {
      return commit({ ...view, pageSize, pageIndex: 0 });
    },
    setSort(sort: TableQueryView['sort']): boolean {
      const next = prepare({ ...view, sort, pageIndex: 0 }, changedRuleField(view.sort, sort));
      userSorted = JSON.stringify(sort) !== JSON.stringify(defaultSort);
      return commit(next);
    },
    setHeaders(filters: TableHeaderFilters, field?: string): boolean {
      if (
        Object.values(filters).some(
          (value): boolean =>
            value.mode === 'numberRange' &&
            value.from !== undefined &&
            value.to !== undefined &&
            value.from > value.to,
        )
      ) {
        return false;
      }
      return commit(
        prepare(
          { ...view, predicates: tablePredicates(filters), pageIndex: 0 },
          field ?? changedRuleField(view.predicates, tablePredicates(filters)),
        ),
      );
    },
    setSearch(search: NonNullable<TableQueryView['search']>): boolean {
      return commit(
        prepare(
          {
            ...view,
            search: { ...search, fields: [...search.fields], query: search.query.trim() },
            pageIndex: 0,
          },
          undefined,
          view,
        ),
      );
    },
    reconcileColumns(columns: TableColumnPresentation, notify = true): boolean {
      const reconciled = reconcileColumnView(view, columns, defaultSort, userSorted);
      const next = prepare(reconciled, reconciled.predicates[0]?.field);
      const affects = columnViewBehaviorChanged(view, next);
      const committed = commit(next, notify && affects, affects);
      return committed && affects;
    },
    initializeDefaults(next: TableQueryView, defaults: TableQueryView = next): boolean {
      baseline = structuredClone(defaults);
      defaultSort = structuredClone(defaults.sort);
      userSorted = JSON.stringify(next.sort) !== JSON.stringify(defaults.sort);
      return commit(next, false);
    },
    resetDefault(next: TableQueryView = baseline): boolean {
      userSorted = false;
      baseline = structuredClone(next);
      return commit(next, false);
    },
    resetPresentation(): boolean {
      userSorted = false;
      return commit(
        {
          ...view,
          pageIndex: 0,
          sort: [],
          predicates: [],
          search: undefined,
        },
        false,
      );
    },
    resetPage(): boolean {
      return commit({ ...view, pageIndex: 0 }, false);
    },
    correct(next: TableQueryView, expectedGeneration: number): boolean {
      return expectedGeneration === generation && commit(next, false, false);
    },
    dispose(): void {
      controller.abort();
      generation++;
    },
  };
}
function changedRuleField(
  before: ReadonlyArray<{ field: string }>,
  after: ReadonlyArray<{ field: string }>,
): string | undefined {
  const previous = Object.fromEntries(
    before.map((rule): [string, { field: string }] => [rule.field, rule]),
  );
  const next = Object.fromEntries(
    after.map((rule): [string, { field: string }] => [rule.field, rule]),
  );
  const changed = [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter(
    (field): boolean => JSON.stringify(previous[field]) !== JSON.stringify(next[field]),
  );
  return changed.length === 1 ? changed[0] : undefined;
}
