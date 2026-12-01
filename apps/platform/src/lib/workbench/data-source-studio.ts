import { versionPolicy } from '@metriccanvas/page';
import { walkDocumentComponents } from '@metriccanvas/page/internal';
import {
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './document-edit';

export type DataSourceKind = 'metric' | 'object' | 'composite' | 'inline';

export interface ComponentDataSlotInfo {
  slot: string;
  slotLabel: string;
  dataSourceId: string;
  sharedWith: Array<{ componentId: string; title: string }>;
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
  consumers: Array<{ componentId: string; title: string }>;
}

const SLOT_LABELS: Record<string, string> = {
  main: '主数据',
  compare: '对比数据',
  pinnedTop: '顶部汇总数据',
};

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function componentDisplayTitle(comp: Record<string, unknown>): string {
  const props = asObject(comp.props);
  if (typeof props?.title === 'string' && props.title.trim()) return props.title;
  const identity = asObject(props?.identity);
  if (typeof identity?.title === 'string' && identity.title.trim()) return identity.title;
  return String(comp.id ?? '');
}

function collectConsumers(doc: Record<string, unknown>, dataSourceId: string): Array<{ componentId: string; title: string }> {
  const found: Array<{ componentId: string; title: string }> = [];
  const seen = new Set<string>();
  walkDocumentComponents(doc, (rawComponent) => {
    const comp = asObject(rawComponent);
    const data = asObject(comp?.data);
    if (!comp || !data) return;
    const uses = Object.values(data).some((ref) => ref === dataSourceId || asObject(ref)?.source === dataSourceId);
    const id = String(comp.id ?? '');
    if (uses && id && !seen.has(id)) {
      seen.add(id);
      found.push({ componentId: id, title: componentDisplayTitle(comp) });
    }
  });
  return found;
}

function findComponentById(
  doc: Record<string, unknown>,
  componentId: string,
): Record<string, unknown> | null {
  let found: Record<string, unknown> | null = null;
  walkDocumentComponents(doc, (rawComponent) => {
    const comp = asObject(rawComponent);
    if (!found && comp?.id === componentId) {
      found = comp;
    }
  });
  return found;
}

/** Lists all data slots bound by the selected component, with shared-usage awareness. */
export function componentDataSlots(
  draft: CanvasAuthoringDraft | null,
  locator: ComponentLocator | null,
): ComponentDataSlotInfo[] {
  if (!draft || !locator) return [];
  const doc = draft.pageDocument as Record<string, unknown>;
  const target = findComponentById(doc, locator.componentId);
  const data = asObject(target?.data);
  if (!data) return [];
  const slots: ComponentDataSlotInfo[] = [];
  for (const [slot, ref] of Object.entries(data)) {
    const dsId = typeof ref === 'string' ? ref : typeof asObject(ref)?.source === 'string' ? String(asObject(ref)?.source) : '';
    if (!dsId) continue;
    const sharedWith = collectConsumers(doc, dsId).filter((c) => c.componentId !== locator.componentId);
    slots.push({
      slot,
      slotLabel: SLOT_LABELS[slot] ?? slot,
      dataSourceId: dsId,
      sharedWith,
    });
  }
  return slots;
}

function summarizeJoinStep(raw: Record<string, unknown>): DataSourceComputeSummary {
  const keyItems = Array.isArray(raw.keys) ? raw.keys.map(asObject).filter(Boolean) : [];
  const keys = keyItems.map((k) => `${String(k!.local)} = ${String(k!.foreign)}`).join('、');
  const valItems = Array.isArray(raw.values) ? raw.values.map(asObject).filter(Boolean) : [];
  const outputs = valItems.map((v) => String(v!.output ?? v!.field ?? '')).join('、');
  const sourceId = String(raw.source ?? '');
  return {
    op: 'joinAggregate',
    label: '合并数据',
    detail: `合并「${sourceId}」（对齐：${keys || '按行'}）→ 带入 ${outputs || '列'}`,
    sourceId: sourceId || undefined,
  };
}

function summarizeComputeStep(raw: Record<string, unknown>): DataSourceComputeSummary {
  const op = String(raw.op ?? '');
  if (op === 'joinAggregate') return summarizeJoinStep(raw);
  if (op === 'delta') {
    const left = String(raw.left ?? raw.minuend ?? '');
    const right = String(raw.right ?? raw.subtrahend ?? '');
    return { op, label: '公式列（差值）', detail: `${String(raw.output ?? '')} = ${left} − ${right}` };
  }
  if (op === 'ratio') {
    return { op, label: '公式列（占比）', detail: `${String(raw.output ?? '')} = ${String(raw.numerator ?? '')} ÷ ${String(raw.denominator ?? '')}` };
  }
  return { op, label: '衍生计算', detail: String(raw.output ?? op) };
}

function collectComputedFieldIds(rawCompute: unknown): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(rawCompute)) return ids;
  for (const raw of rawCompute) {
    const step = asObject(raw);
    if (!step) continue;
    if (typeof step.output === 'string' && step.output) ids.add(step.output);
    if (Array.isArray(step.values)) {
      for (const v of step.values) {
        const out = asObject(v)?.output;
        if (typeof out === 'string' && out) ids.add(out);
      }
    }
    if (Array.isArray(step.columns)) {
      for (const c of step.columns) {
        const out = asObject(c)?.output;
        if (typeof out === 'string' && out) ids.add(out);
      }
    }
  }
  return ids;
}

