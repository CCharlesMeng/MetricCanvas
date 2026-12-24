import type { Component, ComponentType } from '../../page-bridge';

type NonNeverKeys<T> = {
  [K in keyof T]-?: Exclude<T[K], undefined> extends never ? never : K;
}[keyof T];

type KeysOfUnion<T> = T extends unknown ? NonNeverKeys<T> : never;

export type ComponentPropsKeys<T extends ComponentType> = Extract<
  KeysOfUnion<Extract<Component, { type: T }>['props']>,
  string
>;

export type CollectionEditorId =
  | 'table-columns'
  | 'chart-series'
  | 'metric-rows'
  | 'metric-secondary-rows'
  | 'tab-items'
  | 'composite-components'
  | 'ioc-header-components'
  | 'key-value-items'
  | 'category-breakdown-columns';

export type CustomEditorId =
  | 'component-title'
  | 'ioc-header-identity'
  | 'ioc-header-presentation'
  | 'ioc-header-filters'
  | 'ioc-header-style'
  | 'report-header-filters'
  | 'report-header-exports'
  | 'report-header-tags'
  | 'table-pinned-top'
  | 'table-row-condition'
  | 'chart-value-source';

export type HiddenFieldReason = 'compat-legacy' | 'protocol-internal' | 'parent-managed';

export type FieldBinding =
  | { readonly kind: 'compiled'; readonly tab: 'style' | 'data' }
  | {
      readonly kind: 'collection';
      readonly tab: 'style' | 'data';
      readonly editorId: CollectionEditorId;
    }
  | {
      readonly kind: 'custom';
      readonly tab: 'style' | 'data' | 'header';
      readonly editorId: CustomEditorId;
      readonly mutationId: string;
    }
  | { readonly kind: 'protected' }
  | { readonly kind: 'hidden'; readonly reason: HiddenFieldReason };

export type ComponentFieldLedger = {
  readonly [K in ComponentType]: Readonly<Record<ComponentPropsKeys<K>, FieldBinding>>;
};

export interface ComponentLedgerCoverage {
  readonly type: ComponentType;
  readonly total: number;
  readonly compiled: number;
  readonly collection: number;
  readonly custom: number;
  readonly protected: number;
  readonly hidden: number;
  readonly editable: number;
}

const STYLE: FieldBinding = { kind: 'compiled', tab: 'style' };
const DATA: FieldBinding = { kind: 'compiled', tab: 'data' };
const PROTECTED: FieldBinding = { kind: 'protected' };
const HIDDEN_INTERNAL: FieldBinding = { kind: 'hidden', reason: 'protocol-internal' };
const HIDDEN_LEGACY: FieldBinding = { kind: 'hidden', reason: 'compat-legacy' };
const HIDDEN_PARENT: FieldBinding = { kind: 'hidden', reason: 'parent-managed' };

const TITLE: FieldBinding = {
  kind: 'custom',
  tab: 'header',
  editorId: 'component-title',
  mutationId: 'editComponent',
};

const CHART_VALUE_SOURCE: FieldBinding = {
  kind: 'custom',
  tab: 'data',
  editorId: 'chart-value-source',
  mutationId: 'editProperty',
};

const collection = (
  tab: 'style' | 'data',
  editorId: CollectionEditorId,
): Extract<FieldBinding, { kind: 'collection' }> => ({
  kind: 'collection',
  tab,
  editorId,
});

const custom = (
  tab: 'style' | 'data' | 'header',
  editorId: CustomEditorId,
  mutationId: string,
): Extract<FieldBinding, { kind: 'custom' }> => ({
  kind: 'custom',
  tab,
  editorId,
  mutationId,
});

/**
 * 20 类组件 × 203 个属性的编译期穷尽归属账本（ADR-0134）。
 * 任意组件在 `@metriccanvas/page` 中增删改字段时，本表在 `pnpm --filter platform check` 期立即报错，
 * 彻底取代跨组件全局黑名单，确保每个字段显式落入五态之一。
 */
