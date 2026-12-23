import { canonicalizeJson, type Page } from '@metriccanvas/page';
import {
  type Condition,
  type FieldBinding,
  type Component,
  collectFilterTextValueReferences,
  derivePageCapabilities,
  type FilterTextValueUsage,
  fieldSelectionIds,
  flattenPageComponents,
  hasColumnConditions,
  type IocHeaderDeclaration,
  resolveParamTextValues,
  type TableColumnNode,
  type TableComponent,
  tabChildren,
  tableColumnLeaves,
} from '@metriccanvas/page/internal';
import type { PageParamValues, PageSnapshotStream } from '../../../runtime/src';
import type { RuntimeNavigation } from '../types';
import { sameNavigationShape, samePageURLInput, sameURLSearch } from '../url-search';
import { parseAndValidateDocument } from './page-document-init';
import type {
  PageCapabilities,
  RuntimeFilterState,
  SessionInput,
  SurfaceLifecycleSnapshot,
} from './types';

export interface DocumentHotPatchResult {
  loaded: Page;
  params: { values: PageParamValues; missing: string[] };
  capabilities: PageCapabilities;
  textBindings: readonly FilterTextValueUsage[];
  initialTabs: ReadonlyMap<string, string>;
  tabSelections: Record<string, string>;
  selectedGroup?: string;
  semanticSignature: string;
}

export interface DocumentHotPatchInput {
  state: SurfaceLifecycleSnapshot;
  prevInput?: SessionInput;
  nextInput: SessionInput;
  prevNavigation?: RuntimeNavigation;
  nextNavigation?: RuntimeNavigation;
  authInvalidated: boolean;
  declarationPage?: Page;
  filterState: RuntimeFilterState | null;
  stream: PageSnapshotStream | null;
  activeSemanticSignature?: string;
  sessionSearch?: string;
  hasSessionSearch?: boolean;
}

type NullableFields<T, K extends keyof T> = {
  [P in K]-?: NonNullable<T[P]> | null;
};

type HeaderSignature = NullableFields<IocHeaderDeclaration, 'readOnly' | 'filterIds' | 'components'> & {
  filterRows: string[][] | null;
};

function iocHeaderSemanticSignature(header?: IocHeaderDeclaration): HeaderSignature | null {
  if (!header) {
    return null;
  }
  return {
    readOnly: header.readOnly ?? null,
    filterIds: header.filterIds ? [...header.filterIds].sort() : null,
    components: header.components
      ? [...header.components].sort((left, right): number => left.id.localeCompare(right.id))
      : null,
    filterRows: header.filterRows
      ? header.filterRows
          .map((row): string[] => [...row.filterIds].sort())
          .sort((left, right): number => left.join(',').localeCompare(right.join(',')))
      : null,
  };
}

type SearchSignature = {
  visibleWhen: Condition | null;
  enabledWhen: Condition | null;
} & (
  | { fields: string[]; defaultValue?: undefined; options?: undefined }
  | {
      fields?: undefined;
      defaultValue: string | null;
      options: Array<{ value: string; field: string | { data: string; field: string } }>;
    }
);

function tableSearchSemanticSignature(
  search: NonNullable<TableComponent['props']['toolbar']>['search'],
): SearchSignature | null {
  if (!search) {
    return null;
  }
  if ('fields' in search) {
    return {
      visibleWhen: search.visibleWhen ?? null,
      enabledWhen: search.enabledWhen ?? null,
      fields: search.fields,
    };
  }
  return {
    visibleWhen: search.visibleWhen ?? null,
    enabledWhen: search.enabledWhen ?? null,
    defaultValue: search.defaultValue ?? null,
    options: search.options.map(
      (option): { value: string; field: string | { data: string; field: string } } => ({
        value: option.value,
        field: option.field,
      }),
    ),
  };
}

function tableColumnNodeSignature(node: TableColumnNode): unknown {
  if (node.kind === 'group') {
    return {
      kind: 'group',
      id: node.id,
      visibleWhen: node.visibleWhen ?? null,
      children: node.children.map(tableColumnNodeSignature),
    };
  }
  return {
    field: node.field,
    secondaryField: node.secondaryField ?? null,
    badgeField: node.badgeField ?? null,
    visibleWhen: node.visibleWhen ?? null,
    filterable: node.filterable ?? null,
    enumValues: node.enumValues?.map((item): string | number => item.value) ?? null,
    pinnedTop: node.pinnedTop ?? null,
  };
}

type ColumnSignature =
  | { conditional: boolean; tree: Array<ReturnType<typeof tableColumnNodeSignature>>; semanticLeaves?: undefined }
  | { conditional: boolean; semanticLeaves: string[]; tree?: undefined };