function buildFieldOriginLabel(
  fieldId: string,
  queryField: string,
  isComputed: boolean,
  source: Record<string, unknown> | null,
): string {
  if (isComputed) return '公式计算';
  if (queryField) return queryField;
  if (source?.type === 'pagedJoin') {
    const proj = asObject(asObject(source.projection)?.[fieldId]);
    const member = typeof proj?.member === 'string' ? proj.member : '';
    if (!member) return '系统主键';
    return member === source.domainMember ? '主表字段' : '关联表字段';
  }
  if (source?.type === 'pagedUnion') return '多表合并列';
  return '静态列';
}

function readDataSourceFields(ds: Record<string, unknown>): DataSourceFieldItem[] {
  const fieldsObj = asObject(ds.fields) ?? {};
  const computedIds = collectComputedFieldIds(ds.compute);
  const source = asObject(ds.source);
  return Object.entries(fieldsObj).map(([fieldId, raw]) => {
    const f = asObject(raw) ?? {};
    const hasQueryField = typeof f.queryField === 'string' && f.queryField.trim().length > 0;
    const queryField = hasQueryField ? String(f.queryField).trim() : '';
    const explicitLabel = typeof f.label === 'string' && f.label.trim() ? f.label.trim() : '';
    const isComputed = !hasQueryField && computedIds.has(fieldId);
    return {
      fieldId,
      label: explicitLabel || queryField || fieldId,
      role: String(f.role ?? 'dimension'),
      type: String(f.type ?? 'string'),
      queryField,
      isComputed,
      originLabel: buildFieldOriginLabel(fieldId, queryField, isComputed, source),
    };
  });
}

function normalizeFilterOperator(value: unknown): DataSourceFilterItem['operator'] {
  if (value === '!=' || value === 'in' || value === 'not in' || value === 'like') return value;
  return '=';
}

