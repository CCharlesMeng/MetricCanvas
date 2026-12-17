import { tableHeaderColumnParamErrors } from './header-params';
import { normalizeTableSelectValues } from './select-values';
import type { Page, TableColumn, TableColumnNode, TableComponent } from '../page';
import type { PagedJoinDataSource } from '../query/paged-join';
import { queryLeaves } from '../query/query-selection';
import type { TypedError } from '../errors';
import { walkPageComponents } from '../components/component-walk';
import { resolveDataSourceFields } from '../query/data-source';
import { hasQueryFieldMapping } from '../fields/field';
import { aiSummaryRelatedData } from '../components/ai-summary';
import { definitionSourceIds, resultSourceIds } from '../query/data-source-references';
import { isPagedJoinQuery, pagedJoinViewOwner } from '../query/paged-join-view';
import { mainColumnField, tableColumnLeaves, visitTableColumns } from './columns';

export function hasHeaderDefaults(columns: readonly TableColumnNode[]): boolean {
  return tableColumnLeaves(columns).some(
    (column): boolean =>
      column.filterable?.mode === 'select' &&
      (column.filterable.defaultValues !== undefined ||
        column.filterable.initialParam !== undefined),
  );
}
export function headerDefaultValues(
  column: TableColumn,
  page?: Page,
): ReadonlyArray<string | number> {
  if (column.filterable?.mode !== 'select') {
    return [];
  }
  const id = column.filterable.initialParam;
  if (id === undefined) {
    return column.filterable.defaultValues ?? [];
  }
  const value = page?.params?.find((param): boolean => param.id === id)?.value;
  return Array.isArray(value) ? value : [];
}
/** Explicit complete results stay local; a query window remains remote. */
export function tableDefaultsRemote(page: Page, table: TableComponent): boolean {
  const source = page.dataSources[table.data.main]?.source;
  if (!source || source.type === 'inline') {
    return false;
  }
  if (
    source.type !== 'query' ||
    source.resultScope !== 'complete' ||
    table.props.pagination?.mode === 'query'
  ) {
    return true;
  }
  return queryLeaves(source.query).some((query): boolean => {
    const order = query.body.dsl_list[0]?.order;
    return !!order && typeof order === 'object' && ('limit' in order || 'offset' in order);
  });
}
const issue = (path: string, message: string): TypedError => ({
  type: 'SCHEMA_ERROR',
  path,
  message,
});
function isMissingRemoteQueryField(
  page: Page,
  table: TableComponent,
  field: string,
  source?: Page['dataSources'][string],
): boolean {
  if (source?.source.type !== 'query' || !tableDefaultsRemote(page, table)) {
    return false;
  }
  return !source.fields[field] || !hasQueryFieldMapping(source.fields[field]);
}