function tableColumnsSemanticSignature(columns: readonly TableColumnNode[]): ColumnSignature {
  if (hasColumnConditions(columns)) {
    return { conditional: true, tree: columns.map(tableColumnNodeSignature) };
  }
  const semanticLeaves = tableColumnLeaves(columns)
    .filter((column): boolean => column.filterable !== undefined || column.pinnedTop !== undefined)
    .map((column): string =>
      canonicalizeJson({
        field: column.field,
        secondaryField: column.secondaryField ?? null,
        badgeField: column.badgeField ?? null,
        filterable: column.filterable ?? null,
        enumValues: column.enumValues?.map((item): string | number => item.value) ?? null,
        pinnedTop: column.pinnedTop ?? null,
      }),
    )
    .sort();
  return { conditional: false, semanticLeaves };
}

type TableSignature = NullableFields<
  TableComponent['props'],
  'pagination' | 'defaultSort' | 'rowVisibleWhen' | 'pinnedTop' | 'rowKey' | 'rowKindField' | 'rowExpansion'
> & {
  search: SearchSignature | null;
  columns: ColumnSignature;
};

function tablePropsSemanticSignature(component: TableComponent): TableSignature {
  return {
    pagination: component.props.pagination ?? null,
    defaultSort: component.props.defaultSort ?? null,
    rowVisibleWhen: component.props.rowVisibleWhen ?? null,
    search: tableSearchSemanticSignature(component.props.toolbar?.search),
    pinnedTop: component.props.pinnedTop ?? null,
    rowKey: component.props.rowKey ?? null,
    rowKindField: component.props.rowKindField ?? null,
    rowExpansion: component.props.rowExpansion ?? null,
    columns: tableColumnsSemanticSignature(component.props.columns),
  };
}

interface SeriesSignature {
  visibleWhen: Condition | null;
  field?: FieldBinding | null;
}

type SeriesChart = Extract<Component, { type: 'barChart' | 'lineChart' }>;
type ChartSignature = NullableFields<SeriesChart['props'], 'seriesField' | 'actions'> & {
  conditional: true;
  axisField: FieldBinding;
  series: SeriesSignature[];
};

function chartPropsSemanticSignature(component: SeriesChart): { conditional: false } | ChartSignature {
  const conditional = component.props.series.some((series): boolean => series.visibleWhen !== undefined);
  if (!conditional) {
    return { conditional: false };
  }
  return {
    conditional: true,
    axisField:
      component.type === 'barChart' ? component.props.categoryField : component.props.xField,
    seriesField: component.props.seriesField ?? null,
    series: component.props.series.map((series): SeriesSignature => ({
      visibleWhen: series.visibleWhen ?? null,
      field: 'field' in series ? series.field : null,
    })),
    actions: component.props.actions ?? null,
  };
}

interface MetricChangeSignature {
  field: FieldBinding;
  visibleWhen: Condition | null;
}

interface MetricRowSignature {
  valueField: FieldBinding;
  changes?: MetricChangeSignature[];
}

type MetricCard = Extract<Component, { type: 'metricCard' }>;
type MetricCardSignature = NullableFields<MetricCard['props'], 'actions'> & {
  conditional: true;
  rows: MetricRowSignature[];
  progress: FieldBinding | null;
};

function metricCardPropsSemanticSignature(component: MetricCard): { conditional: false } | MetricCardSignature {
  const rows = [...component.props.rows, ...(component.props.secondaryRows ?? [])];
  const conditional = rows.some((row): boolean | undefined => row.changes?.some((c): boolean => c.visibleWhen !== undefined));
  if (!conditional) {
    return { conditional: false };
  }
  return {
    conditional: true,
    rows: rows.map((row): MetricRowSignature => ({
      valueField: row.valueField,
      changes: row.changes?.map((change): MetricChangeSignature => ({
        field: change.field,
        visibleWhen: change.visibleWhen ?? null,
      })),
    })),
    progress: component.props.progress?.valueField ?? null,
    actions: component.props.actions ?? null,
  };
}

interface TabSignature {
  defaultTab: string | null;
  initialTabUrlParam: string | null;
  tabs: Array<{ id: string; visibleWhen: Condition | null; childIds: string[] }>;
}

function tabContainerPropsSemanticSignature(
  component: Extract<Component, { type: 'tabContainer' }>,
): TabSignature {
  return {
    defaultTab: component.props.defaultTab ?? null,
    initialTabUrlParam: component.props.initialTabUrlParam ?? null,
    tabs: component.props.tabs
      .map((tab): { id: string; visibleWhen: Condition | null; childIds: string[] } => ({
        id: tab.id,
        visibleWhen: tab.visibleWhen ?? null,
        childIds: (tabChildren(tab) ?? [])
          .filter((child): child is NonNullable<typeof child> => child != null)
          .map((child): string => child.id)
          .sort(),
      }))
      .sort((left, right): number => left.id.localeCompare(right.id)),
  };
}

