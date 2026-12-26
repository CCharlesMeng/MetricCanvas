import { escapePointer } from '../../json-pointer';
import { ownEntry } from '../../own-entry';
import { isFoldingOperator } from '../../compute';
import { resolveDataSourceFields } from '../../query/data-source';
import type { TypedError } from '../../errors';
import { semanticSchemaError } from '../../semantic-schema-error';
import { fieldName as fieldNameOf, type FieldDefinition } from '../../fields/field';
import type { FilterDeclaration } from '../../filters/filter';
import type { Component, Page, TableColumnNode } from '../../page';
import { tableDefaultSortErrors } from '../../table/default-sort';
import { tableSearchErrors } from '../../table/validation';
import { tableAlignedSlots, tablePinnedErrors } from '../../table/table-pinned';
import {
  actionErrors,
  bindingChecker,
  bindingKey,
  checkColorRule,
  resolveBinding,
  type BindingCheck,
  type ComponentValidationContext,
} from '../bindings';
import { schemaError } from '../helpers';

function checkTableExpand(
  component: Extract<Component, { type: 'table' }>,
  componentPath: string,
  errors: TypedError[],
): void {
  if (!component.props.expand) {
    return;
  }
  if (
    !/^\/sections\/\d+\/components\/\d+$/.test(componentPath) ||
    component.layout.layer === 'backdrop'
  ) {
    errors.push(
      schemaError(`${componentPath}/props/expand`, 'expand 只适用于页面正文分区的顶层表格'),
    );
  }
}

function checkNumericPresentationColumn(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'table' }>,
  column: Exclude<TableColumnNode, { kind: 'group' }>,
  path: string,
): void {
  const properties = (['arrowRule', 'absoluteDisplayLimit'] as const).filter(
    (key): boolean => column[key] !== undefined,
  );
  if (!properties.length) {
    return;
  }
  const resolved = resolveBinding(ctx.page, component, column.field);
  if ('error' in resolved || ['number', 'money'].includes(resolved.field.type)) {
    return;
  }
  for (const key of properties) {
    ctx.errors.push(schemaError(`${path}/${key}`, `${key} 只支持 number 或 money 字段`));
  }
}

function checkNumberRangeColumn(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'table' }>,
  column: Exclude<TableColumnNode, { kind: 'group' }>,
  path: string,
): void {
  if (column.filterable?.mode !== 'numberRange') {
    return;
  }
  const resolved = resolveBinding(ctx.page, component, column.field);
  if (
    !('error' in resolved) &&
    (resolved.field.role !== 'measure' || !['number', 'money'].includes(resolved.field.type))
  ) {
    ctx.errors.push(schemaError(`${path}/filterable`, '数值范围只允许 number/money 度量'));
  }
}

function hasConflictingColumnAction(column: Exclude<TableColumnNode, { kind: 'group' }>): boolean {
  if (!column.openDetail && !column.navigate) {
    return false;
  }
  if (!column.link || column.selection) {
    return true;
  }
  return Boolean(column.openDetail && column.navigate);
}

function checkTableColumnPresentation(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'table' }>,
  columns: TableColumnNode[],
  basePath: string,
  check: BindingCheck,
): void {
  columns.forEach((column, index): void => {
    const path = `${basePath}/${index}`;
    if (column.kind === 'group') {
      checkTableColumnPresentation(ctx, component, column.children, `${path}/children`, check);
      return;
    }
    checkNumberRangeColumn(ctx, component, column, path);
    checkNumericPresentationColumn(ctx, component, column, path);
    if (column.colorRule) {
      checkColorRule(
        ctx,
        column.field,
        path,
        column.visual === 'signed' || column.dangerValues !== undefined,
      );
    }
    if (hasConflictingColumnAction(column)) {
      ctx.errors.push(
        schemaError(path, '列动作要求 link，且 navigate/openDetail/selection 不得冲突'),
      );
    }
    if (!column.openDetail) {
      return;
    }
    if (!column.link || column.selection) {
      ctx.errors.push(schemaError(`${path}/openDetail`, '列详情要求 link 且不得与 selection 同用'));
    }
    ctx.errors.push(
      ...actionErrors(path, ctx.page, component, check, [{ on: 'click', openDetail: column.openDetail }]),
    );
  });
}

