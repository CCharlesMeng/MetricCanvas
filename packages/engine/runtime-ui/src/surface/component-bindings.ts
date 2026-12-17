import {
  debugWarn,
  filterDataSourceSnapshot,
  type ScreenProgress,
  type SortOrders,
  type ValueSets,
} from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import {
  setOwnEntry,
  type Component,
  type ComponentCapabilities,
  type ComponentAction,
  type DataSnapshot,
  dataSourceRowFilter,
  type DimensionFilterDeclaration,
  fieldName,
  isChartComponent,
  isIocOrganizationLevel,
  isIocRegionFilterId,
  type MapChartProps,
  type NavigateAction,
  type NavigationTarget,
  type OpenDetailAction,
  type PolicyNode,
  pinnedSnapshotError,
  type Row,
  resolveDataSourceFields,
  restoreCellFallbacks,
  type TableComponent,
  tablePinnedSlots,
  ownEntry,
} from '@metriccanvas/page/internal';
import type {
  DimensionValuesSnapshot,
  DisplaySnapshot,
  FilterValue,
  FilterValues,
  PageSnapshotStream,
  RuntimeDataGateway,
} from '../../../runtime/src';
import type { DisplayDictionaries, NamedDataSlots } from '../../../widgets/src/internal';
import type { NestedComponentRender, TableRenderBinding } from '../component-dispatch/component-render';
import { dimensionValueOf } from '../filters/cascade';
import { filterMapRows, isHierarchyDeclaration } from '../region-map/map-hierarchy';
import { usableMapProgress } from '../region-map/map-screen-progress';
import type { createTableController } from '../table/controller';
import { usableTableProgress } from '../table/screen-progress';
import { mergeTableSortOrders, tableSortOrdersPending } from '../table/sort-orders';
import { dataSourceValueSetsPending, mergeValueSets } from '../filters/value-sets';
import { displayDataSnapshot, hostRenderSnapshot } from '../component-dispatch/widget-host-state';
import type { DetailModalController } from './detail-modal-controller';
import type { SurfaceExportController } from './page-export';
import type { IocNavigationController } from './ioc-navigation-controller';
import { SurfaceTableBindings } from './table-bindings';
import type {
  ComponentSnapshots,
  PresentationResult,
  SurfaceExportSnapshot,
  SurfaceLifecycleSnapshot,
} from './types';
import type { UrlParamSyncController } from './url-param-sync';

type ResolvedLink = ReturnType<UrlParamSyncController['textLink']>;

export interface ComponentBindingsDeps {
  rowScopeInstanceId: string;
  getLifecycleState: () => SurfaceLifecycleSnapshot;
  getExportState: () => SurfaceExportSnapshot;
  getDisplaySnapshot: () => DisplaySnapshot | undefined;
  getPresentation: () => PresentationResult | null;
  getStream: () => PageSnapshotStream | null;
  getActiveGateway: () => RuntimeDataGateway;
  getTableController: () => ReturnType<typeof createTableController> | undefined;
  getDisplayDictionaries?: () => DisplayDictionaries | undefined;
  getSortOrders?: () => SortOrders | undefined;
  getValueSets?: () => ValueSets | undefined;
  getRegionCandidates?: () => DimensionValuesSnapshot | undefined;
  writeFilter: (filterId: string, value: FilterValue | null) => void;
  writeManyFilters: (updates: Array<readonly [string, FilterValue | null]>) => void;
  urlSync: UrlParamSyncController;
  iocNav: IocNavigationController;
  detailModal: DetailModalController;
  exportController: SurfaceExportController;
}

export class SurfaceComponentBindings {
  private readonly reportedPinned = new Map<string, DataSnapshot>();
  private readonly tables: SurfaceTableBindings;

  actionAllowed = (component: Component, action: PolicyNode, row?: Row): boolean => {
    const lifecycle = this.deps.getLifecycleState();
    const presentation = this.deps.getPresentation();
    return (
      !lifecycle.initializing &&
      presentation?.gate(action, row, presentation.component(component.id)).enabled === true
    );
  };

  visibleTableRows = (component: TableComponent): Row[] => this.tables.visibleTableRows(component);

  componentHref = (component: Component, row: Row): string | undefined => {
    const target = this.componentNavigation(component, row);
    return target ? this.deps.urlSync.targetHref(target, row) : undefined;
  };

  componentSnapshots = (component: Component): ComponentSnapshots => {
    const lifecycle = this.deps.getLifecycleState();
    if (component.type === 'table') {
      void lifecycle.tableRevision;
    }
    return new Map(
      Object.entries(component.data ?? {}).map(([slot, sourceId]): [string, DataSnapshot] => [
        slot,
        component.type === 'table' && slot === 'main'
          ? this.tableMainSnapshot(component, lifecycle, sourceId)
          : this.resolveSourceSnapshot(
              lifecycle,
              sourceId,
              lifecycle.snapshots.get(sourceId) ?? ({ status: 'loading' } as DataSnapshot),
            ),
      ]),
    );
  };

