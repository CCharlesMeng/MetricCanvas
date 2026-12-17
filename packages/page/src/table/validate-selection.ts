import type { Page, TableComponent } from '../page';
import type { NavigationBinding } from '../schema/navigation';
import type { TypedError } from '../errors';
import { sourceFilterIds } from '../query/data-source-references';
import { queryLeaves } from '../query/query-selection';
import { queryResultDependencies } from '../query/query-dependencies';
import { columnMainFields } from './columns';
import { usesIocRegion } from '../ioc/header-binding';
import { standardIocRegionFilter } from '../ioc/ioc-header-controls';
const issue = (path: string, message: string): TypedError => ({
  type: 'SCHEMA_ERROR',
  path,
  message,
});

function rawString(page: Page, sourceId: string, field: string): boolean {
  const source = page.dataSources[sourceId];
  const definition = source?.fields[field];
  return (
    !!definition &&
    definition.type === 'string' &&
    definition.role === 'dimension' &&
    'queryField' in definition
  );
}
function isHiddenFlatDimensionFilter(filter?: NonNullable<Page['filters']>[number]): boolean {
  if (!filter || filter.type !== 'dimension') {
    return false;
  }
  return !filter.hierarchy && filter.visible === false;
}

function completeQuery(page: Page, id: string, allowDistinct = false): boolean {
  const source = page.dataSources[id];
  if (source?.source.type !== 'query' || source.source.resultScope !== 'complete') {
    return false;
  }
  const hasUnsupportedCompute = source.compute?.some(
    (op): boolean => !allowDistinct || op.op !== 'distinct',
  );
  if (hasUnsupportedCompute || queryResultDependencies(source).length > 0) {
    return false;
  }
  return queryLeaves(source.source.query).every((q): boolean => {
    const order = q.body.dsl_list[0].order;
    return (
      !order ||
      (typeof order === 'object' &&
        !Array.isArray(order) &&
        !('limit' in order) &&
        !('offset' in order))
    );
  });
}
type Expansion = NonNullable<TableComponent['props']['rowExpansion']>;
type Selection = NonNullable<Expansion['selection']>;
interface SelectionContext {
  page: Page;
  table: TableComponent;
  path: string;
  expansion: Expansion;
  selection: Selection;
}

function lookupInputs(
  page: Page,
  selection: Selection,
  path: string,
  owners: Map<string, string>,
  inputs: Map<string, string>,
): TypedError[] {
  const lookup = selection.parentLookup;
  const errors: TypedError[] = [];
  const source = page.dataSources[lookup.source];
  if (owners.has(lookup.source)) {
    errors.push(issue(`${path}/source`, '父级定位查询必须专属当前模板'));
  }
  owners.set(lookup.source, path);
  if (!completeQuery(page, lookup.source) || !rawString(page, lookup.source, lookup.field)) {
    errors.push(
      issue(
        `${path}/source`,
        '父级定位必须是无 compute/结果绑定/窗口的 complete 普通查询，输出原始 string 维度',
      ),
    );
  }
  if (
    lookup.filters.some((id): boolean => !lookup.bindings[id]) ||
    Object.keys(lookup.bindings).some((id): boolean => !lookup.filters.includes(id))
  ) {
    errors.push(issue(`${path}/bindings`, '必须且只能绑定定位声明的全部私有输入'));
  }
  const selected = Object.values(lookup.bindings).filter(
    (b): boolean => b.source === 'filter' && b.id === selection.filter && !b.part,
  );
  if (selected.length !== 1) {
    errors.push(issue(`${path}/bindings`, '父级定位必须恰好绑定一次所选子级值'));
  }
  for (const id of lookup.filters) {
    errors.push(...lookupInputErrors(page, lookup, { id, path }, inputs, source));
  }
  return errors;
}
interface LookupInputLocation {
  id: string;
  path: string;
}

