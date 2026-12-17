import type { ScreenProgress, SortOrders } from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import {
  type Component,
  type ComponentCapabilities,
  type DataSnapshot,
  fieldName,
  hierarchyLevelOf,
  type NavigateAction,
  type OpenDetailAction,
  type PolicyNode,
  projectSnapshotRows,
  type Row,
  resolveDataSourceFields,
  selectTimeQuery,
  snapshotCellFallbacks,
  type TableColumn,
  type TableComponent,
  tableColumnNavigation,
  tablePinnedSlots,
  ownEntry,
} from '@metriccanvas/page/internal';
import type {
  DisplaySnapshot,
  FilterValue,
  FilterValues,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../../runtime/src';
import { resolvePresentationRow, singleExpandableParent } from '../../../runtime/src/internal';
import {
  buildTableColumnLayout,
  gateTableProgressAction,
  type TableActionGate,
  type TablePaginationState,
  type TableProgressContext,
  type TableSelectedCell,
} from '../../../widgets/src/internal';
import type { TableRenderBinding } from '../component-dispatch/component-render';
import { applySearchFilters } from '../filters/inline-search';
import type { createTableController } from '../table/controller';
import { tablePagination } from '../table/pagination';
import { usableTableProgress } from '../table/screen-progress';
import { remoteTableSearch } from '../table/search';
import type { DetailModalController } from './detail-modal-controller';
import type { SurfaceExportController } from './page-export';
import type {
  ComponentSnapshots,
  PresentationResult,
  SurfaceExportSnapshot,
  SurfaceLifecycleSnapshot,
} from './types';
import type { UrlParamSyncController } from './url-param-sync';

export interface TableBindingsDeps {
  rowScopeInstanceId: string;
  getLifecycleState: () => SurfaceLifecycleSnapshot;
  getExportState: () => SurfaceExportSnapshot;
  getDisplaySnapshot: () => DisplaySnapshot | undefined;
  getPresentation: () => PresentationResult | null;
  getStream: () => PageSnapshotStream | null;
  getActiveGateway: () => RuntimeDataGateway;
  getTableController: () => ReturnType<typeof createTableController> | undefined;
  getSortOrders?: () => SortOrders | undefined;
  writeManyFilters: (updates: Array<readonly [string, FilterValue | null]>) => void;
  componentSnapshots: (component: Component) => ComponentSnapshots;
  componentCapability: (component: Component) => ComponentCapabilities | undefined;
  actionAllowed: (component: Component, action: PolicyNode, row?: Row) => boolean;
  componentHref: (component: Component, row: Row) => string | undefined;
  componentOpenDetail: (component: Component) => OpenDetailAction | undefined;
  urlSync: UrlParamSyncController;
  detailModal: DetailModalController;
  exportController: SurfaceExportController;
}

export function queryPageSize(
  loaded: Page,
  component: TableComponent,
  filterValues: FilterValues,
): number | undefined {
  const source = loaded.dataSources[component.data.main];
  if (source?.source.type === 'pagedJoin' || source?.source.type === 'pagedUnion') {
    return source.source.pagination.pageSize;
  }
  if (source?.source.type !== 'query') {
    return undefined;
  }
  const order = selectTimeQuery(source.source.query, filterValues).body.dsl_list[0].order;
  if (typeof order !== 'object' || order === null || Array.isArray(order)) {
    return undefined;
  }
  return typeof order.limit === 'number' && Number.isInteger(order.limit) && order.limit > 0
    ? order.limit
    : undefined;
}

export class SurfaceTableBindings {
  visibleTableRows = (component: TableComponent): Row[] => {
    const snapshot =
      this.screenProgress(component)?.snapshot ??
      this.deps.componentSnapshots(component).get('main');
    return snapshot?.status === 'ready' ? this.tableSnapshot(component, snapshot).rows : [];
  };

  constructor(private readonly deps: TableBindingsDeps) {}

  private screenProgress(component: TableComponent): ScreenProgress | undefined {
    return usableTableProgress(
      component,
      this.deps.getStream()?.getScreenProgress?.(component.data.main),
      this.deps.getTableController()?.render(component),
    );
  }

  private tableProgressContext(component: TableComponent): TableProgressContext {
    const snapshots = this.deps.componentSnapshots(component);
    const mainSnapshot = snapshots.get('main');
    const progress = this.screenProgress(component);
    if (progress) {
      return {
        incomplete: true,
        loading: mainSnapshot?.status === 'loading',
        pendingFields: progress.pendingFields,
      };
    }
    const pinned = new Set(tablePinnedSlots(component.props));
    let slotLoading = false;
    let slotError = false;
    for (const [slot, snapshot] of snapshots) {
      if (slot === 'main' || pinned.has(slot)) {
        continue;
      }
      if (snapshot.status === 'loading') {
        slotLoading = true;
      }
      if (snapshot.status === 'error') {
        slotError = true;
      }
    }
    return {
      incomplete: slotLoading || slotError,
      loading: slotLoading,
    };
  }

  tableSnapshot(
    component: TableComponent,
    snapshot: Extract<DataSnapshot, { status: 'ready' }>,
  ): Extract<DataSnapshot, { status: 'ready' }> {
    const lifecycle = this.deps.getLifecycleState();
    void lifecycle.tableRevision;
    if (this.resolvedTablePagination(component)?.mode === 'query') {
      return snapshot;
    }
    const pagination = this.resolvedTablePagination(component, snapshot);
    const source =
      lifecycle.pageState.phase === 'ready'
        ? lifecycle.pageState.page.dataSources[component.data.main]
        : undefined;
    const presentation = this.deps.getPresentation();
    if (remoteTableSearch(source)) {
      return projectSnapshotRows(
        snapshot,
        presentation?.rows(component, snapshot.rows) ?? snapshot.rows,
      );
    }
    const tableController = this.deps.getTableController();
    const baseRows = tableController?.hierarchyRows(component, snapshot.rows) ?? snapshot.rows;
    const rows = applySearchFilters(
      presentation?.rows(component, baseRows) ?? baseRows,
      lifecycle.filterValues,
      source ? resolveDataSourceFields(source) : {},
    );
    const presented =
      tableController?.present(
        component,
        rows,
        pagination?.mode !== 'local',
        this.deps.getSortOrders?.(),
      ).rows ?? rows;
    return { status: 'ready', rows: presented, ...snapshotCellFallbacks(presented) };
  }

  filteredTableRows(
    component: TableComponent,
    snapshot: Extract<DataSnapshot, { status: 'ready' }>,
  ): Row[] {
    const lifecycle = this.deps.getLifecycleState();
    void lifecycle.tableRevision;
    const source =
      lifecycle.pageState.phase === 'ready'
        ? lifecycle.pageState.page.dataSources[component.data.main]
        : undefined;
    const tableController = this.deps.getTableController();
    const presentation = this.deps.getPresentation();
    const baseRows = tableController?.hierarchyRows(component, snapshot.rows) ?? snapshot.rows;
    const rows = applySearchFilters(
      presentation?.rows(component, baseRows) ?? baseRows,
      lifecycle.filterValues,
      source ? resolveDataSourceFields(source) : {},
    );
    return (
      tableController?.present(component, rows, true, this.deps.getSortOrders?.()).rows ?? rows
    );
  }

  resolvedTablePagination(
    component: TableComponent,
    snapshot = this.deps.componentSnapshots(component).get('main'),
  ): ReturnType<typeof tablePagination> {
    return tablePagination(
      component,
      snapshot,
      this.deps.getStream()?.getQueryPageSize(component.data.main),
    );
  }

  tableDefaultExpansion(
    loaded: Page,
    table: TableComponent,
    snapshot?: DataSnapshot,
  ): { row: Row; snapshot: Extract<DataSnapshot, { status: 'ready' }> } | undefined {
    if (snapshot?.status !== 'ready') {
      return undefined;
    }
    const pagination = this.resolvedTablePagination(table, snapshot);
    const remote = remoteTableSearch(loaded.dataSources[table.data.main]);
    if ((remote || pagination?.mode === 'query') && snapshot.totalCount !== snapshot.rows.length) {
      return undefined;
    }
    let rows: Row[];
    if (pagination?.mode === 'query') {
      rows = snapshot.rows;
    } else if (remote) {
      rows = this.deps.getPresentation()?.rows(table, snapshot.rows) ?? snapshot.rows;
    } else {
      rows = this.filteredTableRows(table, snapshot);
    }
    const row = singleExpandableParent(table, rows);
    if (row) {
      return { row, snapshot };
    }
    return undefined;
  }

  tablePaginationState(
    loaded: Page,
    component: TableComponent,
    snapshotsBySlot: ComponentSnapshots,
  ): TablePaginationState | undefined {
    const pagination = this.resolvedTablePagination(component, snapshotsBySlot.get('main'));
    if (!pagination || pagination.mode === 'none') {
      return undefined;
    }
    const progress = this.screenProgress(component);
    const snapshot = progress?.snapshot ?? snapshotsBySlot.get('main');
    if (!snapshot || snapshot.status === 'loading') {
      return undefined;
    }
    const lifecycle = this.deps.getLifecycleState();
    if (pagination.mode === 'local') {
      const localTotalCount =
        snapshot.status === 'ready' ? this.filteredTableRows(component, snapshot).length : 0;
      return {
        pageSize: lifecycle.tablePageSizes[component.id] ?? pagination.pageSize,
        totalCount: localTotalCount,
      };
    }
    const pageSize =
      lifecycle.tablePageSizes[component.id] ??
      this.deps.getStream()?.getQueryPageSize(component.data.main) ??
      queryPageSize(loaded, component, lifecycle.filterValues);
    const totalCount = snapshot.status === 'error' ? 0 : snapshot.totalCount;
    if (pageSize === undefined || totalCount === undefined) {
      return undefined;
    }
    return { pageSize, totalCount };
  }

  tableInteractionGate(component: TableComponent, row: Row, column: TableColumn): TableActionGate {
    if (
      component.props.rowExpansion?.selection &&
      !this.visibleTableRows(component).includes(row)
    ) {
      return { eligible: false, enabled: false };
    }
    if (this.deps.getTableController()?.columnEligible(component, column) === false) {
      return { eligible: false, enabled: false };
    }
    const target = tableColumnNavigation(column, row);
    if (column.navigateBySource != null && !target) {
      return { eligible: false, enabled: false };
    }
    const presentation = this.deps.getPresentation();
    const progress = this.tableProgressContext(component);
    const node = column.selection ?? target ?? column.openDetail;
    if (node) {
      const gate = presentation?.gate(node, row, presentation.component(component.id)) ?? {
        eligible: true,
        enabled: true,
      };
      return gateTableProgressAction(gate, row, target, progress, [node]);
    }
    const actions = component.props.actions ?? [];
    const gates = actions.map((action): TableActionGate => {
      const gate = presentation?.gate(action, row, presentation.component(component.id)) ?? {
        eligible: true,
        enabled: true,
      };
      const actionTarget = 'navigate' in action ? action.navigate : undefined;
      return gateTableProgressAction(gate, row, actionTarget, progress, [action, actionTarget]);
    });
    return { eligible: gates.some((g): boolean => g.eligible), enabled: gates.some((g): boolean => g.enabled) };
  }

  tableSelectedCell(component: TableComponent): TableSelectedCell | undefined {
    const lifecycle = this.deps.getLifecycleState();
    const columns = buildTableColumnLayout(component.props.columns).leaves;
    const rows = this.visibleTableRows(component);
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      const matchedColumn = columns.find(
        (column): boolean | undefined => column.selection && this.selectionMatchesRow(column.selection, row, lifecycle),
      );
      if (matchedColumn) {
        return { rowIndex, columnField: fieldName(matchedColumn.field) };
      }
    }
    return undefined;
  }

  private selectionMatchesRow(
    selection: NonNullable<TableColumn['selection']>,
    row: Row,
    lifecycle: SurfaceLifecycleSnapshot,
  ): boolean {
    return Object.entries(selection.writes).every(([filterId, write]): boolean => {
      const current = lifecycle.filterValues.get(filterId);
      const declaration = lifecycle.declarations.find((item): boolean => item.id === filterId);
      const level =
        declaration?.type === 'dimension'
          ? hierarchyLevelOf(declaration, write.level)?.id
          : undefined;
      const expected = 'field' in write ? ownEntry(row, fieldName(write.field)) : write.value;
      return (
        current?.type === 'dimension' &&
        (level === undefined || current.level === level) &&
        expected != null &&
        current.values.length === 1 &&
        current.values[0] === String(expected)
      );
    });
  }

  handleTableCellSelect(
    component: TableComponent,
    rowIndex: number,
    column: TableColumn,
    clickedRow?: Row,
  ): void {
    if (!column.selection || !this.deps.componentCapability(component)?.actions) {
      return;
    }
    const currentRows = this.visibleTableRows(component);
    const row = clickedRow
      ? resolvePresentationRow(component, currentRows, clickedRow)
      : currentRows[rowIndex];
    if (
      !row ||
      !this.deps.actionAllowed(component, column.selection, row) ||
      !this.tableInteractionGate(component, row, column).enabled
    ) {
      return;
    }
    const declarations = this.deps.getLifecycleState().declarations;
    const updates: Array<readonly [string, FilterValue | null]> = [];
    for (const [filterId, write] of Object.entries(column.selection.writes)) {
      const declaration = declarations.find((candidate): boolean => candidate.id === filterId);
      const raw = 'field' in write ? ownEntry(row, fieldName(write.field)) : write.value;
      if (declaration?.type !== 'dimension' || raw == null) {
        return;
      }
      const level = hierarchyLevelOf(declaration, write.level);
      updates.push([
        filterId,
        {
          type: 'dimension',
          dimension: level?.dimension ?? declaration.dimension,
          ...(level ? { level: level.id } : {}),
          values: [String(raw)],
        },
      ]);
    }
    this.deps.writeManyFilters(updates);
  }

  handleTableLink(
    component: TableComponent,
    row: Row,
    event: MouseEvent,
    column?: TableColumn,
  ): void {
    let targetRow = row;
    if (component.props.rowKey) {
      const current = resolvePresentationRow(component, this.visibleTableRows(component), row);
      if (!current) {
        event.preventDefault();
        return;
      }
      targetRow = current;
    }
    if (column && !this.tableInteractionGate(component, targetRow, column).enabled) {
      event.preventDefault();
      return;
    }
    const target = tableColumnNavigation(column, targetRow);
    if (target && this.deps.actionAllowed(component, target, targetRow)) {
      this.deps.urlSync.navigateTarget(target, targetRow, event);
      return;
    }
    if (column?.openDetail && this.deps.actionAllowed(component, column.openDetail, targetRow)) {
      event.preventDefault();
      this.deps.detailModal.openDetailFor(
        component,
        { on: 'click', openDetail: column.openDetail },
        targetRow,
        event.currentTarget as HTMLElement,
      );
      return;
    }
    const action =
      'actions' in component.props
        ? component.props.actions?.find((a): a is NavigateAction => 'navigate' in a)
        : undefined;
    if (action && 'navigate' in action) {
      this.deps.urlSync.navigateTarget(action.navigate, targetRow, event);
      return;
    }
    // 没有 navigate 的链接列：点击进入页内详情（ADR-0087），不跳走。
    const detail = this.deps.componentOpenDetail(component);
    if (detail) {
      event.preventDefault();
      this.deps.detailModal.openDetailFor(
        component,
        detail,
        targetRow,
        event.currentTarget as HTMLElement,
      );
    }
  }

  binding(
    loaded: Page,
    component: TableComponent,
    slots: ComponentSnapshots,
  ): TableRenderBinding | undefined {
    const lifecycle = this.deps.getLifecycleState();
    void lifecycle.tableRevision;
    const tableController = this.deps.getTableController();
    const exportStates = this.deps.getExportState().tableExportStates;
    return tableController?.binding(component, {
      expansion: component.props.rowExpansion
        ? {
            page: loaded,
            gateway: this.deps.getActiveGateway(),
            filters: lifecycle.filterValues,
            params: lifecycle.pageParams,
            displaySnapshot: this.deps.getDisplaySnapshot(),
            filterRevision: lifecycle.filterRevision,
            instanceId: this.deps.rowScopeInstanceId,
            selection: tableController?.hierarchy(component),
            defaultExpansion: this.tableDefaultExpansion(loaded, component, slots.get('main')),
          }
        : undefined,
      onexport: (): void => {
        void this.deps.exportController.exportTable(component);
      },
      oncancelexport: (): void => this.deps.exportController.cancelTableExport(component.id),
      exporting: exportStates[component.id]?.busy,
      exportError: exportStates[component.id]?.error,
      selectedCell: this.tableSelectedCell(component),
      filterOptions: {},
      ...tableController.candidateBinding(component),
      pagination: this.tablePaginationState(loaded, component, slots),
      paginationConfig: this.resolvedTablePagination(component, slots.get('main')),
      interactionGate: (row, column): TableActionGate => this.tableInteractionGate(component, row, column),
      toolbarEnabled: {
        search: component.props.toolbar?.search
          ? this.deps.actionAllowed(component, component.props.toolbar.search)
          : true,
        export: component.props.toolbar?.export
          ? this.deps.actionAllowed(component, component.props.toolbar.export)
          : true,
      },
      oncellselect: ({ rowIndex, column, row }): void =>
        this.handleTableCellSelect(component, rowIndex, column, row),
      linkHref: (row, column): string | undefined => {
        const target = tableColumnNavigation(column, row);
        if (target && this.deps.actionAllowed(component, target, row)) {
          return this.deps.urlSync.targetHref(target, row);
        }
        return column?.openDetail != null || column?.navigateBySource != null
          ? undefined
          : this.deps.componentHref(component, row);
      },
      onlink: ({ row, column }, event): void => this.handleTableLink(component, row, event, column),
    });
  }
}
