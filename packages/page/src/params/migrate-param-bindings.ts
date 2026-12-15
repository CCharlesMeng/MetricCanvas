import { isObjectDqeItem, setObjectFieldValues, dqeRecord } from '../query/dqe-object';
import { requiredMinorVersion } from '../version';
import { compatibleWriteVersion } from '../normalize/write-version';
import type { DqeQueryDefinition, JsonObject } from '../query';
import { ordinaryQuery } from '../period/time-mode';
import { pageParamDeclarations, type GroupedPageParams } from './page-param';
import { parsePage, normalizePageDocument } from '../validate';
import type { PageDocument } from '../page-document';
import { bindingQueryFields } from '../query';
import type { ParamResolutionIssue } from './resolve-page-params';

type MigrationParams = GroupedPageParams & { query: NonNullable<GroupedPageParams['query']> };

function rejectParamMigration(
  id: string,
  message: string,
): { ok: false; issues: ParamResolutionIssue[] } {
  return { ok: false, issues: [{ code: 'INVALID_PAGE', path: '/params', param: id, message }] };
}

function dimensionParamField(document: PageDocument, paramId: string): Set<string> {
  const fields = new Set<string>();
  for (const ds of Object.values(document.dataSources)) {
    if (ds.source.type !== 'query') {
      continue;
    }
    const binding = ds.source.query.paramBindings?.[paramId];
    if (binding?.target === 'dimension') {
      fields.add(binding.queryField);
    }
  }
  return fields;
}

function migrateTimeParamEntry(
  p: ReturnType<typeof pageParamDeclarations>[number],
  common: { id: string; required?: boolean; label?: string },
  value: unknown,
  grouped: MigrationParams,
): { ok: false; issues: ParamResolutionIssue[] } | undefined {
  if (p.required === false || !p.granularity) {
    return rejectParamMigration(p.id, '时间迁移需要必需参数和精度');
  }
  const range = typeof value === 'string' ? { start: value, end: value } : value;
  const bounds =
    range && typeof range === 'object' && !Array.isArray(range)
      ? { start: (range as { start?: string }).start, end: (range as { end?: string }).end }
      : {};
  (grouped.query.times ??= []).push({ ...common, granularity: p.granularity, ...bounds });
  return undefined;
}

function dimensionValues(value: unknown): { dim_value_list?: string[] } {
  if (value === undefined) {
    return {};
  }
  return { dim_value_list: Array.isArray(value) ? value : [String(value)] };
}
function migrateParamEntry(
  p: ReturnType<typeof pageParamDeclarations>[number],
  document: PageDocument,
  grouped: MigrationParams,
): { ok: false; issues: ParamResolutionIssue[] } | undefined {
  const value = p.value ?? p.default;
  const common = { id: p.id, required: p.required, label: p.label };
  if (p.type === 'dimension') {
    const fields = dimensionParamField(document, p.id);
    if (p.required === false || fields.size !== 1) {
      return rejectParamMigration(p.id, '维度迁移需要必需参数及唯一查询字段');
    }
    (grouped.query.dimensions ??= []).push({
      ...common,
      dim_name: [...fields][0],
      ...dimensionValues(value),
    });
    return undefined;
  }
  if (p.type === 'time' || p.type === 'timeRange') {
    return migrateTimeParamEntry(p, common, value, grouped);
  }
  (grouped.display ??= []).push({
    ...common,
    type: p.type,
    ...(value === undefined ? {} : { value: value as string | number | boolean }),
  });
  return undefined;
}