type ComponentPropsSignature =
  | TableSignature
  | ChartSignature
  | MetricCardSignature
  | { conditional: false }
  | NullableFields<Extract<Component, { type: 'mapChart' }>['props'], 'hierarchyFilter'>
  | TabSignature
  | { filterId: string; optionValues: string[] | null }
  | NullableFields<Extract<Component, { type: 'aiSummary' }>['props'], 'relatedData'>
  | HeaderSignature
  | null;

function componentPropsSemanticSignature(component: Component): ComponentPropsSignature {
  switch (component.type) {
    case 'table':
      return tablePropsSemanticSignature(component);
    case 'barChart':
    case 'lineChart':
      return chartPropsSemanticSignature(component);
    case 'metricCard':
      return metricCardPropsSemanticSignature(component);
    case 'mapChart':
      return { hierarchyFilter: component.props.hierarchyFilter ?? null };
    case 'tabContainer':
      return tabContainerPropsSemanticSignature(component);
    case 'filterGroup':
      return {
        filterId: component.props.filterId,
        optionValues: component.props.options?.map((option): string => option.value) ?? null,
      };
    case 'aiSummary':
      return { relatedData: component.props.relatedData ?? null };
    case 'iocHeader':
      return iocHeaderSemanticSignature(component.props);
    default:
      return null;
  }
}

type ComponentScope =
  | { kind: 'section'; visibleWhen: Condition | null }
  | { kind: 'detailView'; id: string; mode: NonNullable<Page['detailViews']>[number]['mode'] };

interface ComponentSignature {
  id: string;
  type: Component['type'];
  visibleWhen: Condition | null;
  data: NonNullable<Component['data']> | null;
  fieldSelections: string[];
  scope: ComponentScope | null;
  props: ComponentPropsSignature;
}

function collectComponentScopes(page: Page): Map<string, ComponentScope> {
  const scopes = new Map<string, ComponentScope>();
  for (const section of page.sections) {
    const scope: ComponentScope = { kind: 'section', visibleWhen: section.visibleWhen ?? null };
    for (const component of flattenPageComponents({ sections: [section] })) {
      scopes.set(component.id, scope);
    }
  }
  for (const detail of page.detailViews ?? []) {
    const scope: ComponentScope = { kind: 'detailView', id: detail.id, mode: detail.mode };
    for (const component of flattenPageComponents({ sections: [], detailViews: [detail] })) {
      scopes.set(component.id, scope);
    }
  }
  return scopes;
}

/**
 * Computes a deterministic signature of every page/component field that influences
 * data orchestration, filter state, candidates, remote table controllers, or text bindings.
 * Pure presentation changes (meta, section order/title/container, layout spans, styling,
 * titles, formatting, column widths) keep this signature identical.
 */
export function computeDataSemanticSignature(
  page: Page,
  params: { values: PageParamValues; missing: readonly string[] },
  textBindings: readonly FilterTextValueUsage[],
): string {
  const scopes = collectComponentScopes(page);
  const components = flattenPageComponents(page)
    .map((component): ComponentSignature => ({
      id: component.id,
      type: component.type,
      visibleWhen: component.visibleWhen ?? null,
      data: 'data' in component && component.data ? component.data : null,
      fieldSelections: fieldSelectionIds(component.props).sort(),
      scope: scopes.get(component.id) ?? null,
      props: componentPropsSemanticSignature(component),
    }))
    .sort((left, right): number => left.id.localeCompare(right.id));

  return canonicalizeJson({
    id: page.id,
    schemaVersion: page.schemaVersion,
    layout: page.layout ?? null,
    strictURLInputs: page.strictURLInputs ?? false,
    dataSources: page.dataSources,
    filters: page.filters ?? [],
    params: page.params ?? [],
    resolvedParams: {
      values: [...params.values.entries()].sort(([a], [b]): number => a.localeCompare(b)),
      missing: [...params.missing].sort(),
    },
    defaultSectionGroup: page.defaultSectionGroup ?? null,
    sectionGroupParam: page.sectionGroupParam ?? null,
    sectionGroups: (page.sectionGroups ?? []).map(
      (group): { id: string; visibleWhen: Condition | null; sectionIds: string[] } => ({
        id: group.id,
        visibleWhen: group.visibleWhen ?? null,
        sectionIds: [...group.sectionIds].sort(),
      }),
    ),
    detailViews: (page.detailViews ?? [])
      .map((view): { id: string; mode: 'query' | 'snapshot'; filters: string[] } => ({
        id: view.id,
        mode: view.mode,
        filters: view.filters ?? [],
      }))
      .sort((a, b): number => a.id.localeCompare(b.id)),
    dashboardToolbarReadOnly:
      typeof page.dashboardToolbar === 'object' ? (page.dashboardToolbar.readOnly ?? false) : false,
    iocHeader: iocHeaderSemanticSignature(page.iocHeader),
    textBindings,
    components,
  });
}