function columnDefaultErrors(
  page: Page,
  table: TableComponent,
  column: TableColumn,
  path: string,
): TypedError[] {
  if (
    column.filterable?.mode !== 'select' ||
    (column.filterable.defaultValues === undefined && column.filterable.initialParam === undefined)
  ) {
    return [];
  }
  const property = column.filterable.initialParam === undefined ? 'defaultValues' : 'initialParam';
  const target = `${path}/filterable/${property}`;
  const values = headerDefaultValues(column, page);
  const field = mainColumnField(column.field);
  if (field === undefined) {
    return [issue(target, '默认筛选只允许静态 main 字段绑定')];
  }
  const source = page.dataSources[table.data.main];
  const definition = source && resolveDataSourceFields(source)[field];
  const errors: TypedError[] = tableHeaderColumnParamErrors(page, table, column, path);
  if (isMissingRemoteQueryField(page, table, field, source)) {
    errors.push(issue(target, '远程默认筛选字段必须具有 queryField 映射'));
  }
  if (
    new Set(values.map((value): string => JSON.stringify([typeof value, value]))).size !== values.length
  ) {
    errors.push(issue(target, '默认筛选原始值不得重复'));
  }
  values.forEach((value, index): void => {
    if (!defaultTypeMatches(value, definition?.type)) {
      errors.push(issue(`${target}/${index}`, '默认筛选值必须符合字段原始类型'));
    }
    if (column.enumValues && !column.enumValues.some((option): boolean => option.value === value)) {
      errors.push(issue(`${target}/${index}`, '默认筛选值必须存在于列枚举中'));
    }
  });
  return errors;
}
function defaultTypeMatches(value: string | number, type?: string): boolean {
  if (type === 'number' || type === 'money') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  return ['string', 'date', 'datetime'].includes(type ?? '') && typeof value === 'string';
}
function sourceUsages(page: Page): Map<string, string[]> {
  const references = new Map<string, string[]>();
  function add(id: string, path: string): void {
    references.set(id, [...(references.get(id) ?? []), path]);
  }
  walkPageComponents(page, (component, path): void => {
    for (const [slot, id] of Object.entries(component.data ?? {})) {
      add(id, `${path}/data/${slot}`);
    }
    if (component.type === 'aiSummary') {
      Object.values(aiSummaryRelatedData(page, component.props, {}, component.id)).forEach(
        (value): void => add(value.source, `${path}/props`),
      );
    }
  });
  for (const [id, source] of Object.entries(page.dataSources)) {
    for (const dependency of [...definitionSourceIds(source), ...resultSourceIds(source)]) {
      add(dependency, `/dataSources/${id}`);
    }
  }
  return references;
}
function memberDefaultErrors(page: Page, table: TableComponent, path: string): TypedError[] {
  const source = page.dataSources[table.data.main];
  if (source?.source.type !== 'pagedJoin' || !isPagedJoinQuery(source.source)) {
    return [];
  }
  const fields = unconditionalDefaultFields(table.props.columns, page);
  if (!fields.length) {
    return [];
  }
  try {
    pagedJoinViewOwner(source as PagedJoinDataSource, {
      pageIndex: 0,
      pageSize: source.source.pagination.pageSize,
      sort: source.source.ordering.default,
      predicates: fields.map((field): { field: string; op: 'in'; values: string[] } => ({ field, op: 'in', values: ['__check_owner__'] })),
    });
    return [];
  } catch {
    return [
      issue(`${path}/props/columns`, '按需组合查询的默认筛选与默认排序必须来自同一个查询成员'),
    ];
  }
}
function unconditionalDefaultFields(columns: readonly TableColumnNode[], page: Page): string[] {
  return columns.flatMap((column): string[] => {
    if (column.visibleWhen) {
      return [];
    }
    if (column.kind === 'group') {
      return unconditionalDefaultFields(column.children, page);
    }
    const field = mainColumnField(column.field);
    return field !== undefined &&
      normalizeTableSelectValues(column, headerDefaultValues(column, page)).length > 0
      ? [field]
      : [];
  });
}
export function tableHeaderDefaultErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const usages = sourceUsages(page);
  walkPageComponents(page, (component, path): void => {
    if (component.type !== 'table') {
      return;
    }
    visitTableColumns(component.props.columns, `${path}/props/columns`, (column, own): void => {
      if (column.kind !== 'group') {
        errors.push(...columnDefaultErrors(page, component, column, own));
        if (
          column.filterable?.mode === 'select' &&
          column.filterable.allBehavior === 'unrestricted' &&
          !column.enumValues
        ) {
          errors.push(issue(`${own}/filterable/allBehavior`, '全选不限必须声明 enumValues'));
        }
      }
    });
    if (
      hasHeaderDefaults(component.props.columns) &&
      tableDefaultsRemote(page, component) &&
      usages.get(component.data.main)?.length !== 1
    ) {
      errors.push(
        issue(`${path}/data/main`, '默认筛选的远程表格必须独占页面数据源，不能共享组件或查询依赖'),
      );
    }
    errors.push(...memberDefaultErrors(page, component, path));
  });
  return errors;
}