function readFilterItems(dsl: Record<string, unknown>, isObjectQuery: boolean): DataSourceFilterItem[] {
  const filter = asObject(dsl.filter);
  const rawList = isObjectQuery ? filter?.fields : filter?.dims;
  if (!Array.isArray(rawList)) return [];
  const items: DataSourceFilterItem[] = [];
  rawList.forEach((raw, index) => {
    const item = asObject(raw);
    if (!item) return;
    const fieldName = String(item.dim_name ?? item.field_name ?? item.name ?? '').trim();
    if (!fieldName) return;
    const rawVals = isObjectQuery ? item.value_list : item.dim_value_list;
    const isParamRef = Boolean(asObject(rawVals)?.param);
    const values = Array.isArray(rawVals)
      ? rawVals.map((v) => String(v))
      : !isParamRef && item.value !== undefined
        ? [String(item.value)]
        : [];
    const operator = normalizeFilterOperator(item.operator);
    const summary = isParamRef
      ? `${fieldName}（联动参数）`
      : `${fieldName} ${operator} ${values.join('、')}`;
    items.push({ index, fieldName, operator, values, isParamRef, summary });
  });
  return items;
}

function readSortConfig(dsl: Record<string, unknown>): DataSourceSortConfig {
  const order = asObject(dsl.order);
  const field = typeof order?.order_by_field === 'string' ? order.order_by_field : '';
  const direction = order?.type === 'asc' ? 'asc' : 'desc';
  const limit = typeof order?.limit === 'number' && order.limit > 0 ? order.limit : undefined;
  return { field, direction, limit };
}

function fieldLabelOf(fields: DataSourceFieldItem[], fieldId: string): string {
  return fields.find((item) => item.fieldId === fieldId)?.label ?? fieldId;
}

const FORMULA_META: Record<
  DataSourceFormulaItem['op'],
  { label: string; symbol: string }
> = {
  delta: { label: '差值', symbol: '−' },
  ratio: { label: '占比', symbol: '÷' },
  sumFields: { label: '求和', symbol: '+' },
};

function readFormulaOperands(
  step: Record<string, unknown>,
  op: DataSourceFormulaItem['op'],
): { leftFieldId: string; rightFieldId: string } {
  if (op === 'delta') {
    return { leftFieldId: String(step.minuend ?? ''), rightFieldId: String(step.subtrahend ?? '') };
  }
  if (op === 'ratio') {
    return { leftFieldId: String(step.numerator ?? ''), rightFieldId: String(step.denominator ?? '') };
  }
  const list = Array.isArray(step.fields) ? step.fields : [];
  return { leftFieldId: String(list[0] ?? ''), rightFieldId: String(list[1] ?? '') };
}

function parseFormulaItem(
  raw: unknown,
  computeIndex: number,
  fields: DataSourceFieldItem[],
): DataSourceFormulaItem | null {
  const step = asObject(raw);
  if (!step) return null;
  const op = step.op;
  if (op !== 'delta' && op !== 'ratio' && op !== 'sumFields') return null;
  const outputFieldId = String(step.output ?? '');
  const { leftFieldId, rightFieldId } = readFormulaOperands(step, op);
  const { label: opLabel, symbol } = FORMULA_META[op];
  const leftLabel = fieldLabelOf(fields, leftFieldId);
  const rightLabel = fieldLabelOf(fields, rightFieldId);
  const outputLabel = fieldLabelOf(fields, outputFieldId);
  return {
    computeIndex,
    op,
    opLabel,
    outputFieldId,
    outputLabel,
    leftFieldId,
    leftLabel,
    rightFieldId,
    rightLabel,
    expressionText: `${leftLabel} ${symbol} ${rightLabel}`,
  };
}

function readFormulaItems(
  rawCompute: unknown,
  fields: DataSourceFieldItem[],
): DataSourceFormulaItem[] {
  if (!Array.isArray(rawCompute)) return [];
  const items: DataSourceFormulaItem[] = [];
  rawCompute.forEach((raw, computeIndex) => {
    const parsed = parseFormulaItem(raw, computeIndex, fields);
    if (parsed) items.push(parsed);
  });
  return items;
}

function describeBindingTarget(binding: Record<string, unknown> | null): string {
  if (!binding) return '未绑定';
  if (binding.target === 'time') return '跟随页面时间范围';
  if (typeof binding.queryField === 'string') return `匹配「${binding.queryField}」`;
  if (binding.levelQueryFields) return '按区域层级联动';
  return '已绑定';
}

