import { walkDocumentComponents } from '../../page-bridge';
import type { DataContextFieldCandidate } from '../../integration/contract';
import {
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type DocumentEditResult,
} from '../editing/document-edit';

export type FormulaOp = 'delta' | 'ratio' | 'sumFields';

export interface FilterConditionEdit {
  fieldName: string;
  operator: '=' | '!=' | 'in' | 'not in' | 'like';
  values: string[];
}

export interface SortConfigEdit {
  field?: string;
  direction?: 'asc' | 'desc';
  limit?: number | null;
}

export interface FormulaColumnInput {
  op: FormulaOp;
  leftFieldId: string;
  rightFieldId: string;
  label: string;
  format?: 'percent' | 'points' | 'number' | 'integer';
}

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function cloneDocument(draft: CanvasAuthoringDraft): Record<string, unknown> {
  return JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
}

function resolveEditableDsl(
  doc: Record<string, unknown>,
  dataSourceId: string,
): { ds: Record<string, unknown>; dsl: Record<string, unknown>; isObject: boolean } | null {
  const ds = asObject(asObject(doc.dataSources)?.[dataSourceId]);
  const query = asObject(asObject(ds?.source)?.query);
  const dslList = Array.isArray(asObject(query?.body)?.dsl_list)
    ? (asObject(query?.body)?.dsl_list as unknown[])
    : [];
  const dsl = asObject(dslList[0]);
  if (!ds || !dsl) {
    return null;
  }
  return { ds, dsl, isObject: dsl.query_type === 'object' };
}

function generateFieldId(fields: Record<string, unknown>, seed: string, prefix: string): string {
  const ascii = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = ascii || prefix;
  if (!Object.hasOwn(fields, base)) {
    return base;
  }
  let index = 2;
  while (Object.hasOwn(fields, `${base}-${index}`)) {
    index += 1;
  }
  return `${base}-${index}`;
}

function findFieldIdByQueryField(
  fields: Record<string, unknown>,
  queryField: string,
): string | null {
  for (const [fieldId, raw] of Object.entries(fields)) {
    const def = asObject(raw);
    if (def?.queryField === queryField) {
      return fieldId;
    }
  }
  return null;
}

function computeReferencesField(compute: unknown[], fieldId: string, ignoreIndex = -1): boolean {
  for (let i = 0; i < compute.length; i += 1) {
    if (i === ignoreIndex) {
      continue;
    }
    const step = asObject(compute[i]);
    if (!step) {
      continue;
    }
    const directKeys = [
      step.minuend,
      step.subtrahend,
      step.numerator,
      step.denominator,
      step.groupBy,
      step.categoryField,
      step.valueField,
      step.timeField,
      step.beginning,
      step.ending,
      step.periods,
    ];
    if (directKeys.includes(fieldId)) {
      return true;
    }
    if (Array.isArray(step.fields) && step.fields.includes(fieldId)) {
      return true;
    }
    if (Array.isArray(step.measures) && step.measures.includes(fieldId)) {
      return true;
    }
    if (
      Array.isArray(step.keys) &&
      step.keys.some((k: unknown): boolean => asObject(k)?.local === fieldId)
    ) {
      return true;
    }
  }
  return false;
}

function valueContainsFieldId(value: unknown, fieldId: string): boolean {
  if (value === fieldId) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item: unknown): boolean => valueContainsFieldId(item, fieldId));
  }
  const obj = asObject(value);
  if (!obj) {
    return false;
  }
  return Object.values(obj).some((item): boolean => valueContainsFieldId(item, fieldId));
}

function componentsReferenceField(
  doc: Record<string, unknown>,
  dataSourceId: string,
  fieldId: string,
): string | null {
  let blocker: string | null = null;
  walkDocumentComponents(doc, (raw): void => {
    if (blocker) {
      return;
    }
    const comp = asObject(raw);
    const data = asObject(comp?.data);
    if (!comp || !data) {
      return;
    }
    const bound = Object.values(data).some(
      (ref): boolean => ref === dataSourceId || asObject(ref)?.source === dataSourceId,
    );
    if (!bound) {
      return;
    }
    if (valueContainsFieldId(comp.props, fieldId)) {
      const props = asObject(comp.props);
      blocker =
        typeof props?.title === 'string' && props.title.trim()
          ? props.title
          : String(comp.id ?? '');
    }
  });
  return blocker;
}

