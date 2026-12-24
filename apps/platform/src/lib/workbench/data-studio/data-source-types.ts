export type DataSourceKind = 'metric' | 'object' | 'composite' | 'inline';

export type DataSourceConsumerKind =
  | 'component-slot'
  | 'row-expansion'
  | 'ai-summary'
  | 'detail-view'
  | 'filter-candidates'
  | 'derived-data-source';

export interface DataSourceConsumerRef {
  componentId: string;
  title: string;
  kind?: DataSourceConsumerKind;
  slot?: string;
  viaDataSourceId?: string;
}

export interface DataSourceUsageItem extends DataSourceConsumerRef {
  kind: DataSourceConsumerKind;
}

export interface DataSourceSlotTarget {
  componentId: string;
  slot: string;
}

export interface DataSourceUsageAnalysis {
  dataSourceId: string;
  activeBinding: DataSourceUsageItem | null;
  directConsumers: DataSourceUsageItem[];
  indirectConsumers: DataSourceUsageItem[];
  sharedWith: DataSourceUsageItem[];
  allConsumers: DataSourceUsageItem[];
}

export interface ComponentDataSlotInfo {
  slot: string;
  slotLabel: string;
  dataSourceId: string;
  sharedWith: DataSourceConsumerRef[];
}

export interface DataSourceComputeSummary {
  op: string;
  label: string;
  detail: string;
  sourceId?: string;
}

export interface DataSourceCompositeMember {
  memberKey: string;
  sourceId: string;
  roleLabel: string;
  kind: DataSourceKind;
  kindLabel: string;
  objectType?: string;
  joinKey?: string;
  columnLabels: string[];
  fieldCount: number;
}

export interface DataSourceFieldItem {
  fieldId: string;
  label: string;
  role: 'dimension' | 'measure' | string;
  type: string;
  queryField: string;
  isComputed: boolean;
  originLabel: string;
}

export interface DataSourceFilterItem {
  index: number;
  fieldName: string;
  operator: '=' | '!=' | 'in' | 'not in' | 'like';
  values: string[];
  isParamRef: boolean;
  summary: string;
}

export interface DataSourceSortConfig {
  field: string;
  direction: 'asc' | 'desc';
  limit?: number;
}

export interface DataSourceFormulaItem {
  computeIndex: number;
  op: 'delta' | 'ratio' | 'sumFields';
  opLabel: string;
  outputFieldId: string;
  outputLabel: string;
  leftFieldId: string;
  leftLabel: string;
  rightFieldId: string;
  rightLabel: string;
  expressionText: string;
}

export interface DataSourceFilterLink {
  filterId: string;
  filterLabel: string;
  filterType: string;
  enabled: boolean;
  targetDescription: string;
}

export interface DataSourceSummary {
  id: string;
  kind: DataSourceKind;
  kindLabel: string;
  supportsLimit: boolean;
  compositeMode?: 'pagedJoin' | 'pagedUnion';
  compositeMembers: DataSourceCompositeMember[];
  compositeOrdering?: string;
  compositePageSize?: number;
  /** For metric tables: output_metrics & output_dims; for object tables: object_type & output_fields */
  objectType?: string;
  metrics: string[];
  dimensions: string[];
  objectFields: string[];
  filterConditions: string[];
  filterItems: DataSourceFilterItem[];
  sortConfig: DataSourceSortConfig;
  computeSteps: DataSourceComputeSummary[];
  formulaItems: DataSourceFormulaItem[];
  fields: DataSourceFieldItem[];
  filterLinks: DataSourceFilterLink[];
  consumers: DataSourceConsumerRef[];
}

export const KIND_LABELS: Record<DataSourceKind, string> = {
  metric: '指标表',
  object: '对象表',
  composite: '多表关联',
  inline: '静态数据',
};

export function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function fieldLabelOf(fields: DataSourceFieldItem[], fieldId: string): string {
  return fields.find((item): boolean => item.fieldId === fieldId)?.label ?? fieldId;
}

export function resolveDataSourceKind(
  sourceType: string,
  dsl: Record<string, unknown>,
): DataSourceKind {
  if (sourceType === 'inline') {
    return 'inline';
  }
  if (sourceType === 'pagedJoin' || sourceType === 'pagedUnion') {
    return 'composite';
  }
  return dsl.query_type === 'object' ? 'object' : 'metric';
}