function readFilterLinks(
  doc: Record<string, unknown>,
  bindings: Record<string, unknown>,
): DataSourceFilterLink[] {
  const pageFilters = Array.isArray(doc.filters) ? doc.filters.map(asObject).filter(Boolean) : [];
  return pageFilters.map((pf) => {
    const fid = String(pf!.id ?? '');
    const binding = asObject(bindings[fid]);
    return {
      filterId: fid,
      filterLabel: typeof pf!.label === 'string' && pf!.label.trim() ? pf!.label : fid,
      filterType: String(pf!.type ?? ''),
      enabled: Boolean(binding),
      targetDescription: describeBindingTarget(binding),
    };
  });
}

const KIND_LABELS: Record<DataSourceKind, string> = {
  metric: '指标表',
  object: '对象表',
  composite: '多表关联',
  inline: '静态数据',
};

function resolveDataSourceKind(sourceType: string, dsl: Record<string, unknown>): DataSourceKind {
  if (sourceType === 'inline') return 'inline';
  if (sourceType === 'pagedJoin' || sourceType === 'pagedUnion') return 'composite';
  return dsl.query_type === 'object' ? 'object' : 'metric';
}

function readCompositeMemberColumns(
  source: Record<string, unknown>,
  memberKey: string,
  memberObj: Record<string, unknown>,
  fields: DataSourceFieldItem[],
): string[] {
  const labelOf = (fid: string) => fields.find((f) => f.fieldId === fid)?.label ?? fid;
  if (source.type === 'pagedJoin') {
    const proj = asObject(source.projection) ?? {};
    return Object.entries(proj)
      .filter(([, raw]) => asObject(raw)?.member === memberKey)
      .map(([fid]) => labelOf(fid));
  }
  const memberProj = asObject(memberObj.projection) ?? {};
  return Object.keys(memberProj).map(labelOf);
}

function readCompositeMembers(
  doc: Record<string, unknown>,
  source: Record<string, unknown>,
  fields: DataSourceFieldItem[],
): DataSourceCompositeMember[] {
  if (source.type !== 'pagedJoin' && source.type !== 'pagedUnion') return [];
  const membersObj = asObject(source.members) ?? {};
  const allSources = asObject(doc.dataSources) ?? {};
  return Object.entries(membersObj).map(([memberKey, rawMember]) => {
    const m = asObject(rawMember) ?? {};
    const sourceId = String(m.source ?? '');
    const childDs = asObject(allSources[sourceId]);
    const childSource = asObject(childDs?.source);
    const childDslList = Array.isArray(asObject(asObject(childSource?.query)?.body)?.dsl_list)
      ? (asObject(asObject(childSource?.query)?.body)?.dsl_list as unknown[])
      : [];
    const childDsl = asObject(childDslList[0]) ?? {};
    const childKind = resolveDataSourceKind(String(childSource?.type ?? 'inline'), childDsl);
    const keyObj = asObject(m.key);
    const joinKey = typeof keyObj?.queryField === 'string' ? keyObj.queryField : undefined;
    const roleLabel =
      source.type === 'pagedJoin'
        ? memberKey === source.domainMember
          ? '主表'
          : '关联表'
        : '合并来源';
    const columnLabels = readCompositeMemberColumns(source, memberKey, m, fields);
    return {
      memberKey,
      sourceId,
      roleLabel,
      kind: childKind,
      kindLabel: KIND_LABELS[childKind],
      objectType: childKind === 'object' ? String(childDsl.object_type ?? '') : undefined,
      joinKey,
      columnLabels,
      fieldCount: Object.keys(asObject(childDs?.fields) ?? {}).length,
    };
  });
}

function readCompositeOrderingText(
  source: Record<string, unknown>,
  fields: DataSourceFieldItem[],
): string | undefined {
  const ordering = asObject(source.ordering);
  const first = Array.isArray(ordering?.default) ? asObject(ordering.default[0]) : null;
  if (!first || typeof first.field !== 'string') return undefined;
  const label = fieldLabelOf(fields, first.field);
  const dir = first.direction === 'asc' ? '从低到高' : '从高到低';
  return `${label}（${dir}）`;
}

