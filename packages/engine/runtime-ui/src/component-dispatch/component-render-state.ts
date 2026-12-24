/**
 * Render-state projection and host-envelope resolution for `ComponentRenderer`.
 *
 * Pure TypeScript (no `.svelte` imports) so render-state retention, loading placeholders,
 * progressive slot projection, and nested child entry construction are directly unit-testable.
 */
import type { Component, DataSnapshot, Row } from '@metriccanvas/page/internal';
import type { Snippet } from 'svelte';
import type { PageDataSnapshots } from '../../../runtime/src';
import type { NamedDataSlots, TextBlockLink } from '../../../widgets/src/internal';
import type { AiSummaryConfig, AiSummarySnapshot } from '../ai-summary/types';
import {
  componentDataNotices,
  type NestedComponentRender,
  type TableRenderBinding,
} from './component-render';
import type { SourceFilterReader } from '../dashboard/source-filter-context';
import type { IocHeaderRenderBinding } from '../ioc-header/render-binding';
import type { MetricDefinitionTips } from '../metric-definition/session';
import type { MetricRowActionHandler } from './metric-row-action';
import type { PresentationReader } from '../surface/context-keys';
import type { RetainedScreenData, ScreenData } from './retained-screen-data';
import type { TabSelectionContext } from './tab-selection';
import { progressiveSlotData } from '../table/screen-progress';
import { COMPONENT_HOST_POLICIES, type ComponentOfType } from './widget-host-state';

export type ComponentDataSlot = NonNullable<NamedDataSlots['main']>;
export interface MainDataSlots extends NamedDataSlots {
  main: ComponentDataSlot;
}
export type MetricDataSlots = MainDataSlots & {
  compare?: ComponentDataSlot;
  target?: ComponentDataSlot;
};
export type TableDataSlots = NamedDataSlots & { main: ComponentDataSlot };

export interface RenderEntry {
  component: Component;
  iocHeader?: IocHeaderRenderBinding;
  data: NamedDataSlots;
  snapshot: DataSnapshot;
  table?: TableRenderBinding;
  onchartclick?: (row: Row) => void;
  onmapback?: () => void;
  onmetriclink?: (row: Row, event: MouseEvent) => void;
  metricHref?: (row: Row) => string | undefined;
  map?: 'china' | 'world';
  textLinks: TextBlockLink[];
  summarySnapshot?: AiSummarySnapshot;
}

export interface ComponentDispatchRuntime {
  exportMode: boolean;
  filterGroupReadOnly: boolean;
  filterGroupValue?: (component: Component) => string | undefined;
  optionalFilterGroupIds?: ReadonlySet<string>;
  onfiltergroup?: (component: Component, value: string | undefined) => void;
  headerControls?: Snippet<[string[]]>;
  headerPeriod?: (component: ComponentOfType<'reportHeader'>) => string | undefined;
  initialTabs?: ReadonlyMap<string, string>;
  pageSnapshots: PageDataSnapshots;
  aiSummary?: AiSummaryConfig;
  onback?: () => void;
  emptyIocControls: Snippet<[string, boolean]>;
  metricDefinitionTips?: MetricDefinitionTips;
  metricRowAction?: MetricRowActionHandler;
  tabSelection?: TabSelectionContext;
  retainedScreenData: RetainedScreenData;
  sourceFilters?: SourceFilterReader;
  presentation?: PresentationReader;
  optionPaths?: () => Map<string, string>;
  locale?: string;
}

export interface ResolvedRenderState {
  gate?: { enabled: boolean };
  screen: ScreenData;
  table?: TableRenderBinding;
  mainData: MainDataSlots;
  metricData: MetricDataSlots;
  tableData: TableDataSlots;
}

export interface DirectHostEnvelope {
  readonly mode: 'direct';
}

export interface WidgetHostEnvelope {
  readonly mode: 'widgetHost';
  readonly snapshot: DataSnapshot;
  readonly retained: boolean;
  readonly notices: string[];
}

export type HostEnvelope = DirectHostEnvelope | WidgetHostEnvelope;

export const DIRECT_HOST: DirectHostEnvelope = { mode: 'direct' };

interface PlaceholderSlot {
  fields: ComponentDataSlot['fields'];
  diagnostics: ComponentDataSlot['diagnostics'];
  sourceStatus: 'error' | 'loading';
  snapshot: { status: 'ready'; rows: never[] };
}