  componentData = (
    loaded: Page,
    component: Component,
    snapshotsBySlot: ComponentSnapshots,
  ): NamedDataSlots => {
    const displayDictionaries = this.deps.getDisplayDictionaries?.();
    const data: NamedDataSlots = {};
    for (const [slot, sourceId] of Object.entries(component.data ?? {})) {
      const snapshot = this.prepareSlotSnapshot(
        component,
        slot,
        sourceId,
        snapshotsBySlot.get(slot),
      );
      const source = loaded.dataSources[sourceId];
      if (!source || !snapshot) {
        continue;
      }
      const fields = resolveDataSourceFields(source);
      const progress =
        slot === 'main' ? this.componentScreenProgress(component, sourceId, snapshot) : undefined;
      const renderable = progress?.snapshot ?? displayDataSnapshot(snapshot);
      let visible =
        component.type === 'table' && slot === 'main'
          ? this.tables.tableSnapshot(component, renderable)
          : renderable;
      if (component.type === 'mapChart' && slot === 'main' && component.props.hierarchyFilter) {
        visible = this.filterMapSnapshot(component.props, visible);
      }
      setOwnEntry(data, slot, {
        snapshot: visible,
        fields,
        sourceStatus: snapshot.status,
        ...(displayDictionaries ? { displayDictionaries } : {}),
        ...(progress ? { progress: { pendingFields: progress.pendingFields } } : {}),
        diagnostics: { componentId: component.id, sourceId, snapshot },
      });
    }
    return data;
  };

  tableBinding = (
    loaded: Page,
    component: Component,
    slots: ComponentSnapshots,
  ): TableRenderBinding | undefined =>
    component.type === 'table' && component.props.columns.length > 0 && component.data.main
      ? this.tables.binding(loaded, component, slots)
      : undefined;

  chartClickHandler = (component: Component): ((row: Row) => void) | undefined => {
    const interactive =
      isChartComponent(component) ||
      component.type === 'gauge' ||
      component.type === 'rankingCard' ||
      component.type === 'button';
    if (!this.componentCapability(component)?.actions || !interactive) {
      return undefined;
    }
    return (row: Row): void => this.handleChartClick(component, row);
  };

  metricLinkHandler = (
    component: Component,
  ): ((row: Row, event: MouseEvent) => void) | undefined => {
    if (
      component.type !== 'metricCard' ||
      !this.componentCapability(component)?.actions ||
      !component.props.actions?.some(
        (action): action is NavigateAction | OpenDetailAction =>
          'navigate' in action || 'openDetail' in action,
      )
    ) {
      return undefined;
    }
    return (row, event): void => this.handleMetricLink(component, row, event);
  };

  nestedRender = (loaded: Page): NestedComponentRender => ({
    data: (child): NamedDataSlots => this.componentData(loaded, child, this.componentSnapshots(child)),
    snapshot: (child): DataSnapshot => hostRenderSnapshot(child, this.componentSnapshots(child)),
    table: (child): TableRenderBinding | undefined =>
      this.tableBinding(loaded, child, this.componentSnapshots(child)),
    onchartclick: this.chartClickHandler,
    onmapback: this.deps.iocNav.mapBackHandler,
    onmetriclink: this.metricLinkHandler,
    metricHref:
      (child): ((row: Row) => string | undefined) =>
      (row): string | undefined =>
        this.componentHref(child, row),
    map: this.deps.iocNav.mapOverride,
    textLinks: (child): ResolvedLink[] =>
      child.type === 'text'
        ? (child.props.links ?? []).map((link): ResolvedLink => this.deps.urlSync.textLink(link))
        : [],
  });

  constructor(private readonly deps: ComponentBindingsDeps) {
    this.tables = new SurfaceTableBindings({
      rowScopeInstanceId: deps.rowScopeInstanceId,
      getLifecycleState: deps.getLifecycleState,
      getExportState: deps.getExportState,
      getDisplaySnapshot: deps.getDisplaySnapshot,
      getPresentation: deps.getPresentation,
      getStream: deps.getStream,
      getActiveGateway: deps.getActiveGateway,
      getTableController: deps.getTableController,
      getSortOrders: (): SortOrders | undefined =>
        mergeTableSortOrders(deps.getSortOrders?.(), deps.getRegionCandidates?.()),
      writeManyFilters: deps.writeManyFilters,
      componentSnapshots: this.componentSnapshots,
      componentCapability: (component): ComponentCapabilities | undefined => this.componentCapability(component),
      actionAllowed: this.actionAllowed,
      componentHref: this.componentHref,
      componentOpenDetail: (component): OpenDetailAction | undefined => this.componentOpenDetail(component),
      urlSync: deps.urlSync,
      detailModal: deps.detailModal,
      exportController: deps.exportController,
    });
  }

