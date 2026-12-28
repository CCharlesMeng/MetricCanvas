import { flattenPageComponents, walkPageComponents } from '../components/component-walk';
import { computeDependencies } from '../compute';
import type { TypedError } from '../errors';
import { fieldName, hasQueryFieldMapping } from '../fields/field';
import type { Component, Page, TableComponent } from '../page';
import type { TableSelectionWrite } from '../page-types';
import { ordinaryQuery } from '../period/time-mode';
import { type DataSource, resolveDataSourceFields } from '../query/data-source';
import { definitionSourceIds } from '../query/data-source-references';
import { dqeDefaultSort } from '../query/dqe-object';
import { queryResultDependencies } from '../query/query-dependencies';
import {
  expansionRowKey,
  type RowExpansion,
  rowExpansionColumns,
  rowExpansionPage,
} from './expansion';
import { tableAlignedSlots } from './table-pinned';
import { hierarchyExportErrors, hierarchySelectionErrors } from './validate-selection';

const error = (path: string, message: string): TypedError => ({
  type: 'SCHEMA_ERROR',
  path,
  message,
});
/** Reuse ordinary table invariants in a projected scope; no second column validator. */
export function rowExpansionErrors(
  page: Page,
  validateScope: (page: Page) => TypedError[],
): TypedError[] {
  const errors: TypedError[] = [];
  const owners = new Map<string, string>();
  const inputs = new Map<string, string>();
  walkPageComponents(page, (component, componentPath): void => {
    errors.push(...componentHierarchyExportErrors(component, componentPath));
    if (component.type !== 'table' || !component.props.rowExpansion) {
      return;
    }
    const table: TableComponent = component;
    const expansion = component.props.rowExpansion;
    const path = `${componentPath}/props/rowExpansion`;
    errors.push(...hierarchySelectionErrors(page, component, path, owners, inputs));
    const fields = page.dataSources[table.data.main]
      ? resolveDataSourceFields(page.dataSources[table.data.main])
      : {};
    const scope: ExpansionScope = {
      page,
      table,
      expansion,
      fields,
      path,
      errors,
    };
    checkParent(scope, componentPath);
    checkReadOnlyColumns(scope);
    checkChildData(scope, owners, inputs);
    checkProjectedScope(scope, validateScope);
  });
  const components = flattenPageComponents(page);
  errors.push(
    ...privateBindingErrors(components, inputs),
    ...sourceOwnerErrors(page, components, owners),
    ...privateInputErrors(page, components, inputs),
  );
  if (
    owners.size ||
    components.some(
      (component): RowExpansion | false | undefined =>
        component.type === 'table' && component.props.rowExpansion,
    )
  ) {
    if (
      components.some(
        (component): number | false | undefined =>
          component.type === 'reportHeader' && component.props.exportButtons?.length,
      )
    ) {
      errors.push(error('/sections', '子表格页面导出范围待确认，暂不启用页面导出'));
    }
  }
  return errors;
}

interface ExpansionScope {
  page: Page;
  table: TableComponent;
  expansion: RowExpansion;
  fields: ReturnType<typeof resolveDataSourceFields>;
  path: string;
  errors: TypedError[];
}

function expansionSourceRows(source?: DataSource): readonly Record<string, unknown>[] | undefined {
  if (source?.source.type === 'inline') {
    return source.source.rows;
  }
  return source?.source.type === 'query' ? source.source.initial?.rows : undefined;
}