function reconcileHotPatchTabSelections(
  loaded: Page,
  current: Record<string, string>,
  fallback: Record<string, string>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const component of flattenPageComponents(loaded)) {
    if (component.type !== 'tabContainer') {
      continue;
    }
    const active = current[component.id];
    const valid = active !== undefined && component.props.tabs.some((tab): boolean => tab.id === active);
    const selected = valid ? active : fallback[component.id];
    if (selected !== undefined) {
      next[component.id] = selected;
    }
  }
  return next;
}

function reconcileHotPatchSelectedGroup(
  loaded: Page,
  current?: string,
  fallback?: string,
): string | undefined {
  if (!loaded.sectionGroups?.length) {
    return undefined;
  }
  if (current !== undefined && loaded.sectionGroups.some((group): boolean => group.id === current)) {
    return current;
  }
  return fallback;
}

function isEquivalentHotPatchSearch(
  declarationPage: Page,
  prevSearch: string,
  nextSearch: string,
  sessionSearch?: string,
  hasSessionSearch?: boolean,
): boolean {
  const hasSession = hasSessionSearch ?? Boolean(sessionSearch);
  if (sameURLSearch(nextSearch, prevSearch)) {
    return true;
  }
  if (hasSession && sameURLSearch(nextSearch, sessionSearch ?? '')) {
    return true;
  }
  return (
    samePageURLInput(declarationPage, nextSearch, prevSearch) ||
    (hasSession && samePageURLInput(declarationPage, nextSearch, sessionSearch ?? ''))
  );
}

function isHotPatchEligible(input: DocumentHotPatchInput): boolean {
  const {
    state,
    prevInput,
    nextInput,
    prevNavigation,
    nextNavigation,
    authInvalidated,
    declarationPage,
    filterState,
    stream,
    activeSemanticSignature,
    sessionSearch,
    hasSessionSearch,
  } = input;
  return (
    state.pageState.phase === 'ready' &&
    !state.initializing &&
    state.preparingFilters.length === 0 &&
    !authInvalidated &&
    declarationPage !== undefined &&
    filterState !== null &&
    stream !== null &&
    prevInput !== undefined &&
    activeSemanticSignature !== undefined &&
    sameNavigationShape(nextNavigation, prevNavigation) &&
    nextInput.dataGateway === prevInput.dataGateway &&
    isEquivalentHotPatchSearch(
      declarationPage,
      prevInput.initialSearch,
      nextInput.initialSearch,
      sessionSearch,
      hasSessionSearch,
    ) &&
    nextInput.pageRevisionId === prevInput.pageRevisionId &&
    nextInput.execution === prevInput.execution
  );
}

/**
 * Evaluates whether a session input update can be applied in-place as a pure-presentation
 * hot-patch. Returns `null` for any data-semantic, boundary, or validation change so the
 * caller conservatively falls back to a full session restart.
 */
export function evaluateDocumentHotPatch(
  input: DocumentHotPatchInput,
): DocumentHotPatchResult | null {
  if (!isHotPatchEligible(input)) {
    return null;
  }

  const { nextInput, state, activeSemanticSignature } = input;
  const parsed = parseAndValidateDocument(
    nextInput.document,
    nextInput.initialSearch,
    nextInput.dataGateway,
    nextInput.execution,
  );
  if (!parsed.ok) {
    return null;
  }

  const textBindings = collectFilterTextValueReferences(
    resolveParamTextValues(nextInput.document, {
      values: parsed.params.values,
      missingParams: new Set(parsed.params.missing),
    }),
  );
  const semanticSignature = computeDataSemanticSignature(
    parsed.loaded,
    parsed.params,
    textBindings,
  );
  if (semanticSignature !== activeSemanticSignature) {
    return null;
  }

  return {
    loaded: parsed.loaded,
    params: parsed.params,
    capabilities: derivePageCapabilities(parsed.loaded),
    textBindings,
    initialTabs: parsed.initialTabs,
    tabSelections: reconcileHotPatchTabSelections(
      parsed.loaded,
      state.tabSelections,
      parsed.tabSelections,
    ),
    selectedGroup: reconcileHotPatchSelectedGroup(
      parsed.loaded,
      state.selectedGroup,
      parsed.selectedGroup,
    ),
    semanticSignature,
  };
}