function checkFieldRemovalGuard(
  doc: Record<string, unknown>,
  ds: Record<string, unknown>,
  dataSourceId: string,
  {
    fieldId,
    displayName,
    ignoreComputeIndex = -1,
  }: {
    fieldId: string;
    displayName: string;
    ignoreComputeIndex?: number;
  },
): string | null {
  const compute = Array.isArray(ds.compute) ? ds.compute : [];
  if (computeReferencesField(compute, fieldId, ignoreComputeIndex)) {
    return `「${displayName}」正被公式列或关联计算使用，请先移除对应计算步骤。`;
  }
  const compTitle = componentsReferenceField(doc, dataSourceId, fieldId);
  if (compTitle) {
    return `「${displayName}」正被「${compTitle}」展示，请先在模块设置中取消该列引用。`;
  }
  return null;
}

function clearOrderIfRemoved(dsl: Record<string, unknown>, removedQueryField: string): void {
  const order = asObject(dsl.order);
  if (order && order.order_by_field === removedQueryField) {
    delete order.order_by_field;
    delete order.type;
  }
}

function validMoneyCurrency(value: unknown): 'CNY' | 'USD' | null {
  return value === 'CNY' || value === 'USD' ? value : null;
}

function buildFieldContractFromCandidate(
  candidate: DataContextFieldCandidate,
  queryField: string,
  fieldType: NonNullable<DataContextFieldCandidate['type']>,
  fallbackRole: 'dimension' | 'measure',
): { ok: true; field: Record<string, unknown> } | { ok: false; message: string } {
  const currency = fieldType === 'money' ? validMoneyCurrency(candidate.currency) : null;
  if (fieldType === 'money' && !currency) {
    return { ok: false, message: '货币金额字段必须显式声明币种（CNY 或 USD）。' };
  }
  const trimmedLabel = candidate.label?.trim() ?? '';
  return {
    ok: true,
    field: {
      type: fieldType,
      role: fieldType === 'money' ? 'measure' : fallbackRole,
      nullable: true,
      queryField,
      label: trimmedLabel.length > 0 ? trimmedLabel : queryField,
      ...(currency ? { currency } : {}),
      ...(candidate.defaultFormat ? { defaultFormat: candidate.defaultFormat } : {}),
    },
  };
}

/** Adds a metric to a metric table dataSource and declares its minimal field contract. */
export function addMetricToDataSource(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  candidate: DataContextFieldCandidate,
): DocumentEditResult {
  const queryField = candidate.queryField.trim();
  if (!queryField) {
    return { ok: false, message: '请输入指标名称。' };
  }
  const built = buildFieldContractFromCandidate(
    candidate,
    queryField,
    candidate.type === 'money' ? 'money' : 'number',
    'measure',
  );
  if (!built.ok) {
    return built;
  }
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx || ctx.isObject) {
    return { ok: false, message: '仅指标表支持添加统计指标。' };
  }

  const metrics = Array.isArray(ctx.dsl.output_metrics) ? [...ctx.dsl.output_metrics] : [];
  if (metrics.includes(queryField)) {
    return { ok: false, message: `指标「${queryField}」已在列表中。` };
  }
  metrics.push(queryField);
  ctx.dsl.output_metrics = metrics;

  const fields = asObject(ctx.ds.fields) ?? {};
  const fieldId = generateFieldId(fields, queryField, 'metric');
  fields[fieldId] = built.field;
  ctx.ds.fields = fields;
  return projectCanvasDraft(next);
}

/** Removes a metric from a metric table and cleans up its field definition & sort reference. */
export function removeMetricFromDataSource(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  queryField: string,
): DocumentEditResult {
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx || ctx.isObject) {
    return { ok: false, message: '仅指标表支持移除统计指标。' };
  }

  const metrics = Array.isArray(ctx.dsl.output_metrics) ? [...ctx.dsl.output_metrics] : [];
  if (metrics.length <= 1) {
    return { ok: false, message: '至少需要保留一个统计指标。' };
  }
  const idx = metrics.indexOf(queryField);
  if (idx === -1) {
    return { ok: false, message: `未找到指标「${queryField}」。` };
  }

  const fields = asObject(ctx.ds.fields) ?? {};
  const fieldId = findFieldIdByQueryField(fields, queryField);
  if (fieldId) {
    const blocked = checkFieldRemovalGuard(next, ctx.ds, dataSourceId, {
      fieldId,
      displayName: queryField,
    });
    if (blocked) {
      return { ok: false, message: blocked };
    }
    delete fields[fieldId];
  }
  metrics.splice(idx, 1);
  ctx.dsl.output_metrics = metrics;
  clearOrderIfRemoved(ctx.dsl, queryField);
  return projectCanvasDraft(next);
}