function checkParent(
  { page, table, fields, path, errors }: ExpansionScope,
  componentPath: string,
): void {
  const { rowKey } = table.props;
  const key = rowKey && fields[rowKey];
  if (!key || key.role !== 'dimension' || !['string', 'number'].includes(key.type)) {
    errors.push(
      error(`${componentPath}/props/rowKey`, '子表格父表要求稳定的 string/number 维度行键'),
    );
  }
  if (tableAlignedSlots(table).length !== 1 || table.props.mergeBy) {
    errors.push(error(path, '子表格父表仅支持单一 main 数据槽，不能同时跨行合并'));
  }
  if (componentPath.startsWith('/detailViews/')) {
    errors.push(error(path, '详情浮层内暂不支持行内子表格'));
  }
  if (legacyExpandedExport(table)) {
    errors.push(error(path, '子表格导出范围待确认，暂不启用该父表导出'));
  }
  const source = page.dataSources[table.data.main];
  const rows = expansionSourceRows(source);
  if (rows && rowKey) {
    const keys = rows.map((row): string | undefined => expansionRowKey(row[rowKey]));
    if (
      keys.some((part): part is undefined => part === undefined) ||
      new Set(keys).size !== keys.length
    ) {
      errors.push(error(`${componentPath}/props/rowKey`, '父表行键缺失或重复，不能用行序号展开'));
    }
  }
}

function hasInteractiveColumnFeature(
  column: ReturnType<typeof rowExpansionColumns>[number],
): boolean {
  return (
    Boolean(column.selection) ||
    Boolean(column.link) ||
    Boolean(column.navigate) ||
    Boolean(column.openDetail) ||
    Boolean(column.filterable)
  );
}

function isSupportedChildQuerySource(childSource?: DataSource): boolean {
  if (childSource?.source.type !== 'query' || childSource.source.resultScope === 'complete') {
    return false;
  }
  return !childSource.compute?.length && queryResultDependencies(childSource).length === 0;
}

function isValidExpansionFilter(declaration?: NonNullable<Page['filters']>[number]): boolean {
  if (!declaration || declaration.visible !== false) {
    return false;
  }
  if (!['dimension', 'timeRange', 'timePoint'].includes(declaration.type)) {
    return false;
  }
  return declaration.type !== 'dimension' || !declaration.hierarchy;
}

function isValidRowKeyField(field?: ReturnType<typeof resolveDataSourceFields>[string]): boolean {
  return Boolean(field && field.role === 'dimension' && ['string', 'number'].includes(field.type));
}

function checkReadOnlyColumns({ expansion, path, errors }: ExpansionScope): void {
  for (const column of rowExpansionColumns(expansion.table.columns)) {
    if (hasInteractiveColumnFeature(column)) {
      errors.push(
        error(
          `${path}/table/columns`,
          '子表格首期只读，仅支持按需搜索和排序，不支持筛选、选择或动作',
        ),
      );
    }
  }
}

type QueryExpansionData = Extract<ExpansionScope['expansion']['data'], { type: 'query' }>;

function checkChildQuerySource(
  scope: ExpansionScope,
  input: QueryExpansionData,
  owners: Map<string, string>,
): DataSource | undefined {
  const { page, expansion, path, errors } = scope;
  if (owners.has(input.source)) {
    errors.push(error(`${path}/data/source`, '子表格查询定义必须专属一个展开模板'));
  }
  owners.set(input.source, path);
  const childSource = page.dataSources[input.source];
  if (!isSupportedChildQuerySource(childSource)) {
    errors.push(
      error(
        `${path}/data/source`,
        '子表格要求普通分页 query，不能使用 complete、compute、结果绑定或组合查询源',
      ),
    );
  }
  if (childSource?.source.type === 'query') {
    errors.push(
      ...childDefaultSortErrors(
        ordinaryQuery(childSource.source.query).body.dsl_list[0],
        `${path}/data/source`,
        expansion.table.rowKey !== undefined,
      ),
    );
  }
  return childSource;
}

function checkChildQueryFilters(
  scope: ExpansionScope,
  input: QueryExpansionData,
  inputs: Map<string, string>,
  source?: DataSource,
): void {
  const { page, path, errors } = scope;
  for (const id of input.filters) {
    if (inputs.has(id)) {
      errors.push(error(`${path}/data/filters`, '子表格输入必须专属当前展开模板'));
    }
    inputs.set(id, input.source);
    const declaration = page.filters?.find((filter): boolean => filter.id === id);
    if (!isValidExpansionFilter(declaration)) {
      errors.push(
        error(
          `${path}/data/filters`,
          '子表格输入必须引用隐藏的非层级 dimension/timeRange/timePoint 筛选声明',
        ),
      );
    }
    if (source?.source.type === 'query' && !source.source.query.filterBindings?.[id]) {
      errors.push(error(`${path}/data/filters`, '每个子表格输入必须被查询显式消费'));
    }
  }
}

