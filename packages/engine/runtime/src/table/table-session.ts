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

class TableSessionController implements TableSession {
  private view: TableQueryView;
  private currentGeneration = 0;
  private userSorted: boolean;
  private baseline: TableQueryView;
  private defaultSort: TableQueryView['sort'];
  private controller = new AbortController();

  constructor(
    initial: TableQueryView,
    private readonly changed: (view: TableQueryView, previous: TableQueryView) => void,
    private readonly prepare: (
      view: TableQueryView,
      field?: string,
      previous?: TableQueryView,
    ) => TableQueryView,
    declaredDefault: TableQueryView,
  ) {
    this.view = structuredClone(initial);
    this.userSorted = JSON.stringify(initial.sort) !== JSON.stringify(declaredDefault.sort);
    this.baseline = structuredClone(declaredDefault);
    this.defaultSort = structuredClone(declaredDefault.sort);
  }

  private commit(next: TableQueryView, notify = true, advance = true): boolean {
    if (
      !tableSessionQueryViewZ.safeParse(next).success ||
      JSON.stringify(next) === JSON.stringify(this.view)
    ) {
      return false;
    }
    const previous = this.view;
    this.view = structuredClone(next);
    if (advance) {
      this.invalidate();
    }
    if (notify) {
      this.changed(this.snapshot(), previous);
    }
    return true;
  }

  snapshot(): TableQueryView {
    return structuredClone(this.view);
  }

  invalidate(): number {
    this.currentGeneration++;
    this.controller.abort();
    this.controller = new AbortController();
    return this.currentGeneration;
  }

  get generation(): number {
    return this.currentGeneration;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  setPage(pageIndex: number): boolean {
    return this.commit({ ...this.view, pageIndex });
  }

  setPageSize(pageSize: number): boolean {
    return this.commit({ ...this.view, pageSize, pageIndex: 0 });
  }

  setSort(sort: TableQueryView['sort']): boolean {
    const next = this.prepare(
      { ...this.view, sort, pageIndex: 0 },
      changedRuleField(this.view.sort, sort),
    );
    this.userSorted = JSON.stringify(sort) !== JSON.stringify(this.defaultSort);
    return this.commit(next);
  }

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
    return this.commit(
      this.prepare(
        { ...this.view, predicates: tablePredicates(filters), pageIndex: 0 },
        field ?? changedRuleField(this.view.predicates, tablePredicates(filters)),
      ),
    );
  }

  setSearch(search: NonNullable<TableQueryView['search']>): boolean {
    return this.commit(
      this.prepare(
        {
          ...this.view,
          search: { ...search, fields: [...search.fields], query: search.query.trim() },
          pageIndex: 0,
        },
        undefined,
        this.view,
      ),
    );
  }

  reconcileColumns(columns: TableColumnPresentation, notify = true): boolean {
    const reconciled = reconcileColumnView(this.view, columns, this.defaultSort, this.userSorted);
    const next = this.prepare(reconciled, reconciled.predicates[0]?.field);
    const affects = columnViewBehaviorChanged(this.view, next);
    const committed = this.commit(next, notify && affects, affects);
    return committed && affects;
  }

  initializeDefaults(next: TableQueryView, defaults: TableQueryView = next): boolean {
    this.baseline = structuredClone(defaults);
    this.defaultSort = structuredClone(defaults.sort);
    this.userSorted = JSON.stringify(next.sort) !== JSON.stringify(defaults.sort);
    return this.commit(next, false);
  }

  resetDefault(next: TableQueryView = this.baseline): boolean {
    this.userSorted = false;
    this.baseline = structuredClone(next);
    return this.commit(next, false);
  }

  resetPresentation(): boolean {
    this.userSorted = false;
    return this.commit(
      {
        ...this.view,
        pageIndex: 0,
        sort: [],
        predicates: [],
        search: undefined,
      },
      false,
    );
  }

  resetPage(): boolean {
    return this.commit({ ...this.view, pageIndex: 0 }, false);
  }

  correct(next: TableQueryView, expectedGeneration: number): boolean {
    return expectedGeneration === this.currentGeneration && this.commit(next, false, false);
  }

  dispose(): void {
    this.controller.abort();
    this.currentGeneration++;
  }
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
  const session = new TableSessionController(initial, changed, prepare, declaredDefault);
  return {
    snapshot: (): TableQueryView => session.snapshot(),
    invalidate: (): number => session.invalidate(),
    get generation(): number {
      return session.generation;
    },
    get signal(): AbortSignal {
      return session.signal;
    },
    setPage: (pageIndex): boolean => session.setPage(pageIndex),
    setPageSize: (pageSize): boolean => session.setPageSize(pageSize),
    setSort: (sort): boolean => session.setSort(sort),
    setHeaders: (filters, field): boolean => session.setHeaders(filters, field),
    setSearch: (search): boolean => session.setSearch(search),
    reconcileColumns: (columns, notify): boolean => session.reconcileColumns(columns, notify),
    initializeDefaults: (next, defaults): boolean => session.initializeDefaults(next, defaults),
    resetDefault: (next): boolean => session.resetDefault(next),
    resetPresentation: (): boolean => session.resetPresentation(),
    resetPage: (): boolean => session.resetPage(),
    correct: (next, expectedGeneration): boolean => session.correct(next, expectedGeneration),
    dispose: (): void => session.dispose(),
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