export function placeholderSlots(
  component: Component,
  data: NamedDataSlots,
  status: 'error' | 'loading',
): NamedDataSlots {
  return Object.fromEntries(
    Object.keys(component.data ?? {}).map((slot): [string, PlaceholderSlot] => [
      slot,
      {
        fields: data[slot]?.fields ?? {},
        diagnostics: data[slot]?.diagnostics,
        sourceStatus: status,
        snapshot: { status: 'ready' as const, rows: [] },
      },
    ]),
  );
}

export function resolveVisibleData(
  { component, data, snapshot }: Pick<RenderEntry, 'component' | 'data' | 'snapshot'>,
  screen: { data: NamedDataSlots; retained: boolean },
  loadingCard: boolean,
  progressing?: NamedDataSlots,
): NamedDataSlots {
  if (loadingCard) {
    return data;
  }
  if (progressing) {
    return progressing;
  }
  if (screen.retained) {
    return screen.data;
  }
  if (snapshot.status === 'error' || snapshot.status === 'loading') {
    return placeholderSlots(component, data, snapshot.status);
  }
  return data;
}

export function resolveRenderState(
  entry: RenderEntry,
  runtime: Pick<ComponentDispatchRuntime, 'exportMode' | 'presentation' | 'retainedScreenData'>,
): ResolvedRenderState {
  const { component, data, snapshot, table: requestedTable } = entry;
  // Display receipts are isolated from the current execution snapshots.
  const gate = runtime.presentation?.()?.component(component.id);
  let progressing: NamedDataSlots | undefined;
  if (!runtime.exportMode) {
    progressing = data.main?.progress
      ? data
      : progressiveSlotData(component, data, requestedTable?.view);
  }
  // During a card refresh each current slot can resolve independently.
  const loadingCard =
    !runtime.exportMode &&
    COMPONENT_HOST_POLICIES[component.type].preservesLoadingSlotData &&
    snapshot.status === 'loading';
  const screen =
    runtime.exportMode || loadingCard
      ? { data, retained: false, table: undefined }
      : runtime.retainedScreenData.read(component, progressing ?? data, snapshot, requestedTable);
  const table = requestedTable ? { ...requestedTable, ...screen.table } : undefined;
  const visibleData = resolveVisibleData(
    { component, data, snapshot },
    screen,
    loadingCard,
    progressing,
  );
  // Only data-backed dispatch targets consume these slots. Static components may have no main.
  const tableData = visibleData as TableDataSlots;
  const mainData = { main: visibleData.main } as MainDataSlots;
  const metricData: MetricDataSlots = {
    ...mainData,
    ...(visibleData.compare ? { compare: visibleData.compare } : {}),
    ...(visibleData.target ? { target: visibleData.target } : {}),
  };
  return {
    gate,
    screen,
    table,
    mainData,
    metricData,
    tableData,
  };
}

export function nestedRenderEntry(
  nested: NestedComponentRender,
  nestedComponent: Component,
): RenderEntry {
  return {
    component: nestedComponent,
    data: nested.data(nestedComponent),
    snapshot: nested.snapshot(nestedComponent),
    table: nested.table(nestedComponent),
    onchartclick: nested.onchartclick(nestedComponent),
    onmapback: nested.onmapback?.(nestedComponent),
    onmetriclink: nested.onmetriclink(nestedComponent),
    metricHref: nested.metricHref(nestedComponent),
    map: nested.map?.(nestedComponent),
    textLinks: nested.textLinks?.(nestedComponent) ?? [],
    summarySnapshot: nested.summarySnapshot?.(nestedComponent),
  };
}

export function widgetHostEnvelope(
  component: Component,
  entry: RenderEntry,
  state: ResolvedRenderState,
  runtime: Pick<ComponentDispatchRuntime, 'pageSnapshots' | 'locale'>,
): WidgetHostEnvelope {
  const suppressNotices =
    COMPONENT_HOST_POLICIES[component.type].suppressesHostErrorNotices &&
    entry.snapshot.status === 'error';
  return {
    mode: 'widgetHost',
    snapshot: entry.snapshot,
    retained: state.screen.retained,
    notices: suppressNotices
      ? []
      : componentDataNotices(
          component,
          entry.snapshot,
          runtime.pageSnapshots,
          state.table,
          runtime.locale,
        ),
  };
}