/** Adds a dimension to a metric table dataSource and declares its minimal field contract. */
export function addDimensionToDataSource(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  candidate: DataContextFieldCandidate,
): DocumentEditResult {
  const queryField = candidate.queryField.trim();
  if (!queryField) {
    return { ok: false, message: '请输入维度名称。' };
  }
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx || ctx.isObject) {
    return { ok: false, message: '仅指标表支持添加分类维度。' };
  }

  const dims = Array.isArray(ctx.dsl.output_dims) ? [...ctx.dsl.output_dims] : [];
  if (dims.includes(queryField)) {
    return { ok: false, message: `维度「${queryField}」已在列表中。` };
  }
  dims.push(queryField);
  ctx.dsl.output_dims = dims;

  const fields = asObject(ctx.ds.fields) ?? {};
  const fieldId = generateFieldId(fields, queryField, 'dim');
  const trimmedLabel = candidate.label?.trim() ?? '';
  fields[fieldId] = {
    type: 'string',
    role: 'dimension',
    queryField,
    label: trimmedLabel.length > 0 ? trimmedLabel : queryField,
  };
  ctx.ds.fields = fields;
  return projectCanvasDraft(next);
}

/** Removes a dimension from a metric table and cleans up its field definition & sort reference. */
export function removeDimensionFromDataSource(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  queryField: string,
): DocumentEditResult {
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx || ctx.isObject) {
    return { ok: false, message: '仅指标表支持移除分类维度。' };
  }

  const dims = Array.isArray(ctx.dsl.output_dims) ? [...ctx.dsl.output_dims] : [];
  const idx = dims.indexOf(queryField);
  if (idx === -1) {
    return { ok: false, message: `未找到维度「${queryField}」。` };
  }

  const fields = asObject(ctx.ds.fields) ?? {};
  const fieldId = findFieldIdByQueryField(fields, queryField);
  if (fieldId) {
    const blocked = checkFieldRemovalGuard(next, ctx.ds, dataSourceId, {
      fieldId,
      displayName: queryField,
    });
    if (blocked) {
      return { ok: false, message: blocked };
    }
    delete fields[fieldId];
  }
  dims.splice(idx, 1);
  ctx.dsl.output_dims = dims;
  clearOrderIfRemoved(ctx.dsl, queryField);
  return projectCanvasDraft(next);
}

/** Adds an output field to an object table dataSource and declares its minimal field contract. */
export function addObjectFieldToDataSource(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  candidate: DataContextFieldCandidate,
): DocumentEditResult {
  const queryField = candidate.queryField.trim();
  if (!queryField) {
    return { ok: false, message: '请输入明细列名称。' };
  }
  const built = buildFieldContractFromCandidate(
    candidate,
    queryField,
    candidate.type ?? 'string',
    candidate.role ?? 'dimension',
  );
  if (!built.ok) {
    return built;
  }
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx || !ctx.isObject) {
    return { ok: false, message: '仅对象表支持添加明细列。' };
  }

  const outputFields = Array.isArray(ctx.dsl.output_fields) ? [...ctx.dsl.output_fields] : [];
  if (outputFields.includes(queryField)) {
    return { ok: false, message: `明细列「${queryField}」已在列表中。` };
  }
  outputFields.push(queryField);
  ctx.dsl.output_fields = outputFields;

  const fields = asObject(ctx.ds.fields) ?? {};
  const fieldId = generateFieldId(fields, queryField, 'col');
  fields[fieldId] = built.field;
  ctx.ds.fields = fields;
  return projectCanvasDraft(next);
}

/** Removes an output field from an object table and cleans up its field definition & sort reference. */
export function removeObjectFieldFromDataSource(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  queryField: string,
): DocumentEditResult {
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx || !ctx.isObject) {
    return { ok: false, message: '仅对象表支持移除明细列。' };
  }

  const outputFields = Array.isArray(ctx.dsl.output_fields) ? [...ctx.dsl.output_fields] : [];
  if (outputFields.length <= 1) {
    return { ok: false, message: '至少需要保留一个明细列。' };
  }
  const idx = outputFields.indexOf(queryField);
  if (idx === -1) {
    return { ok: false, message: `未找到明细列「${queryField}」。` };
  }

  const fields = asObject(ctx.ds.fields) ?? {};
  const fieldId = findFieldIdByQueryField(fields, queryField);
  if (fieldId) {
    const blocked = checkFieldRemovalGuard(next, ctx.ds, dataSourceId, {
      fieldId,
      displayName: queryField,
    });
    if (blocked) {
      return { ok: false, message: blocked };
    }
    delete fields[fieldId];
  }
  outputFields.splice(idx, 1);
  ctx.dsl.output_fields = outputFields;
  clearOrderIfRemoved(ctx.dsl, queryField);
  return projectCanvasDraft(next);
}