export function validateTable(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'table' }>,
): void {
  const check = bindingChecker(ctx);
  checkTableExpand(component, ctx.componentPath, ctx.errors);
  checkTableColumnPresentation(
    ctx,
    component,
    component.props.columns,
    `${ctx.componentPath}/props/columns`,
    check,
  );
  ctx.errors.push(
    ...tableSearchErrors(ctx.page, component, ctx.componentPath),
    ...tableDefaultSortErrors(ctx.page, component, ctx.componentPath),
  );
  ctx.errors.push(...tableDataErrors(ctx.page, component, ctx.componentPath));
  ctx.errors.push(...tablePresentationErrors(ctx.page, component, ctx.componentPath));
  ctx.errors.push(
    ...tableColumnErrors(
      component.props.columns,
      ctx.componentPath,
      check,
      new Map(
        (ctx.page.filters ?? []).map((filter): [string, FilterDeclaration] => [filter.id, filter]),
      ),
    ),
  );
  ctx.errors.push(
    ...actionErrors(ctx.componentPath, ctx.page, component, check, component.props.actions),
  );
}

function tableDataErrors(
  page: Page,
  component: Extract<Component, { type: 'table' }>,
  componentPath: string,
): TypedError[] {
  const slots = tableAlignedSlots(component);
  if (slots.length <= 1) {
    return tablePinnedErrors(page, component, componentPath);
  }
  const rowKey = component.props.rowKey;
  if (!rowKey) {
    return [
      semanticSchemaError(
        `${componentPath}/props/rowKey`,
        '多数据槽表格必须声明 rowKey',
        'TABLE_MULTI_SLOT_MISSING_ROW_KEY',
      ),
    ];
  }

  const errors: TypedError[] = tablePinnedErrors(page, component, componentPath);
  let expectedType: FieldDefinition['type'] | undefined;
  for (const [slot, sourceId] of slots) {
    const source = page.dataSources[sourceId];
    if (!source) {
      continue;
    }
    const field = ownEntry(resolveDataSourceFields(source), rowKey);
    const path = `${componentPath}/data/${escapePointer(slot)}`;
    if (!field) {
      errors.push(
        schemaError(path, `数据槽 ${slot} 的数据源 ${sourceId} 缺少 rowKey 字段:${rowKey}`),
      );
      continue;
    }
    if (field.role !== 'dimension') {
      errors.push(schemaError(path, `rowKey 字段 ${rowKey} 的 role 必须为 dimension`));
    }
    if (expectedType === undefined) {
      expectedType = field.type;
      continue;
    }
    if (field.type !== expectedType) {
      errors.push(
        schemaError(path, `rowKey 字段 ${rowKey} 的类型必须一致:${expectedType}/${field.type}`),
      );
    }
  }
  return errors;
}

/**
 * 表格呈现能力的判定(ADR-0049)。
 *
 * 行类别字段在计算层与表格之间是一份跨层契约:算子产出什么标记、表格认
 * 哪些标记,两侧必须同时校验,否则会出现「算出了合计行却渲染成普通明细行」
 * 这种只能靠肉眼发现的偏差。因此这里要求行类别字段确由该数据源上的折叠
 * 算子写入,而不只是「存在这么一个字段」。
 */