  componentCapability(component: Component): ComponentCapabilities | undefined {
    const pageState = this.deps.getLifecycleState().pageState;
    return pageState.phase === 'ready'
      ? pageState.capabilities.components[component.id]
      : undefined;
  }

  componentNavigation(component: Component, row: Row): NavigationTarget | undefined {
    if (!this.componentCapability(component)?.actions || !('actions' in component.props)) {
      return undefined;
    }
    const action = component.props.actions?.find(
      (candidate): boolean =>
        'navigate' in candidate &&
        this.actionAllowed(component, candidate, row) &&
        this.actionAllowed(component, candidate.navigate, row),
    );
    return action && 'navigate' in action ? action.navigate : undefined;
  }

  componentOpenDetail(component: Component): OpenDetailAction | undefined {
    if (!this.componentCapability(component)?.actions || !('actions' in component.props)) {
      return undefined;
    }
    return component.props.actions?.find(
      (action): action is OpenDetailAction => 'openDetail' in action,
    );
  }

  private resolveSourceSnapshot(
    lifecycle: SurfaceLifecycleSnapshot,
    sourceId: string,
    raw: DataSnapshot,
  ): DataSnapshot {
    if (lifecycle.pageState.phase !== 'ready') {
      return raw;
    }
    const page = lifecycle.pageState.page;
    const source = page.dataSources[sourceId];
    const hostValueSets = this.deps.getValueSets?.();
    const regionCandidates = this.deps.getRegionCandidates?.();
    if (dataSourceValueSetsPending(page, source, hostValueSets, regionCandidates)) {
      return { status: 'loading' };
    }
    return filterDataSourceSnapshot(source ?? null, raw, mergeValueSets(hostValueSets, regionCandidates));
  }

  private tableMainSnapshot(
    component: TableComponent,
    lifecycle: SurfaceLifecycleSnapshot,
    sourceId: string,
  ): DataSnapshot {
    if (
      lifecycle.pageState.phase === 'ready' &&
      tableSortOrdersPending(
        lifecycle.pageState.page,
        component,
        this.deps.getSortOrders?.(),
        this.deps.getRegionCandidates?.(),
      )
    ) {
      return { status: 'loading' };
    }
    const base = this.resolveSourceSnapshot(
      lifecycle,
      sourceId,
      lifecycle.snapshots.get(sourceId) ?? { status: 'loading' },
    );
    if (base.status === 'loading') {
      return base;
    }
    return (
      this.deps.getTableController()?.hierarchySnapshot(component, base) ?? { status: 'loading' }
    );
  }

  private filterMapSnapshot(
    props: MapChartProps,
    visible: Extract<DataSnapshot, { status: 'ready' }>,
  ): Extract<DataSnapshot, { status: 'ready' }> {
    const lifecycle = this.deps.getLifecycleState();
    const declaration = lifecycle.declarations.find((item): boolean => item.id === props.hierarchyFilter);
    if (!isHierarchyDeclaration(declaration)) {
      return visible;
    }
    return {
      ...visible,
      rows: filterMapRows(
        visible.rows,
        props,
        declaration,
        lifecycle.filterValues.get(declaration.id),
      ),
    };
  }

  private rawUsableProgress(
    component: Component,
    rawProgress: ReturnType<NonNullable<PageSnapshotStream['getScreenProgress']>>,
    snapshot: DataSnapshot,
  ): ReturnType<typeof usableTableProgress> | ReturnType<typeof usableMapProgress> {
    if (component.type === 'table') {
      return usableTableProgress(
        component,
        rawProgress,
        this.deps.getTableController()?.render(component),
      );
    }
    if (component.type === 'mapChart' && snapshot.status === 'loading') {
      return usableMapProgress(component.props, rawProgress);
    }
    return undefined;
  }

  private componentScreenProgress(
    component: Component,
    sourceId: string,
    snapshot: DataSnapshot,
  ): ScreenProgress | undefined {
    const rawProgress = this.deps.getStream()?.getScreenProgress?.(sourceId);
    const usable = this.rawUsableProgress(component, rawProgress, snapshot);
    if (!usable) {
      return undefined;
    }
    const lifecycle = this.deps.getLifecycleState();
    if (lifecycle.pageState.phase !== 'ready') {
      return usable;
    }
    const source = lifecycle.pageState.page.dataSources[sourceId];
    const rules = dataSourceRowFilter(source);
    if (!rules) {
      return usable;
    }
    const pending = new Set(usable.pendingFields);
    if (rules.some((rule): boolean => pending.has(rule.field))) {
      return undefined;
    }
    const filtered = this.resolveSourceSnapshot(lifecycle, sourceId, usable.snapshot);
    if (filtered.status !== 'ready') {
      return undefined;
    }
    return { ...usable, snapshot: filtered };
  }

