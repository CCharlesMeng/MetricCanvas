import { tableColumnLeaves as tableLeafColumns } from './columns';
export { tableColumnLeaves as tableLeafColumns } from './columns';
import {
  fieldSlot,
  fieldBindingLeaves,
  fieldName,
  type FieldBinding,
  type FieldDefinition,
} from '../fields/field';
import type { Page, TableComponent, TableColumn } from '../page';
import { resolveDataSourceFields } from '../query/data-source';
import { conditionSourceIds } from '../query/data-source-references';
import { queryLeaves } from '../query/query-selection';
import type { TypedError } from '../errors';

export function tablePinnedSlots(props: Pick<TableComponent['props'], 'pinnedTop'>): string[] {
  const pinned = props.pinnedTop;
  if (!pinned) {
    return [];
  }
  if ('byMember' in pinned) {
    return Object.values(pinned.byMember);
  }
  return [pinned.data, ...(pinned.additionalData ?? [])];
}
export function tablePinnedMemberSlots(
  props: Pick<TableComponent['props'], 'pinnedTop'>,
): Record<string, string> | undefined {
  return props.pinnedTop && 'byMember' in props.pinnedTop ? props.pinnedTop.byMember : undefined;
}
export function tablePinnedFollowsFilters(
  props: Pick<TableComponent['props'], 'pinnedTop'>,
): boolean {
  return props.pinnedTop?.followFilters === true;
}
export function tablePinnedSumField(
  column: Pick<TableColumn, 'field' | 'pinnedTop'>,
): string | undefined {
  if (!column.pinnedTop || !('sum' in column.pinnedTop) || column.pinnedTop.sum === undefined) {
    return undefined;
  }
  return column.pinnedTop.sum === true ? fieldName(column.field) : column.pinnedTop.sum;
}
export function tableAlignedSlots(table: TableComponent): [string, string][] {
  const pinned = new Set(tablePinnedSlots(table.props));
  return Object.entries(table.data).filter(([slot]): boolean => !pinned.has(slot));
}
function slotFieldDefinition(
  page: Page,
  table: TableComponent,
  slot: string,
  field: string,
): FieldDefinition | undefined {
  const source = page.dataSources[table.data[slot]];
  return source && resolveDataSourceFields(source)[field];
}
function bindingDefinition(
  page: Page,
  table: TableComponent,
  binding: FieldBinding,
): FieldDefinition | undefined {
  return slotFieldDefinition(page, table, fieldSlot(binding), fieldName(binding));
}
function semantics(field: FieldDefinition): string {
  return JSON.stringify([
    field.type,
    field.role,
    'currency' in field ? field.currency : null,
    'unit' in field ? field.unit : null,
  ]);
}
function isNumericMeasure(field: FieldDefinition | undefined): field is FieldDefinition {
  return field?.role === 'measure' && (field.type === 'number' || field.type === 'money');
}
function pinnedSumErrors(
  page: Page,
  table: TableComponent,
  column: TableColumn,
  path: string,
): TypedError[] {
  const byMember = tablePinnedMemberSlots(table.props);
  if (!byMember) {
    return [error(`${path}/sum`, 'sum 置顶聚合需要表级 pinnedTop.byMember')];
  }
  const targetField = tablePinnedSumField(column);
  if (targetField === undefined) {
    return [];
  }
  const bodySemantics = fieldBindingLeaves(column.field)
    .map((leaf): FieldDefinition | undefined => bindingDefinition(page, table, leaf))
    .filter((f): f is FieldDefinition => f !== undefined)
    .map(semantics);
  const errors: TypedError[] = [];
  for (const [memberId, slot] of Object.entries(byMember)) {
    const field = slotFieldDefinition(page, table, slot, targetField);
    if (!isNumericMeasure(field)) {
      errors.push(
        error(`${path}/sum`, `成员 ${memberId} 的置顶槽缺少可加数值度量字段:${targetField}`),
      );
      continue;
    }
    if (bodySemantics.some((expected): boolean => expected !== semantics(field))) {
      errors.push(
        error(`${path}/sum`, `成员 ${memberId} 的置顶字段 ${targetField} 与明细列语义不一致`),
      );
    }
  }
  return errors;
}
function pinnedRatioErrors(
  page: Page,
  table: TableComponent,
  column: TableColumn,
  path: string,
): TypedError[] {
  const byMember = tablePinnedMemberSlots(table.props);
  if (!byMember) {
    return [error(`${path}/ratio`, 'ratio 置顶聚合需要表级 pinnedTop.byMember')];
  }
  if (!column.pinnedTop || !('ratio' in column.pinnedTop) || !column.pinnedTop.ratio) {
    return [];
  }
  const [numName, denName] = column.pinnedTop.ratio;
  const errors: TypedError[] = [];
  const bodyInvalid = fieldBindingLeaves(column.field).some((leaf): boolean => {
    const def = bindingDefinition(page, table, leaf);
    return def !== undefined && (def.role !== 'measure' || def.type !== 'number');
  });
  if (bodyInvalid) {
    errors.push(error(`${path}/ratio`, 'ratio 置顶列对应的明细字段必须是 number 度量'));
  }
  const numSemantics = new Set<string>();
  const denSemantics = new Set<string>();
  for (const [memberId, slot] of Object.entries(byMember)) {
    const num = slotFieldDefinition(page, table, slot, numName);
    const den = slotFieldDefinition(page, table, slot, denName);
    if (!isNumericMeasure(num)) {
      errors.push(error(`${path}/ratio`, `成员 ${memberId} 的置顶槽缺少分子度量字段:${numName}`));
    } else {
      numSemantics.add(semantics(num));
    }
    if (!isNumericMeasure(den)) {
      errors.push(error(`${path}/ratio`, `成员 ${memberId} 的置顶槽缺少分母度量字段:${denName}`));
    } else {
      denSemantics.add(semantics(den));
    }
  }
  if (numSemantics.size > 1 || denSemantics.size > 1) {
    errors.push(error(`${path}/ratio`, 'ratio 置顶的分子或分母字段在各成员置顶槽中的语义必须一致'));
  }
  return errors;
}
function pinnedFieldBindingErrors(
  page: Page,
  table: TableComponent,
  column: TableColumn,
  pinned: Extract<NonNullable<TableColumn['pinnedTop']>, { field: FieldBinding }>,
  path: string,
): TypedError[] {
  const errors: TypedError[] = [];
  for (const key of ['field', 'secondaryField', 'badgeField'] as const) {
    const binding = pinned[key];
    if (!binding) {
      continue;
    }
    for (const leaf of fieldBindingLeaves(binding)) {
      const slot = typeof leaf === 'string' ? 'main' : leaf.data;
      const field = bindingDefinition(page, table, leaf);
      if (!tablePinnedSlots(table.props).includes(slot) || !field) {
        errors.push(error(path + '/' + key, '置顶字段必须引用已声明的置顶槽及有效字段'));
      }
      const body = column[key];
      if (!field || !body) {
        continue;
      }
      for (const bodyLeaf of fieldBindingLeaves(body)) {
        const original = bindingDefinition(page, table, bodyLeaf);
        if (original && semantics(original) !== semantics(field)) {
          errors.push(
            error(path + '/' + key, '置顶字段与对应明细字段的类型、角色、币种和单位必须一致'),
          );
        }
      }
    }
  }
  return errors;
}
function pinnedBindingErrors(
  page: Page,
  table: TableComponent,
  column: TableColumn,
  path: string,
): TypedError[] {
  const pinned = column.pinnedTop;
  if (!pinned) {
    return [];
  }
  if ('sum' in pinned && pinned.sum !== undefined) {
    return pinnedSumErrors(page, table, column, path);
  }
  if ('ratio' in pinned && pinned.ratio !== undefined) {
    return pinnedRatioErrors(page, table, column, path);
  }
  if ('text' in pinned && pinned.text !== undefined) {
    return [];
  }
  if (tablePinnedMemberSlots(table.props)) {
    return [error(path, 'byMember 置顶汇总列仅支持 text、sum 或 ratio')];
  }
  return pinnedFieldBindingErrors(page, table, column, pinned, path);
}
function pinnedByMemberErrors(page: Page, table: TableComponent, path: string): TypedError[] {
  const byMember = tablePinnedMemberSlots(table.props);
  if (!byMember) {
    return [];
  }
  const main = page.dataSources[table.data.main];
  const at = `${path}/props/pinnedTop/byMember`;
  if (main?.source.type !== 'pagedUnion') {
    return [error(at, 'byMember 置顶汇总仅支持 pagedUnion 数据源')];
  }
  const declared = new Set(Object.keys(main.source.members));
  const provided = new Set(Object.keys(byMember));
  const errors: TypedError[] = [];
  for (const key of provided) {
    if (!declared.has(key)) {
      errors.push(error(`${at}/${key}`, `未知的 pagedUnion 成员:${key}`));
    }
  }
  for (const key of declared) {
    if (!provided.has(key)) {
      errors.push(error(at, `byMember 缺少 pagedUnion 成员:${key}`));
    }
  }
  return errors;
}
const error = (path: string, message: string): TypedError => ({
  type: 'SCHEMA_ERROR',
  path,
  message,
});
export function tablePinnedErrors(page: Page, table: TableComponent, path: string): TypedError[] {
  const errors: TypedError[] = [...pinnedByMemberErrors(page, table, path)];
  const slots = tablePinnedSlots(table.props);
  tableLeafColumns(table.props.columns).forEach((column, index): void => {
    const at = path + '/props/columns/' + index + '/pinnedTop';
    errors.push(...pinnedBindingErrors(page, table, column, at));
    if (column.pinnedTop && slots.length === 0) {
      errors.push(error(at, '置顶单元格需要声明置顶数据槽'));
    }
    for (const key of ['field', 'secondaryField', 'badgeField'] as const) {
      if (
        column[key] &&
        fieldBindingLeaves(column[key]).some(
          (leaf): boolean => typeof leaf !== 'string' && slots.includes(leaf.data),
        )
      ) {
        errors.push(error(at, '置顶槽不得作为明细对齐字段'));
      }
    }
  });
  if (new Set(slots).size !== slots.length) {
    errors.push(error(path + '/props/pinnedTop', '置顶数据槽不得重复'));
  }
  const ids = slots.map((slot): string => table.data[slot]);
  if (new Set(ids).size !== ids.length) {
    errors.push(error(path + '/props/pinnedTop', '置顶数据槽必须引用不同的独立查询'));
  }
  for (const slot of slots) {
    errors.push(...pinnedSourceErrors(page, table, slot, path));
  }
  return errors;
}
function pinnedSourceErrors(
  page: Page,
  table: TableComponent,
  slot: string,
  path: string,
): TypedError[] {
  const id = table.data[slot];
  const source = page.dataSources[id];
  const at = path + '/props/pinnedTop';
  if (slot === 'main' || !source || id === table.data.main) {
    return [error(at, '置顶行必须引用独立的非 main 数据槽')];
  }
  if (source.source.type !== 'query' || source.source.resultScope !== 'complete') {
    return [error(at, '置顶行需要完整的普通 query 数据源')];
  }
  const errors: TypedError[] = [];
  const dependencies = conditionSourceIds(page, id);
  if (tableAlignedSlots(table).some(([, member]): boolean => dependencies.has(member))) {
    errors.push(error(at, '置顶查询不能依赖明细数据源'));
  }
  if (
    queryLeaves(source.source.query).some((query): boolean => hasWindow(query.body.dsl_list[0]))
  ) {
    errors.push(error(at, '置顶查询不能使用 limit 或 offset 截断结果'));
  }
  return errors;
}
function hasWindow(item: Record<string, unknown>): boolean {
  const order = item.order;
  return !!order && typeof order === 'object' && ('limit' in order || 'offset' in order);
}

/** Consumer constraint: a complete source may supply zero or one pinned row. */
export function pinnedSnapshotError(
  snapshot: import('../query/snapshot').DataSnapshot,
): string | undefined {
  if (snapshot.status === 'loading') {
    return undefined;
  }
  if (snapshot.status === 'error') {
    return '置顶查询失败';
  }
  const count = snapshot.status === 'ready' ? snapshot.rows.length : 0;
  if (count > 1) {
    return '置顶查询必须返回零行或一行';
  }
  if (snapshot.totalCount !== undefined && snapshot.totalCount !== count) {
    return '置顶查询结果不完整或总数不一致';
  }
  return undefined;
}