function checkChildInputBindings(scope: ExpansionScope, input: QueryExpansionData): void {
  const { page, fields, path, errors } = scope;
  for (const binding of Object.values(input.bindings)) {
    if (binding.source === 'row') {
      const field = fields[binding.field];
      if (
        !field ||
        field.role !== 'dimension' ||
        !['string', 'number', 'date', 'datetime'].includes(field.type)
      ) {
        errors.push(error(`${path}/data/bindings`, '父行输入必须绑定已声明的标量维度字段'));
      }
      continue;
    }
    if (binding.source === 'filter') {
      if (
        !page.filters?.some((filter): boolean => filter.id === binding.id) ||
        input.filters.includes(binding.id)
      ) {
        errors.push(error(`${path}/data/bindings`, '来源筛选不存在或引用了子表格私有输入'));
      }
      continue;
    }
    if (missingExpansionParam(page, binding)) {
      errors.push(error(`${path}/data/bindings`, '来源页面参数不存在'));
    }
  }
}

function checkChildData(
  scope: ExpansionScope,
  owners: Map<string, string>,
  inputs: Map<string, string>,
): void {
  const { expansion, fields, path, errors } = scope;
  if (expansion.data.type === 'recordList') {
    if (fields[expansion.data.field]?.type !== 'recordList') {
      errors.push(error(`${path}/data/field`, '子表格必须绑定父行的 recordList/detail 字段'));
    }
    if (expansion.table.pagination?.mode === 'query') {
      errors.push(error(`${path}/table/pagination`, '父行嵌套明细仅支持本地分页'));
    }
    return;
  }
  const input = expansion.data;
  const source = checkChildQuerySource(scope, input, owners);
  if (expansion.table.pagination?.mode !== 'query') {
    errors.push(error(`${path}/table/pagination`, '查询子表格必须显式声明 mode:query'));
  }
  if (
    input.filters.some((id): boolean => !input.bindings[id]) ||
    Object.keys(input.bindings).some((id): boolean => !input.filters.includes(id))
  ) {
    errors.push(error(`${path}/data/bindings`, '必须且只能绑定子表格声明的全部输入'));
  }
  if (!Object.values(input.bindings).some((binding): boolean => binding.source === 'row')) {
    errors.push(error(`${path}/data/bindings`, '查询子表格至少显式绑定一个父行字段'));
  }
  checkChildQueryFilters(scope, input, inputs, source);
  checkChildInputBindings(scope, input);
}

function checkProjectedScope(
  { page, table, expansion, path, errors }: ExpansionScope,
  validateScope: (page: Page) => TypedError[],
): void {
  try {
    const scope = rowExpansionPage(page, table);
    const childFields = resolveDataSourceFields(scope.page.dataSources[scope.table.data.main]);
    const childKey =
      expansion.table.rowKey === undefined ? undefined : childFields[expansion.table.rowKey];
    if (expansion.table.rowKey !== undefined && !isValidRowKeyField(childKey)) {
      errors.push(error(`${path}/table/rowKey`, '子表格要求稳定的 string/number 维度行键'));
    }
    if (expansion.data.type === 'query') {
      for (const id of [
        expansion.table.rowKey,
        ...rowExpansionColumns(expansion.table.columns)
          .filter((column): boolean | undefined => column.sortable)
          .map((column): string => fieldName(column.field)),
      ].filter((filterId): filterId is string => filterId !== undefined)) {
        if (
          !scope.page.dataSources[scope.table.data.main]?.fields[id] ||
          !hasQueryFieldMapping(scope.page.dataSources[scope.table.data.main].fields[id])
        ) {
          errors.push(
            error(`${path}/table/columns`, '查询子表格行键与排序字段必须具有 queryField 映射'),
          );
        }
      }
    }
    for (const issue of validateScope(scope.page)) {
      errors.push({
        ...issue,
        path: issue.path.startsWith('/sections/0/components/0/props')
          ? issue.path.replace('/sections/0/components/0/props', `${path}/table`)
          : `${path}${issue.path}`,
      });
    }
  } catch {
    /* The precise source/field error is already reported above. */
    return;
  }
}