  private prepareSlotSnapshot(
    component: Component,
    slot: string,
    sourceId: string,
    snapshot?: DataSnapshot,
  ): DataSnapshot | undefined {
    if (!snapshot) {
      return undefined;
    }
    if (
      component.type === 'table' &&
      tablePinnedSlots(component.props).includes(slot) &&
      pinnedSnapshotError(snapshot)
    ) {
      this.reportPinnedIssue(component, sourceId, snapshot);
      return undefined;
    }
    if (snapshot.status === 'ready') {
      restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
    }
    return snapshot;
  }

  private reportPinnedIssue(
    component: TableComponent,
    sourceId: string,
    snapshot: DataSnapshot,
  ): void {
    const key = `${component.id}\0${sourceId}`;
    if (this.reportedPinned.get(key) === snapshot) {
      return;
    }
    this.reportedPinned.set(key, snapshot);
    debugWarn('[MetricCanvas][TABLE_PINNED_RESULT_INVALID] 置顶结果不可用', {
      componentId: component.id,
      dataSourceIds: [sourceId],
      reason: pinnedSnapshotError(snapshot),
    });
  }

  handleMetricLink(component: Component, row: Row, event: MouseEvent): void {
    const target = this.componentNavigation(component, row);
    if (target) {
      this.deps.urlSync.navigateTarget(target, row, event);
      return;
    }
    event.preventDefault();
    const detail = this.componentOpenDetail(component);
    if (detail) {
      this.deps.detailModal.openDetailFor(
        component,
        detail,
        row,
        event.currentTarget as HTMLElement,
      );
    }
  }

  private componentActions(component: Component): ComponentAction[] {
    if (component.type === 'button') {
      return [component.props.action];
    }
    if ('actions' in component.props) {
      return component.props.actions ?? [];
    }
    return [];
  }

  handleChartClick(component: Component, row: Row): void {
    const presentation = this.deps.getPresentation();
    if (
      !this.componentCapability(component)?.actions ||
      presentation?.component(component.id).enabled === false
    ) {
      return;
    }
    if (component.type === 'mapChart' && this.deps.iocNav.handleMapHierarchyClick(component, row)) {
      return;
    }
    const actions = this.componentActions(component);
    for (const action of actions) {
      if (!this.actionAllowed(component, action, row)) {
        continue;
      }
      if ('navigate' in action) {
        if (!this.actionAllowed(component, action.navigate, row)) {
          continue;
        }
        this.deps.urlSync.navigateTarget(action.navigate, row);
        return;
      }
      if ('openDetail' in action) {
        if (!this.actionAllowed(component, action.openDetail, row)) {
          continue;
        }
        this.deps.detailModal.openDetailFor(component, action, row);
        return;
      }
      this.writeChartFilter(component, action, row);
    }
  }

  private writeChartFilter(
    component: Component,
    action: Extract<NonNullable<MapChartProps['actions']>[number], { writeFilter: string }>,
    row: Row,
  ): void {
    const lifecycle = this.deps.getLifecycleState();
    const clicked = 'field' in action ? ownEntry(row, fieldName(action.field)) : action.value;
    const target = lifecycle.declarations.find(
      (declaration): boolean => declaration.id === action.writeFilter,
    );
    if (clicked == null || target?.type !== 'dimension') {
      return;
    }
    const level = action.level;
    if (
      component.type === 'mapChart' &&
      isIocRegionFilterId(target.id) &&
      this.deps.iocNav.regionMapActive()
    ) {
      if (isIocOrganizationLevel(level)) {
        this.deps.iocNav.selectRegionFromMap(target, level, clicked);
        return;
      }
    }
    this.writeDimensionFilterValue(target, String(clicked), lifecycle.filterValues, level);
  }

  private writeDimensionFilterValue(
    target: DimensionFilterDeclaration,
    value: string,
    filterValues: FilterValues,
    level?: string,
  ): void {
    const resolvedLevel = target.hierarchy
      ? (level ??
        dimensionValueOf(filterValues, target.id).level ??
        target.defaultLevel ??
        target.hierarchy[0]?.id)
      : undefined;
    this.deps.writeFilter(target.id, {
      type: 'dimension',
      dimension: target.dimension,
      ...(target.hierarchy ? { level: resolvedLevel } : {}),
      values: [value],
    });
  }
}
