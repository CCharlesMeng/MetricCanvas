import { versionPolicy } from '@metriccanvas/page';
import { walkDocumentComponents } from '@metriccanvas/page/internal';
import {
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './document-edit';

export type DataSourceKind = 'metric' | 'object' | 'inline';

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
}

export interface DataSourceFieldItem {
  fieldId: string;
  label: string;
  role: 'dimension' | 'measure' | string;
  type: string;
  queryField: string;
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
  /** For metric tables: output_metrics & output_dims; for object tables: object_type & output_fields */
  objectType?: string;
  metrics: string[];
  dimensions: string[];
  objectFields: string[];
  filterConditions: string[];
  computeSteps: DataSourceComputeSummary[];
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
  return {
    op: 'joinAggregate',
    label: '合并数据',
    detail: `合并「${String(raw.source ?? '')}」（对齐：${keys || '按行'}）→ 带入 ${outputs || '列'}`,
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

function readDataSourceFields(ds: Record<string, unknown>): DataSourceFieldItem[] {
  const fieldsObj = asObject(ds.fields) ?? {};
  return Object.entries(fieldsObj).map(([fieldId, raw]) => {
    const f = asObject(raw) ?? {};
    return {
      fieldId,
      label: typeof f.label === 'string' && f.label.trim() ? f.label : fieldId,
      role: String(f.role ?? 'dimension'),
      type: String(f.type ?? 'string'),
      queryField: String(f.queryField ?? fieldId),
    };
  });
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
  inline: '静态数据',
};

function resolveDataSourceKind(sourceType: string, dsl: Record<string, unknown>): DataSourceKind {
  if (sourceType === 'inline') return 'inline';
  return dsl.query_type === 'object' ? 'object' : 'metric';
}

function summarizeFilterConditions(dsl: Record<string, unknown>, isObjectQuery: boolean): string[] {
  const filter = asObject(dsl.filter);
  if (!filter) return [];
  const list = isObjectQuery ? filter.fields : filter.dims;
  if (!Array.isArray(list)) return [];
  return list
    .map(asObject)
    .filter((item): item is Record<string, unknown> => item !== null)
    .map((item) => {
      const name = String(item.dim_name ?? item.field_name ?? item.name ?? '');
      const op = String(item.operator ?? '=');
      const vals = Array.isArray(item.dim_value_list)
        ? item.dim_value_list.join('、')
        : Array.isArray(item.value_list)
          ? item.value_list.join('、')
          : String(item.value ?? '');
      return name ? `${name} ${op} ${vals}` : '';
    })
    .filter(Boolean);
}

/** Inspects a dataSource cleanly, distinguishing metric tables vs object tables (no per-source time granularity). */
export function inspectDataSource(doc: Record<string, unknown>, dataSourceId: string): DataSourceSummary | null {
  const ds = asObject(asObject(doc.dataSources)?.[dataSourceId]);
  if (!ds) return null;
  const source = asObject(ds.source);
  const query = asObject(source?.query);
  const dslList = Array.isArray(asObject(query?.body)?.dsl_list) ? (asObject(query?.body)?.dsl_list as unknown[]) : [];
  const dsl = asObject(dslList[0]) ?? {};
  const kind = resolveDataSourceKind(String(source?.type ?? 'inline'), dsl);
  const computeSteps = Array.isArray(ds.compute)
    ? ds.compute.map(asObject).filter((item): item is Record<string, unknown> => item !== null).map(summarizeComputeStep)
    : [];

  return {
    id: dataSourceId,
    kind,
    kindLabel: KIND_LABELS[kind],
    objectType: kind === 'object' ? String(dsl.object_type ?? '') : undefined,
    metrics: kind === 'metric' ? readStringArray(dsl.output_metrics) : [],
    dimensions: kind === 'metric' ? readStringArray(dsl.output_dims) : [],
    objectFields: kind === 'object' ? readStringArray(dsl.output_fields) : [],
    filterConditions: summarizeFilterConditions(dsl, kind === 'object'),
    computeSteps,
    fields: readDataSourceFields(ds),
    filterLinks: readFilterLinks(doc, asObject(query?.filterBindings) ?? {}),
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
