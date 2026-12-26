import type { DataGatewayResult } from '@metriccanvas/data-execution';
import {
  type DisplaySnapshot,
  expansionRowKey,
  resolvePageCompatibility,
  rowExpansionPage,
  resolveDataSourceFields,
  validateContractRows,
  stableRowQuery,
  type Page,
  type TableComponent,
  type Row,
  type DataSnapshot,
} from '@metriccanvas/page/internal';
import type { DataGateway } from '../ports';
import type { FilterValues } from '../filter-state';
import { createFilterState } from '../filter-state';
import type { PageParamValues } from '../page-params';
import {
  rowExpansionFilters,
  type HierarchySelection,
  type HierarchyContext,
} from './hierarchy-selection';
import { createFoldedTableCache } from './folded-cache';
import {
  canonicalizeJson,
  sourceFilterIds,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import { orchestrate, type PageSnapshotStream, type PageDataSnapshots } from '../orchestrator';
export interface RowTableInstance {
  key: string;
  row: Row;
  page: Page;
  table: TableComponent;
  stream?: PageSnapshotStream;
  snapshots: PageDataSnapshots;
  filters: FilterValues;
  displaySnapshot?: import('@metriccanvas/page/internal').DisplaySnapshot;
  filterRevision?: number;
  dispose: () => void;
}
const unavailable = (): DataSnapshot => ({
  status: 'error',
  error: { code: 'DQE_ROW_CONTRACT_ERROR', message: '子表格字段或行键不可用' },
});
function parentExpansionKey(table: TableComponent, row: Row): string | undefined {
  const { rowKindField, rowKey } = table.props;
  const kind = rowKindField && row[rowKindField];
  if (!rowKey || kind === 'subtotal' || kind === 'total') {
    return undefined;
  }
  return expansionRowKey(row[rowKey]);
}

export function singleExpandableParent(
  table: TableComponent,
  rows: readonly Row[],
): Row | undefined {
  let onlyParent: Row | undefined;
  for (const row of rows) {
    if (parentExpansionKey(table, row) === undefined) {
      continue;
    }
    if (onlyParent) {
      return undefined;
    }
    onlyParent = row;
  }
  return onlyParent;
}

function checkedRows(snapshot: DataSnapshot, table: TableComponent): DataSnapshot {
  const { rowKey } = table.props;
  if (snapshot.status !== 'ready' || rowKey === undefined) {
    return snapshot;
  }
  const keys = snapshot.rows.map((row): string | undefined => expansionRowKey(row[rowKey]));
  return keys.some((key): key is undefined => key === undefined) ||
    new Set(keys).size !== keys.length
    ? unavailable()
    : snapshot;
}
/** Limit expanded-row requests across this parent table; queued cancellation is immediate. */
function limitedGateway(gateway: DataGateway): DataGateway {
  let active = 0;
  const queue: Array<() => void> = [];
  return {
    ...gateway,
    fetchData(query, context, signal): Promise<DataGatewayResult> {
      return new Promise((resolve, reject): void => {
        let started = false;
        const abort = (): void => {
          if (started) {
            return;
          }
          const index = queue.indexOf(start);
          if (index >= 0) {
            queue.splice(index, 1);
          }
          reject(Object.assign(new Error('查询已取消'), { code: 'DQE_CANCELLED' }));
        };
        const start = (): void => {
          signal?.removeEventListener('abort', abort);
          if (signal?.aborted === true) {
            abort();
            return;
          }
          started = true;
          active++;
          void Promise.resolve()
            .then((): Promise<DataGatewayResult> => gateway.fetchData(query, context, signal))
            .then(resolve, reject)
            .finally((): void => {
              active--;
              while (active < 4 && queue.length > 0) {
                queue.shift()?.();
              }
            });
        };
        if (signal?.aborted === true) {
          abort();
          return;
        }
        signal?.addEventListener('abort', abort, { once: true });
        if (active < 4) {
          start();
        } else {
          queue.push(start);
        }
      });
    },
  };
}

function firstPageViews(stream?: PageSnapshotStream): Map<string, TableQueryView> | undefined {
  const views = stream?.captureViews();
  return (
    views &&
    new Map(
      [...views].map(([id, view]): [string, TableQueryView] => [id, { ...view, pageIndex: 0 }]),
    )
  );
}

function movedChildViews(
  instances: ReadonlyMap<string, RowTableInstance>,
  selection?: HierarchySelection,
  next?: HierarchySelection,
): Map<string, TableQueryView> | undefined {
  if (next?.status !== 'selected' || !next.childValue) {
    return undefined;
  }
  if (!selection?.parentValue || selection.parentValue === next.parentValue) {
    return undefined;
  }
  return firstPageViews(instances.values().next().value?.stream);
}

interface RowExpansionController {
  keyOf: (row: Row) => string | undefined;
  sync: (
    rows: readonly Row[],
    context: HierarchyContext,
    next?: HierarchySelection,
    defaultParent?: Row,
  ) => void;
  updatePresentation: (
    snapshot: RowTableInstance['displaySnapshot'],
    revision: RowTableInstance['filterRevision'],
  ) => void;
  get: (row: Row) => RowTableInstance | undefined;
  toggle: (row: Row) => void;
  retain: (rows: readonly Row[]) => void;
  invalidateCache: () => void;
  clear: () => void;
  retry: (row: Row) => void;
  dispose: () => void;
}

interface RowExpansionContext {
  filters: FilterValues;
  params: PageParamValues;
  changed: () => void;
  displaySnapshot?: DisplaySnapshot;
  filterRevision?: number;
}

class RowExpansionSessionController implements RowExpansionController {
  private readonly changed: () => void;
  private readonly instances = new Map<string, RowTableInstance>();
  private readonly folded = createFoldedTableCache();
  private readonly limited: ReturnType<typeof limitedGateway>;
  private filters: FilterValues;
  private params: PageParamValues;
  private displaySnapshot?: DisplaySnapshot;
  private filterRevision?: number;
  private selection?: HierarchySelection;
  private presentationKey: string;

  constructor(
    private readonly page: Page,
    private readonly parent: TableComponent,
    gateway: DataGateway,
    initial: RowExpansionContext,
  ) {
    this.changed = initial.changed;
    this.filters = initial.filters;
    this.params = initial.params;
    this.displaySnapshot = initial.displaySnapshot;
    this.filterRevision = initial.filterRevision;
    this.presentationKey = JSON.stringify([this.displaySnapshot, this.filterRevision]);
    this.limited = limitedGateway(gateway);
  }

  private foldContext(): string {
    return canonicalizeJson({
      filters: [...this.filters],
      params: [...this.params],
      selection: this.selection,
      displaySnapshot: this.displaySnapshot,
      filterRevision: this.filterRevision,
    });
  }

  keyOf = (row: Row): string | undefined => parentExpansionKey(this.parent, row);

  private close(key: string, cache = false): void {
    const instance = this.instances.get(key);
    if (!instance) {
      return;
    }
    this.instances.delete(key);
    if (!cache || !this.folded.keep(instance, this.foldContext())) {
      instance.dispose();
    }
  }

  private open(row: Row, key: string, views?: ReadonlyMap<string, TableQueryView>): void {
    const cached = this.folded.take(key, row, this.foldContext());
    if (cached) {
      this.instances.set(key, cached);
      this.changed();
      return;
    }
    const expansion = this.parent.props.rowExpansion;
    if (!expansion) {
      return;
    }
    let scope: ReturnType<typeof rowExpansionPage>;
    try {
      scope = rowExpansionPage(this.page, this.parent);
    } catch {
      return;
    }
    const instance: RowTableInstance = {
      ...scope,
      key,
      row,
      filters: this.filters,
      displaySnapshot: this.displaySnapshot,
      filterRevision: this.filterRevision,
      snapshots: new Map(),
      dispose(): void {},
    };
    this.instances.set(key, instance);
    const sourceId = scope.table.data.main;
    try {
      if (expansion.data.type === 'recordList') {
        const rows = row[expansion.data.field];
        const fields = resolveDataSourceFields(scope.page.dataSources[sourceId]);
        const snapshot: DataSnapshot =
          Array.isArray(rows) && validateContractRows(rows, fields).ok
            ? checkedRows({ status: 'ready', rows }, scope.table)
            : unavailable();
        instance.snapshots = new Map([[sourceId, snapshot]]);
      } else {
        this.startQuery(instance, views);
      }
    } catch {
      instance.snapshots = new Map([[sourceId, unavailable()]]);
    }
    this.changed();
  }

  private startQuery(
    instance: RowTableInstance,
    views?: ReadonlyMap<string, TableQueryView>,
  ): void {
    const expansion = this.parent.props.rowExpansion;
    if (expansion?.data.type !== 'query') {
      return;
    }
    instance.filters = rowExpansionFilters(
      this.page,
      this.parent,
      instance.row,
      { filters: this.filters, params: this.params },
      this.selection,
    );
    const limited = this.limited;
    const scopedGateway: DataGateway = {
      ...(this.parent.props.rowExpansion?.selection ? limited : {}),
      fetchData(query, context, signal): Promise<DataGatewayResult> {
        return limited.fetchData(stableRowQuery(query, expansion.table.rowKey), context, signal);
      },
    };
    const stream = orchestrate(
      instance.page,
      scopedGateway,
      createFilterState(instance.filters, instance.page.filters ?? [], new Map(), {
        unrestrictedFilterClear: resolvePageCompatibility(instance.page).unrestrictedFilterClear,
      }),
      undefined,
      undefined,
      {
        displayInputs: (): DisplaySnapshot | undefined => this.displaySnapshot,
        filterRevision: (): number => this.filterRevision ?? 0,
      },
      {},
      views,
    );
    instance.stream = stream;
    instance.dispose = stream.subscribe((snapshots): void => {
      if (this.instances.get(instance.key) !== instance) {
        return;
      }
      instance.snapshots = new Map(
        [...snapshots].map(([id, snapshot]): [string, DataSnapshot] => [
          id,
          checkedRows(snapshot, instance.table),
        ]),
      );
      this.changed();
    });
  }

  private refresh(instance: RowTableInstance, row: Row): void {
    const values = rowExpansionFilters(
      this.page,
      this.parent,
      row,
      { filters: this.filters, params: this.params },
      this.selection,
    );
    const ids = new Set(sourceFilterIds(instance.page.dataSources[instance.table.data.main]));
    const signature = (input: FilterValues): string =>
      JSON.stringify([...input].filter(([id]): boolean => ids.has(id)));
    instance.row = row;
    if (signature(values) === signature(instance.filters)) {
      return;
    }
    const views = firstPageViews(instance.stream) ?? new Map<string, TableQueryView>();
    instance.dispose();
    instance.snapshots = new Map();
    this.startQuery(instance, views);
  }

  sync(
    rows: readonly Row[],
    context: HierarchyContext,
    next?: HierarchySelection,
    defaultParent?: Row,
  ): void {
    const views = movedChildViews(this.instances, this.selection, next);
    this.filters = context.filters;
    this.params = context.params;
    this.selection = next;
    this.updatePresentation(context.displaySnapshot, context.filterRevision);
    this.retain(rows);
    if (!defaultParent || !rows.includes(defaultParent)) {
      return;
    }
    const key = this.keyOf(defaultParent);
    if (key !== undefined && !this.instances.has(key)) {
      this.open(defaultParent, key, views);
    }
  }

  updatePresentation(snapshot?: DisplaySnapshot, revision?: number): void {
    const key = JSON.stringify([snapshot, revision]);
    if (key === this.presentationKey) {
      return;
    }
    this.presentationKey = key;
    this.folded.clear();
    this.displaySnapshot = snapshot;
    this.filterRevision = revision;
    for (const instance of this.instances.values()) {
      instance.displaySnapshot = snapshot;
      instance.filterRevision = revision;
      instance.stream?.syncPresentation?.();
    }
    this.changed();
  }

  get(row: Row): RowTableInstance | undefined {
    const key = this.keyOf(row);
    return key === undefined ? undefined : this.instances.get(key);
  }

  toggle(row: Row): void {
    const key = this.keyOf(row);
    if (key === undefined) {
      return;
    }
    if (this.instances.has(key)) {
      this.close(key, true);
      this.changed();
      return;
    }
    if (this.parent.props.rowExpansion?.mode === 'single') {
      for (const id of this.instances.keys()) {
        this.close(id, true);
      }
    }
    this.open(row, key);
  }

  retain(rows: readonly Row[]): void {
    this.folded.retain(rows, this.keyOf, this.foldContext());
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = this.keyOf(row);
      if (key !== undefined) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    let removed = false;
    const hasSelection = Boolean(this.parent.props.rowExpansion?.selection);
    for (const [key, instance] of this.instances) {
      const row = rows.find((candidate): boolean => this.keyOf(candidate) === key);
      if (counts.get(key) !== 1 || !row) {
        this.close(key);
        removed = true;
        continue;
      }
      if (!hasSelection && JSON.stringify(row) !== JSON.stringify(instance.row)) {
        this.close(key);
        removed = true;
        continue;
      }
      if (hasSelection) {
        try {
          this.refresh(instance, row);
        } catch {
          instance.dispose();
          instance.snapshots = new Map([[instance.table.data.main, unavailable()]]);
        }
      }
    }
    if (removed) {
      this.changed();
    }
  }

  invalidateCache(): void {
    this.folded.clear();
  }

  clear(): void {
    this.folded.clear();
    const had = this.instances.size > 0;
    for (const key of this.instances.keys()) {
      this.close(key);
    }
    if (had) {
      this.changed();
    }
  }

  retry(row: Row): void {
    const instance = this.get(row);
    if (instance?.stream) {
      instance.stream.refreshQuery(instance.table.data.main);
    }
  }

  dispose(): void {
    this.folded.clear();
    for (const key of this.instances.keys()) {
      this.close(key);
    }
  }
}

/** Each parent owns an isolated query session; successful folds can be resumed. */
export function createRowExpansionController(
  page: Page,
  parent: TableComponent,
  gateway: DataGateway,
  initial: RowExpansionContext,
): RowExpansionController {
  const controller = new RowExpansionSessionController(page, parent, gateway, initial);
  return {
    keyOf: controller.keyOf,
    sync: (rows, context, next, defaultParent): void =>
      controller.sync(rows, context, next, defaultParent),
    updatePresentation: (snapshot, revision): void =>
      controller.updatePresentation(snapshot, revision),
    get: (row): RowTableInstance | undefined => controller.get(row),
    toggle: (row): void => controller.toggle(row),
    retain: (rows): void => controller.retain(rows),
    invalidateCache: (): void => controller.invalidateCache(),
    clear: (): void => controller.clear(),
    retry: (row): void => controller.retry(row),
    dispose: (): void => controller.dispose(),
  };
}