function childDefaultSortErrors(
  item: import('../query').JsonObject,
  path: string,
  hasRowKey: boolean,
): TypedError[] {
  try {
    const sort = dqeDefaultSort(item);
    return !hasRowKey && !sort.length
      ? [error(path, '省略子表行键时必须显式声明查询默认排序 order_by_field/type')]
      : [];
  } catch {
    return [error(path, '子表格默认排序须使用 order_by_field/type 单字段格式')];
  }
}

function componentHierarchyExportErrors(component: Component, path: string): TypedError[] {
  return component.type === 'table' ? hierarchyExportErrors(component, `${path}/props`) : [];
}
function legacyExpandedExport(component: TableComponent): boolean {
  return !!component.props.toolbar?.export && !component.props.toolbar.export.rowExpansion;
}
function missingExpansionParam(page: Page, binding: { source: string; id?: string }): boolean {
  return (
    binding.source === 'param' && !page.params?.some((param): boolean => param.id === binding.id)
  );
}
function privateBindingErrors(components: Component[], inputs: Map<string, string>): TypedError[] {
  const errors: TypedError[] = [];
  for (const component of components) {
    const input = component.type === 'table' ? component.props.rowExpansion?.data : undefined;
    const lookup =
      component.type === 'table'
        ? component.props.rowExpansion?.selection?.parentLookup
        : undefined;
    if (
      lookup &&
      Object.values(lookup.bindings).some((b): boolean => b.source === 'filter' && inputs.has(b.id))
    ) {
      errors.push(error('/filters', '父级定位不得读取其他作用域私有输入'));
    }
    if (
      input?.type === 'query' &&
      Object.values(input.bindings).some(
        (binding): boolean => binding.source === 'filter' && inputs.has(binding.id),
      )
    ) {
      errors.push(error('/filters', '子表格绑定不得读取其他实例的私有输入'));
    }
  }
  return errors;
}
function sourceOwnerErrors(
  page: Page,
  components: Component[],
  owners: Map<string, string>,
): TypedError[] {
  const errors: TypedError[] = [];
  for (const [id, owner] of owners) {
    if (components.some((component): boolean => Object.values(component.data ?? {}).includes(id))) {
      errors.push(error(owner, '子表格查询定义不能同时被正文或详情视图消费'));
    }
    for (const [sourceId, source] of Object.entries(page.dataSources)) {
      if (
        sourceId !== id &&
        [
          ...computeDependencies(source.compute ?? []),
          ...queryResultDependencies(source),
          ...definitionSourceIds(source),
        ].includes(id)
      ) {
        errors.push(error(owner, '子表格查询定义不能被其他数据源依赖'));
      }
    }
  }
  return errors;
}
function privateInputErrors(
  page: Page,
  components: Component[],
  inputs: Map<string, string>,
): TypedError[] {
  const errors: TypedError[] = [];
  for (const [id, owner] of inputs) {
    for (const [sourceId, source] of Object.entries(page.dataSources)) {
      if (
        sourceId !== owner &&
        source.source.type === 'query' &&
        source.source.query.filterBindings?.[id]
      ) {
        errors.push(error('/filters', '子表格私有输入不能被其他查询消费'));
      }
    }
    if (
      components.some(
        (component): boolean =>
          component.type === 'table' &&
          rowExpansionColumns(component.props.columns).some(
            (column): TableSelectionWrite | undefined => column.selection?.writes[id],
          ),
      )
    ) {
      errors.push(error('/filters', '正文不能写入子表格私有输入'));
    }
    if (
      components.some(
        (component): boolean | undefined =>
          'actions' in component.props &&
          component.props.actions?.some(
            (action): boolean => 'writeFilter' in action && action.writeFilter === id,
          ),
      )
    ) {
      errors.push(error('/filters', '正文不能写入子表格私有输入'));
    }
  }
  return errors;
}