export const COMPONENT_FIELD_LEDGER: ComponentFieldLedger = {
  reportHeader: {
    title: TITLE,
    filterIds: custom('data', 'report-header-filters', 'editProperty'),
    exportButtons: custom('style', 'report-header-exports', 'editProperty'),
    pdfExport: custom('style', 'report-header-exports', 'editProperty'),
    pngExport: custom('style', 'report-header-exports', 'editProperty'),
    subtitle: STYLE,
    subtitleFormat: HIDDEN_INTERNAL,
    generatedBy: STYLE,
    badge: STYLE,
    asOf: PROTECTED,
    tags: custom('style', 'report-header-tags', 'editProperty'),
    variant: STYLE,
    decoration: HIDDEN_INTERNAL,
  },
  metricCard: {
    title: TITLE,
    tipCode: STYLE,
    definition: STYLE,
    variant: STYLE,
    secondaryTitle: STYLE,
    rows: collection('data', 'metric-rows'),
    secondaryRows: collection('data', 'metric-secondary-rows'),
    panelLayout: STYLE,
    showTrendArrows: STYLE,
    progress: PROTECTED,
    actions: PROTECTED,
  },
  barChart: {
    title: TITLE,
    emptyBehavior: DATA,
    echartsOption: PROTECTED,
    variant: STYLE,
    categoryField: DATA,
    seriesField: PROTECTED,
    order: PROTECTED,
    series: collection('data', 'chart-series'),
    stacked: STYLE,
    rounded: STYLE,
    showSegmentLabels: STYLE,
    showStackTotalLabels: STYLE,
    horizontal: STYLE,
    dualAxis: STYLE,
    categoryLabels: PROTECTED,
    showValueLabels: STYLE,
    actions: PROTECTED,
  },
  lineChart: {
    title: TITLE,
    emptyBehavior: DATA,
    echartsOption: PROTECTED,
    xField: DATA,
    seriesField: PROTECTED,
    series: collection('data', 'chart-series'),
    smooth: STYLE,
    areaGradient: STYLE,
    stacked: STYLE,
    dualAxis: STYLE,
    showPointLabels: STYLE,
    categoryLabels: PROTECTED,
    showValueLabels: STYLE,
    hideYAxis: STYLE,
    actions: PROTECTED,
  },
  pieChart: {
    valueField: CHART_VALUE_SOURCE,
    sort: STYLE,
    categoryOrder: PROTECTED,
    legend: PROTECTED,
    title: TITLE,
    emptyBehavior: DATA,
    echartsOption: PROTECTED,
    variant: STYLE,
    categoryField: DATA,
    ring: STYLE,
    labelLine: STYLE,
    actions: PROTECTED,
    value: CHART_VALUE_SOURCE,
    format: CHART_VALUE_SOURCE,
    unit: CHART_VALUE_SOURCE,
    currency: CHART_VALUE_SOURCE,
    missingText: HIDDEN_PARENT,
  },
  table: {
    defaultSort: PROTECTED,
    rowVisibleWhen: custom('style', 'table-row-condition', 'editProperty'),
    title: TITLE,
    subtitle: STYLE,
    height: STYLE,
    expand: STYLE,
    toolbar: PROTECTED,
    variant: STYLE,
    bottomFade: STYLE,
    compoundCellLayout: HIDDEN_INTERNAL,
    rowNumber: PROTECTED,
    pinnedTop: custom('style', 'table-pinned-top', 'editProperty'),
    rowKey: HIDDEN_INTERNAL,
    rowKindField: HIDDEN_INTERNAL,
    mergeBy: HIDDEN_INTERNAL,
    fit: STYLE,
    columns: collection('data', 'table-columns'),
    pagination: PROTECTED,
    rowExpansion: PROTECTED,
    actions: PROTECTED,
  },
  mapChart: {
    valueField: CHART_VALUE_SOURCE,
    title: TITLE,
    emptyBehavior: DATA,
    variant: STYLE,
    nameField: DATA,
    map: STYLE,
    scatter: STYLE,
    nameMap: PROTECTED,
    hierarchyFilter: HIDDEN_INTERNAL,
    levelField: PROTECTED,
    parentField: PROTECTED,
    codeField: PROTECTED,
    levelMaps: PROTECTED,
    legend: PROTECTED,
    tooltipFields: PROTECTED,
    tooltipRows: PROTECTED,
    pointLabel: STYLE,
    pinnedSummary: PROTECTED,
    actions: PROTECTED,
    value: CHART_VALUE_SOURCE,
    format: CHART_VALUE_SOURCE,
    unit: CHART_VALUE_SOURCE,
    currency: CHART_VALUE_SOURCE,
    missingText: HIDDEN_PARENT,
  },
  gauge: {
    valueField: CHART_VALUE_SOURCE,
    title: TITLE,
    variant: STYLE,
    emptyBehavior: DATA,
    min: STYLE,
    max: STYLE,
    unit: CHART_VALUE_SOURCE,
    label: STYLE,
    actions: PROTECTED,
    value: CHART_VALUE_SOURCE,
    format: CHART_VALUE_SOURCE,
    currency: CHART_VALUE_SOURCE,
    missingText: HIDDEN_PARENT,
  },
  tabContainer: {
    title: TITLE,
    contentLayout: HIDDEN_INTERNAL,
    variant: STYLE,
    defaultTab: STYLE,
    initialTabUrlParam: STYLE,
    tabs: collection('style', 'tab-items'),
  },
  compositeCard: {
    title: TITLE,
    titleIcon: STYLE,
    variant: STYLE,
    filterLayout: HIDDEN_INTERNAL,
    dividers: STYLE,
    components: collection('style', 'composite-components'),
  },
  rankingCard: {
    title: TITLE,
    nameField: DATA,
    valueField: DATA,
    changeField: DATA,
    actions: PROTECTED,
  },
  rankingDetailCard: {
    title: TITLE,
    variant: STYLE,
    metricLabel: STYLE,
    tone: STYLE,
    nameField: DATA,
    valueField: DATA,
    changeField: DATA,
    badgeFields: PROTECTED,
    descriptionField: DATA,
    semanticDescriptionField: PROTECTED,
    details: PROTECTED,
  },
  keyValuePanel: {
    title: TITLE,
    titleIcon: STYLE,
    variant: STYLE,
    columns: STYLE,
    items: collection('data', 'key-value-items'),
  },
  categoryBreakdown: {
    title: TITLE,
    variant: STYLE,
    categoryField: DATA,
    categoryLabel: PROTECTED,
    columns: collection('data', 'category-breakdown-columns'),
    swatches: STYLE,
  },
  fieldText: {
    title: TITLE,
    field: DATA,
    variant: STYLE,
  },
  text: {
    title: TITLE,
    body: STYLE,
    parts: PROTECTED,
    bodyFormat: HIDDEN_INTERNAL,
    variant: STYLE,
    maxWidth: STYLE,
    links: PROTECTED,
  },
  aiSummary: {
    title: TITLE,
    variant: STYLE,
    mode: HIDDEN_LEGACY,
    body: STYLE,
    initial: HIDDEN_LEGACY,
    promptTemplate: STYLE,
    scope: HIDDEN_INTERNAL,
    relatedDataSources: PROTECTED,
    relatedDataSource: HIDDEN_LEGACY,
    relatedSections: PROTECTED,
    relatedData: HIDDEN_LEGACY,
  },
  button: {
    label: STYLE,
    action: PROTECTED,
  },
  filterGroup: {
    filterId: STYLE,
    display: STYLE,
    align: STYLE,
    options: PROTECTED,
  },
  iocHeader: {
    identity: custom('header', 'ioc-header-identity', 'editIocHeader'),
    back: custom('style', 'ioc-header-style', 'editIocHeader'),
    readOnly: custom('style', 'ioc-header-style', 'editIocHeader'),
    note: custom('style', 'ioc-header-style', 'editIocHeader'),
    filterIds: custom('data', 'ioc-header-filters', 'editIocHeader'),
    components: collection('data', 'ioc-header-components'),
    filterRows: PROTECTED,
    presentation: custom('style', 'ioc-header-presentation', 'editIocHeader'),
  },
};