function lookupInputErrors(
  page: Page,
  lookup: Selection['parentLookup'],
  { id, path }: LookupInputLocation,
  inputs: Map<string, string>,
  source: Page['dataSources'][string],
): TypedError[] {
  const errors: TypedError[] = [];
  const f = page.filters?.find((candidate): boolean => candidate.id === id);
  const b = lookup.bindings[id];
  if (inputs.has(id)) {
    errors.push(issue(`${path}/filters`, '定位输入必须专属当前模板'));
  }
  inputs.set(id, lookup.source);
  if (!isHiddenFlatDimensionFilter(f)) {
    errors.push(issue(`${path}/filters`, '定位私有输入必须是隐藏非层级 dimension'));
  }
  if (!sourceFilterIds(source).includes(id)) {
    errors.push(issue(`${path}/filters`, '定位输入必须被查询显式消费'));
  }
  if (!b || !lookupBindingExists(page, b, lookup.filters)) {
    errors.push(issue(`${path}/bindings`, '定位绑定必须引用合法公共筛选或页面参数'));
  }
  return errors;
}
function lookupBindingExists(page: Page, b: NavigationBinding, privateIds: string[]): boolean {
  if (b.source === 'row') {
    return false;
  }
  if (b.source === 'param') {
    return !!page.params?.some((p): boolean => p.id === b.id);
  }
  return !privateIds.includes(b.id) && !!page.filters?.some((f): boolean => f.id === b.id);
}
/** New invariants are confined to explicitly enabled hierarchy selection. */
export function hierarchySelectionErrors(
  page: Page,
  table: TableComponent,
  path: string,
  owners: Map<string, string>,
  inputs: Map<string, string>,
): TypedError[] {
  const expansion = table.props.rowExpansion;
  if (!expansion) {
    return [];
  }
  const s = expansion.selection;
  const errors: TypedError[] = [];
  if (
    expansion.data.type === 'query' &&
    !s &&
    Object.values(expansion.data.bindings).some((b): boolean => b.source === 'selection')
  ) {
    errors.push(issue(`${path}/data/bindings`, '私有 selection 输入要求显式层级联动'));
  }
  if (!s) {
    return errors;
  }
  const context = {
    page,
    table,
    path,
    expansion,
    selection: s,
  };
  errors.push(...selectionDeclarationErrors(context), ...childSelectionErrors(context));
  errors.push(...lookupInputs(page, s, `${path}/selection/parentLookup`, owners, inputs));
  return errors;
}
function standardRegionHierarchy(
  page: Page,
  filter: NonNullable<Page['filters']>[number],
): boolean {
  if (filter.type !== 'dimension' || filter.id !== 'region' || !usesIocRegion(page)) {
    return false;
  }
  const levels = filter.hierarchy ?? [];
  const standard = standardIocRegionFilter().hierarchy ?? [];
  return (
    levels.length === standard.length &&
    standard.every(
      (level, index): boolean =>
        level.id === levels[index].id && level.dimension === levels[index].dimension,
    )
  );
}
function validHierarchyLevels(
  page: Page,
  parent: string,
  child: string,
  filter?: NonNullable<Page['filters']>[number],
): boolean {
  if (!filter || filter.type !== 'dimension') {
    return false;
  }
  const levels = standardRegionHierarchy(page, filter)
    ? filter.hierarchy?.slice(1)
    : filter.hierarchy;
  return (
    filter.selection?.mode === 'single' &&
    filter.treeSelection === 'level' &&
    levels?.length === 2 &&
    levels[0].id === parent &&
    levels[1].id === child
  );
}
function selectionDeclarationErrors(context: SelectionContext): TypedError[] {
  const { page, table, path, expansion, selection: s } = context;
  const errors: TypedError[] = [];
  const f = page.filters?.find((candidate): boolean => candidate.id === s.filter);
  if (!validHierarchyLevels(page, s.parentLevel, s.childLevel, f)) {
    errors.push(
      issue(
        `${path}/selection/filter`,
        '层级联动要求显式单选的两层结构树，或 IOC 标准三层 Region 的地区部与代表处',
      ),
    );
  }
  if (expansion.data.type !== 'query') {
    errors.push(issue(`${path}/selection`, '层级联动仅用于 query 子表格'));
  }
  if (
    !completeQuery(page, table.data.main, true) ||
    table.props.pagination?.mode === 'query' ||
    !rawString(page, table.data.main, s.parentField)
  ) {
    errors.push(
      issue(
        `${path}/selection/parentField`,
        '父表要求完整普通查询、本地视图与原始 string 父级维度',
      ),
    );
  }
  const forbidden = [
    s.filter,
    ...s.parentLookup.filters,
    ...(expansion.data.type === 'query' ? expansion.data.filters : []),
  ];
  if (
    sourceFilterIds(page.dataSources[table.data.main]).some((id): boolean => forbidden.includes(id))
  ) {
    errors.push(issue(`${path}/selection`, '完整父汇总不能绑定层级筛选或私有输入'));
  }
  return errors;
}
function childSelectionErrors(context: SelectionContext): TypedError[] {
  const { page, path, expansion, selection: s } = context;
  const errors: TypedError[] = [];
  if (expansion.data.type === 'query') {
    const input = expansion.data;
    const bindings = Object.values(input.bindings);
    if (
      bindings.filter((b): boolean => b.source === 'selection').length !== 1 ||
      !bindings.some((b): boolean => b.source === 'row' && b.field === s.parentField)
    ) {
      errors.push(
        issue(`${path}/data/bindings`, '子表必须绑定父级匹配字段与恰好一个私有 selection 输入'),
      );
    }
    if (sourceFilterIds(page.dataSources[input.source]).includes(s.filter)) {
      errors.push(issue(`${path}/data/source`, '子查询不能同时直接绑定层级筛选'));
    }
    for (const id of input.filters) {
      if (input.bindings[id]?.source === 'selection') {
        const f = page.filters?.find((candidate): boolean => candidate.id === id);
        if (!isHiddenFlatDimensionFilter(f)) {
          errors.push(issue(`${path}/data/bindings`, 'selection 只能绑定隐藏非层级 dimension'));
        }
      }
    }
  }
  return errors;
}
export function hierarchyExportErrors(table: TableComponent, path: string): TypedError[] {
  const config = table.props.toolbar?.export?.rowExpansion;
  if (!config) {
    return [];
  }
  if (!table.props.rowExpansion?.selection) {
    return [issue(`${path}/toolbar/export/rowExpansion`, '完整父子导出要求显式层级联动')];
  }
  const visible = columnMainFields(table.props.columns);
  if (
    new Set(config.parentFields).size !== config.parentFields.length ||
    config.parentFields.some((id): boolean => !visible.has(id))
  ) {
    return [
      issue(`${path}/toolbar/export/rowExpansion/parentFields`, '父关联列必须是去重的父表字段列'),
    ];
  }
  return [];
}