function collectCompositeFilterBindings(
  doc: Record<string, unknown>,
  members: DataSourceCompositeMember[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  const allSources = asObject(doc.dataSources) ?? {};
  for (const member of members) {
    const childDs = asObject(allSources[member.sourceId]);
    const childBindings = asObject(asObject(asObject(childDs?.source)?.query)?.filterBindings) ?? {};
    for (const [fid, binding] of Object.entries(childBindings)) {
      if (!(fid in merged)) merged[fid] = binding;
    }
  }
  return merged;
}

function extractFirstDsl(source: Record<string, unknown>): Record<string, unknown> {
  const query = asObject(source.query);
  const dslList = Array.isArray(asObject(query?.body)?.dsl_list)
    ? (asObject(query?.body)?.dsl_list as unknown[])
    : [];
  return asObject(dslList[0]) ?? {};
}

function buildCompositeMetadata(
  doc: Record<string, unknown>,
  source: Record<string, unknown>,
  sourceType: string,
  fields: DataSourceFieldItem[],
) {
  const compositeMembers = readCompositeMembers(doc, source, fields);
  const pageSize = asObject(source.pagination)?.pageSize;
  return {
    compositeMode: (sourceType === 'pagedUnion' ? 'pagedUnion' : 'pagedJoin') as 'pagedJoin' | 'pagedUnion',
    compositeMembers,
    compositeOrdering: readCompositeOrderingText(source, fields),
    compositePageSize: typeof pageSize === 'number' ? pageSize : undefined,
    effectiveBindings: collectCompositeFilterBindings(doc, compositeMembers),
  };
}

function buildQuerySummaryFields(kind: DataSourceKind, dsl: Record<string, unknown>) {
  const isQuery = kind === 'metric' || kind === 'object';
  const filterItems = isQuery ? readFilterItems(dsl, kind === 'object') : [];
  return {
    isQuery,
    objectType: kind === 'object' ? String(dsl.object_type ?? '') : undefined,
    metrics: kind === 'metric' ? readStringArray(dsl.output_metrics) : [],
    dimensions: kind === 'metric' ? readStringArray(dsl.output_dims) : [],
    objectFields: kind === 'object' ? readStringArray(dsl.output_fields) : [],
    filterItems,
    filterConditions: filterItems.map((item) => item.summary),
  };
}

/** Inspects a dataSource cleanly, distinguishing metric, object, composite (pagedJoin/pagedUnion), and inline sources. */
export function inspectDataSource(doc: Record<string, unknown>, dataSourceId: string): DataSourceSummary | null {
  const ds = asObject(asObject(doc.dataSources)?.[dataSourceId]);
  if (!ds) return null;
  const source = asObject(ds.source) ?? {};
  const sourceType = String(source.type ?? 'inline');
  const dsl = extractFirstDsl(source);
  const kind = resolveDataSourceKind(sourceType, dsl);
  const fields = readDataSourceFields(ds);
  const queryPart = buildQuerySummaryFields(kind, dsl);
  const composite = kind === 'composite' ? buildCompositeMetadata(doc, source, sourceType, fields) : null;
  const computeSteps = Array.isArray(ds.compute)
    ? ds.compute.map(asObject).filter((item): item is Record<string, unknown> => item !== null).map(summarizeComputeStep)
    : [];
  const bindings = composite?.effectiveBindings ?? asObject(asObject(source.query)?.filterBindings) ?? {};

  return {
    id: dataSourceId,
    kind,
    kindLabel: sourceType === 'pagedUnion' ? '多表合并' : KIND_LABELS[kind],
    supportsLimit: queryPart.isQuery && source.resultScope !== 'complete',
    compositeMode: composite?.compositeMode,
    compositeMembers: composite?.compositeMembers ?? [],
    compositeOrdering: composite?.compositeOrdering,
    compositePageSize: composite?.compositePageSize,
    objectType: queryPart.objectType,
    metrics: queryPart.metrics,
    dimensions: queryPart.dimensions,
    objectFields: queryPart.objectFields,
    filterConditions: queryPart.filterConditions,
    filterItems: queryPart.filterItems,
    sortConfig: readSortConfig(dsl),
    computeSteps,
    formulaItems: readFormulaItems(ds.compute, fields),
    fields,
    filterLinks: readFilterLinks(doc, bindings),
    consumers: collectConsumers(doc, dataSourceId),
  };
}

/** Clones a shared dataSource cleanly so edits only affect the currently selected component. */
export function detachDataSourceForComponent(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  slot: string,
): { result: DocumentEditResult; newDataSourceId?: string } {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const dataSources = asObject(next.dataSources);
  if (!dataSources) return { result: { ok: false, message: '页面缺少数据源定义。' } };

  const target = findComponentById(next, locator.componentId);
  const data = asObject(target?.data);
  const oldRef = data?.[slot];
  const oldId = typeof oldRef === 'string' ? oldRef : typeof asObject(oldRef)?.source === 'string' ? String(asObject(oldRef)?.source) : '';
  if (!oldId || !dataSources[oldId]) {
    return { result: { ok: false, message: '未找到要拆分的原数据源。' } };
  }

  let candidate = `${oldId}-${locator.componentId}`.replace(/[^a-zA-Z0-9_-]/g, '-');
  let suffix = 2;
  while (dataSources[candidate]) {
    candidate = `${oldId}-${locator.componentId}-${suffix++}`.replace(/[^a-zA-Z0-9_-]/g, '-');
  }
  dataSources[candidate] = JSON.parse(JSON.stringify(dataSources[oldId]));
  if (typeof oldRef === 'string') {
    data![slot] = candidate;
  } else {
    const obj = asObject(oldRef);
    if (obj) obj.source = candidate;
  }
  next.schemaVersion = versionPolicy.current;
  return { result: projectCanvasDraft(next), newDataSourceId: candidate };
}

/** Toggles a page filter binding on a query dataSource while keeping the document minimal/clean. */
export function toggleDataSourceFilterBinding(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  filterId: string,
  enabled: boolean,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const ds = asObject(asObject(next.dataSources)?.[dataSourceId]);
  const query = asObject(asObject(ds?.source)?.query);
  if (!query) return { ok: false, message: '仅动态查询支持筛选联动。' };

  const bindings = asObject(query.filterBindings) ?? {};
  if (!enabled) {
    delete bindings[filterId];
    if (Object.keys(bindings).length === 0) delete query.filterBindings;
    else query.filterBindings = bindings;
    return projectCanvasDraft(next);
  }

  const pageFilters = Array.isArray(next.filters) ? next.filters.map(asObject) : [];
  const pf = pageFilters.find((item) => item?.id === filterId);
  if (!pf) return { ok: false, message: '未找到对应页面筛选器。' };
  const isTime = ['timePoint', 'timeRange', 'period'].includes(String(pf.type));
  bindings[filterId] = isTime
    ? { target: 'time' }
    : { target: 'dimension', queryField: String(pf.label ?? filterId) };
  query.filterBindings = bindings;
  return projectCanvasDraft(next);
}

/** Renames the display label of a field in `dataSources[id].fields` cleanly. */
export function renameDataSourceFieldLabel(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  fieldId: string,
  label: string,
): DocumentEditResult {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const fields = asObject(asObject(asObject(next.dataSources)?.[dataSourceId])?.fields);
  const field = asObject(fields?.[fieldId]);
  if (!field) return { ok: false, message: '未找到目标列。' };
  const trimmed = label.trim();
  if (!trimmed) delete field.label;
  else field.label = trimmed;
  return projectCanvasDraft(next);
}