export function isComponentType(type: string): type is ComponentType {
  return Object.hasOwn(COMPONENT_FIELD_LEDGER, type);
}

export function fieldLedgerOf(type: string): Readonly<Record<string, FieldBinding>> | null {
  if (!isComponentType(type)) {
    return null;
  }
  return COMPONENT_FIELD_LEDGER[type];
}

export function fieldBindingOf(type: string, key: string): FieldBinding | null {
  const ledger = fieldLedgerOf(type);
  if (!ledger || !Object.hasOwn(ledger, key)) {
    return null;
  }
  return ledger[key];
}

function countBindings(
  type: ComponentType,
  ledger: Readonly<Record<string, FieldBinding>>,
): ComponentLedgerCoverage {
  const counts = {
    compiled: 0,
    collection: 0,
    custom: 0,
    protected: 0,
    hidden: 0,
  };
  const values = Object.values(ledger);
  for (const binding of values) {
    counts[binding.kind] += 1;
  }
  return {
    type,
    total: values.length,
    ...counts,
    editable: counts.compiled + counts.collection + counts.custom,
  };
}

/** 汇总全部 20 类组件的五态字段计数，供覆盖率单向棘轮与单测直接消费。 */
export function summarizeLedgerCoverage(): Record<ComponentType, ComponentLedgerCoverage> {
  const summary = {} as Record<ComponentType, ComponentLedgerCoverage>;
  for (const type of Object.keys(COMPONENT_FIELD_LEDGER) as ComponentType[]) {
    summary[type] = countBindings(type, COMPONENT_FIELD_LEDGER[type]);
  }
  return summary;
}