function tablePresentationErrors(
  page: Page,
  component: Extract<Component, { type: 'table' }>,
  componentPath: string,
): TypedError[] {
  const errors: TypedError[] = [];
  const source = page.dataSources[component.data.main];
  if (!source) {
    return errors;
  }
  const fields = resolveDataSourceFields(source);

  const { rowKindField, mergeBy } = component.props;
  if (rowKindField !== undefined) {
    const path = `${componentPath}/props/rowKindField`;
    const field = ownEntry(fields, rowKindField);
    if (!field) {
      errors.push(
        schemaError(path, `行类别字段 ${rowKindField} 不在数据源 ${component.data.main} 中`),
      );
    } else {
      const written = (source.compute ?? []).some(
        (operator): boolean =>
          isFoldingOperator(operator) && operator.rowKind.field === rowKindField,
      );
      if (!written) {
        errors.push(
          schemaError(
            path,
            `行类别字段 ${rowKindField} 没有任何折叠算子写入；小计与合计由计算阶段产出，表格只识别不计算`,
          ),
        );
      }
    }
  }

  if (mergeBy !== undefined) {
    const path = `${componentPath}/props/mergeBy`;
    const merged = buildTableLeafFields(component.props.columns);
    if (!merged.includes(mergeBy)) {
      errors.push(schemaError(path, `mergeBy 必须是表格已声明的列字段:${mergeBy}`));
    }
  }
  return errors;
}

function buildTableLeafFields(columns: TableColumnNode[]): string[] {
  return columns.flatMap((column): string[] =>
    column.kind === 'group' ? buildTableLeafFields(column.children) : [fieldNameOf(column.field)],
  );
}

function tableSelectionLevelErrors(
  path: string,
  target?: FilterDeclaration,
  level?: string,
): TypedError[] {
  if (level === undefined || target?.type !== 'dimension') {
    return [];
  }
  return target.hierarchy?.some((item): boolean => item.id === level)
    ? []
    : [schemaError(path, '单元格选择层级必须引用目标筛选器已声明的 hierarchy 层级')];
}

interface ColumnValidation {
  check: BindingCheck;
  filters: ReadonlyMap<string, FilterDeclaration>;
  seen: Set<string>;
  errors: TypedError[];
}

function visitTableColumnNode(
  column: TableColumnNode,
  path: string,
  validation: ColumnValidation,
): void {
  if (column.kind === 'group') {
    column.children.forEach((child, index): void =>
      visitTableColumnNode(child, `${path}/children/${index}`, validation),
    );
    return;
  }
  const { check, filters, seen, errors } = validation;
  check(column.field, `${path}/field`, undefined, 'semanticHtml');
  if (column.secondaryField) {
    check(column.secondaryField, `${path}/secondaryField`);
  }
  if (column.badgeField) {
    check(column.badgeField, `${path}/badgeField`);
  }
  checkColumnSelectionWrites(column, path, check, filters, errors);
  const key = bindingKey(column.field);
  if (seen.has(key)) {
    errors.push(schemaError(`${path}/field`, `表格列字段绑定重复:${key}`));
  }
  seen.add(key);
  if (column.filterable) {
    check(
      column.field,
      `${path}/filterable`,
      column.filterable.mode === 'numberRange' ? 'measure' : 'dimension',
    );
  }
}

function checkColumnSelectionWrites(
  column: Exclude<TableColumnNode, { kind: 'group' }>,
  path: string,
  check: BindingCheck,
  filters: ReadonlyMap<string, FilterDeclaration>,
  errors: TypedError[],
): void {
  for (const [filterId, write] of Object.entries(column.selection?.writes ?? {})) {
    const target = filters.get(filterId);
    const writePath = `${path}/selection/writes/${escapePointer(filterId)}`;
    if (!target) {
      errors.push(schemaError(writePath, `写入了未声明的筛选器:${filterId}`));
    }
    if (target && target.type !== 'dimension') {
      errors.push(schemaError(writePath, `单元格选择只能写入 dimension 筛选器:${filterId}`));
    }
    errors.push(...tableSelectionLevelErrors(`${writePath}/level`, target, write.level));
    if ('field' in write) {
      check(write.field, `${writePath}/field`);
    }
  }
}

function tableColumnErrors(
  columns: TableColumnNode[],
  componentPath: string,
  check: BindingCheck,
  filters: ReadonlyMap<string, FilterDeclaration>,
): TypedError[] {
  const errors: TypedError[] = [];
  const seen = new Set<string>();
  const validation = { check, filters, seen, errors };
  columns.forEach((column, index): void =>
    visitTableColumnNode(column, `${componentPath}/props/columns/${index}`, validation),
  );
  return errors;
}