function migrateDataSourceParamBindings(document: PageDocument): void {
  for (const ds of Object.values(document.dataSources)) {
    if (ds.source.type !== 'query') {
      Reflect.deleteProperty(ds.source, 'initial');
      continue;
    }
    const q = ds.source.query;
    const item = ordinaryQuery(q).body.dsl_list[0];
    const bindings = q.paramBindings;
    if (!bindings || !Object.keys(bindings).length) {
      continue;
    }
    for (const [id, b] of Object.entries(bindings)) {
      const coveredByFilter =
        b.target === 'dimension' &&
        Object.values(q.filterBindings ?? {}).some((f): boolean =>
          bindingQueryFields(f).includes(b.queryField),
        );
      if (coveredByFilter) {
        continue;
      }
      migrateBinding(item, id, b);
      delete bindings[id];
    }
    if (!Object.keys(q.paramBindings ?? {}).length) {
      delete q.paramBindings;
    }
    delete ds.source.initial;
  }
}

/** Explicit all-or-nothing migration. It never overwrites the source revision. */
export function migrateParamBindings(
  input: unknown,
):
  | { ok: true; document: PageDocument; issues: [] }
  | { ok: false; issues: ParamResolutionIssue[] } {
  const parsed = parsePage(input);
  if (!parsed.ok) {
    return {
      ok: false,
      issues: parsed.errors.map((e): { code: 'INVALID_PAGE'; path: string; message: string } => ({
        code: 'INVALID_PAGE',
        path: e.path,
        message: e.message,
      })),
    };
  }
  const normalized = normalizePageDocument(input);
  if (!normalized.ok) {
    return {
      ok: false,
      issues: normalized.errors.map(
        (e): { code: 'INVALID_PAGE'; path: string; message: string } => ({
          code: 'INVALID_PAGE',
          path: e.path,
          message: e.message,
        }),
      ),
    };
  }
  const document = normalized.document;
  document.schemaVersion =
    requiredMinorVersion(document) > 11 ? compatibleWriteVersion(document) : '6.11';
  if (!document.params || !Array.isArray(document.params)) {
    return { ok: true, document, issues: [] };
  }
  const grouped: MigrationParams = { query: {} };
  for (const p of pageParamDeclarations(document.params)) {
    const failed = migrateParamEntry(p, document, grouped);
    if (failed) {
      return failed;
    }
  }
  document.params = grouped;
  migrateDataSourceParamBindings(document);
  const verified = parsePage(document);
  return verified.ok
    ? { ok: true, document, issues: [] }
    : {
        ok: false,
        issues: verified.errors.map(
          (e): { code: 'INVALID_MATERIALIZATION'; path: string; message: string } => ({
            code: 'INVALID_MATERIALIZATION',
            path: e.path,
            message: e.message,
          }),
        ),
      };
}

function migrateBinding(
  item: JsonObject,
  id: string,
  binding: NonNullable<DqeQueryDefinition['paramBindings']>[string],
): void {
  if (isObjectDqeItem(item)) {
    migrateObjectBinding(item, id, binding);
    return;
  }
  const filter = dqeRecord(item.filter);
  item.filter = filter;
  if (binding.target === 'dimension') {
    filter.dims = [
      ...(Array.isArray(filter.dims) ? filter.dims : []),
      { dim_name: binding.queryField, dim_value_list: { param: id } },
    ];
  } else {
    filter.time = { ...dqeRecord(filter.time), param: id, window: binding.window };
  }
}
function migrateObjectBinding(
  item: JsonObject,
  id: string,
  binding: NonNullable<DqeQueryDefinition['paramBindings']>[string],
): void {
  if (binding.target === 'dimension') {
    setObjectFieldValues(item, binding.queryField, { param: id });
    return;
  }
  if (!binding.queryField || !binding.valueFormat) {
    throw new Error('已校验的对象查询时间参数缺少字段或值格式');
  }
  const ref = {
    param: id,
    valueFormat: binding.valueFormat,
    window: binding.window,
  };
  setObjectFieldValues(item, binding.queryField, { ...ref, part: 'start' }, '>=');
  const filter = dqeRecord(item.filter);
  filter.fields = [
    ...(filter.fields as JsonObject[]),
    { field_name: binding.queryField, value_list: { ...ref, part: 'end' }, operator: '<=' },
  ];
}