/** Adds or updates a fixed filter condition on metric (`filter.dims`) or object (`filter.fields`). */
export function upsertDataSourceFilterCondition(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  index: number | null,
  condition: FilterConditionEdit,
): DocumentEditResult {
  const fieldName = condition.fieldName.trim();
  const values = condition.values.map((v): string => v.trim()).filter(Boolean);
  if (!fieldName) {
    return { ok: false, message: '请选择或输入过滤字段。' };
  }
  if (values.length === 0) {
    return { ok: false, message: '请至少填写一个过滤值。' };
  }

  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx) {
    return { ok: false, message: '当前数据源不支持编辑固定过滤条件。' };
  }

  const filter = asObject(ctx.dsl.filter) ?? {};
  const key = ctx.isObject ? 'fields' : 'dims';
  const list = Array.isArray(filter[key]) ? [...(filter[key] as unknown[])] : [];
  const entry = ctx.isObject
    ? { field_name: fieldName, operator: condition.operator, value_list: values }
    : { dim_name: fieldName, operator: condition.operator, dim_value_list: values };

  if (index === null || index < 0 || index >= list.length) {
    list.push(entry);
  } else {
    list[index] = entry;
  }

  filter[key] = list;
  ctx.dsl.filter = filter;
  return projectCanvasDraft(next);
}

/** Removes a fixed filter condition cleanly without touching page-level time settings. */
export function removeDataSourceFilterCondition(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  index: number,
): DocumentEditResult {
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx) {
    return { ok: false, message: '当前数据源不支持编辑固定过滤条件。' };
  }

  const filter = asObject(ctx.dsl.filter);
  const key = ctx.isObject ? 'fields' : 'dims';
  const conditions = filter?.[key];
  if (!filter || !Array.isArray(conditions)) {
    return { ok: false, message: '未找到要删除的过滤条件。' };
  }
  if (index < 0 || index >= conditions.length) {
    return { ok: false, message: '未找到要删除的过滤条件。' };
  }

  const list = [...conditions];
  list.splice(index, 1);
  filter[key] = list;
  return projectCanvasDraft(next);
}

function applySortLimit(
  order: Record<string, unknown>,
  ds: Record<string, unknown>,
  limit?: number | null,
): string | null {
  if (limit === null || limit === undefined) {
    delete order.limit;
    return null;
  }
  if (!Number.isFinite(limit) || limit <= 0) {
    delete order.limit;
    return null;
  }
  if (asObject(ds.source)?.resultScope === 'complete') {
    return '当前数据源参与整表汇总或关联计算，不支持单独截断条数。';
  }
  order.limit = Math.floor(limit);
  return null;
}

/** Updates sort field, direction, and optional row limit cleanly (no per-source time granularity). */
export function updateDataSourceSort(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  sort: SortConfigEdit,
): DocumentEditResult {
  const next = cloneDocument(draft);
  const ctx = resolveEditableDsl(next, dataSourceId);
  if (!ctx) {
    return { ok: false, message: '当前数据源不支持排序配置。' };
  }

  const order = { ...(asObject(ctx.dsl.order) ?? {}) };
  if ('field' in sort) {
    const field = sort.field?.trim() ?? '';
    if (!field) {
      delete order.order_by_field;
      delete order.type;
    } else {
      order.order_by_field = field;
      order.type = sort.direction ?? (order.type === 'asc' ? 'asc' : 'desc');
    }
  }
  if (sort.direction && typeof order.order_by_field === 'string') {
    order.type = sort.direction;
  }
  if ('limit' in sort) {
    const limitError = applySortLimit(order, ctx.ds, sort.limit);
    if (limitError) {
      return { ok: false, message: limitError };
    }
  }
  ctx.dsl.order = order;
  return projectCanvasDraft(next);
}

function formatToDefaultFormat(
  format: FormulaColumnInput['format'],
  op: FormulaOp,
): string | undefined {
  if (format === 'percent') {
    return 'percent-1';
  }
  if (format === 'points') {
    return 'points-1-signed';
  }
  if (format === 'number') {
    return 'number-1';
  }
  if (format === 'integer') {
    return 'number-0';
  }
  return op === 'ratio' ? 'percent-1' : 'number-1';
}

function buildFormulaOperator(
  input: FormulaColumnInput,
  outputFieldId: string,
): Record<string, unknown> {
  if (input.op === 'delta') {
    return {
      op: 'delta',
      minuend: input.leftFieldId,
      subtrahend: input.rightFieldId,
      output: outputFieldId,
    };
  }
  if (input.op === 'ratio') {
    const usePercentScale = (input.format ?? 'percent') === 'percent';
    return {
      op: 'ratio',
      numerator: input.leftFieldId,
      denominator: input.rightFieldId,
      output: outputFieldId,
      onZeroDenominator: 'null',
      ...(usePercentScale ? { scale: 100 } : {}),
    };
  }
  return {
    op: 'sumFields',
    fields: [input.leftFieldId, input.rightFieldId],
    output: outputFieldId,
    onMissing: 'ignore',
  };
}

function buildFormulaOutputField(
  input: FormulaColumnInput,
  label: string,
  left: Record<string, unknown>,
): Record<string, unknown> {
  const defaultFormat = formatToDefaultFormat(input.format, input.op);
  const outputField: Record<string, unknown> = {
    type: input.op === 'sumFields' ? left.type : 'number',
    role: 'measure',
    nullable: true,
    label,
    ...(defaultFormat ? { defaultFormat } : {}),
  };
  if (input.op === 'sumFields') {
    if (left.unit !== undefined) {
      outputField.unit = left.unit;
    }
    if (left.currency !== undefined) {
      outputField.currency = left.currency;
    }
  }
  return outputField;
}

/** Appends a formula column (`delta` / `ratio` / `sumFields`) and declares its computed field cleanly. */
export function addFormulaColumn(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  input: FormulaColumnInput,
): DocumentEditResult {
  const label = input.label.trim();
  if (!label) {
    return { ok: false, message: '请填写公式列名称。' };
  }
  const next = cloneDocument(draft);
  const ds = asObject(asObject(next.dataSources)?.[dataSourceId]);
  const fields = asObject(ds?.fields);
  if (!ds || !fields) {
    return { ok: false, message: '未找到目标数据源。' };
  }

  const left = asObject(fields[input.leftFieldId]);
  const right = asObject(fields[input.rightFieldId]);
  if (!left || !right) {
    return { ok: false, message: '请选择参与计算的数值字段。' };
  }
  if (input.op === 'sumFields' && (left.type !== right.type || left.unit !== right.unit)) {
    return { ok: false, message: '求和的两个字段需要保持相同的数据类型与单位。' };
  }

  const outputFieldId = generateFieldId(fields, label, 'formula');
  fields[outputFieldId] = buildFormulaOutputField(input, label, left);
  const compute = Array.isArray(ds.compute) ? [...ds.compute] : [];
  compute.push(buildFormulaOperator(input, outputFieldId));
  ds.compute = compute;
  return projectCanvasDraft(next);
}

/** Removes a formula column operator and its output field cleanly (deletes empty `compute` array). */
export function removeFormulaColumn(
  draft: CanvasAuthoringDraft,
  dataSourceId: string,
  computeIndex: number,
): DocumentEditResult {
  const next = cloneDocument(draft);
  const ds = asObject(asObject(next.dataSources)?.[dataSourceId]);
  const fields = asObject(ds?.fields);
  const compute = Array.isArray(ds?.compute) ? [...ds.compute] : [];
  const step = asObject(compute[computeIndex]);
  if (!ds || !fields || !step) {
    return { ok: false, message: '未找到要删除的公式列。' };
  }
  if (step.op !== 'delta' && step.op !== 'ratio' && step.op !== 'sumFields') {
    return { ok: false, message: '仅支持在此移除公式计算列。' };
  }

  const outputFieldId = String(step.output ?? '');
  const fieldDef = asObject(fields[outputFieldId]);
  const displayName =
    typeof fieldDef?.label === 'string' && fieldDef.label.trim() ? fieldDef.label : outputFieldId;
  const blocked = checkFieldRemovalGuard(next, ds, dataSourceId, {
    fieldId: outputFieldId,
    displayName,
    ignoreComputeIndex: computeIndex,
  });
  if (blocked) {
    return { ok: false, message: blocked };
  }

  compute.splice(computeIndex, 1);
  if (compute.length === 0) {
    delete ds.compute;
  } else {
    ds.compute = compute;
  }
  delete fields[outputFieldId];
  return projectCanvasDraft(next);
}
