import { walkPageComponents } from '../../components/component-walk';
import type { TypedError } from '../../errors';
import {
  fieldSlot,
  staticFieldBinding,
  type FieldBinding,
  type FieldDefinition,
} from '../../fields/field';
import {
  metricCardChangeActionErrors,
  metricCardSelectTabErrors,
  metricCardShapeErrors,
} from '../../components/metric-card';
import type { Component, ComponentData, Page } from '../../page';
import {
  actionErrors,
  bindingChecker,
  checkBinding,
  checkColorRule,
  resolveBinding,
  type ComponentValidationContext,
} from '../bindings';
import { schemaError } from '../helpers';

function checkMetricRowLinks(
  rows: Array<{ link?: boolean; action?: unknown }> | undefined,
  rowsKey: 'rows' | 'secondaryRows',
  componentPath: string,
  hasValueAction: boolean,
  errors: TypedError[],
): void {
  rows?.forEach((row, rowIndex): void => {
    if (row.link === true && !row.action && !hasValueAction) {
      errors.push(
        schemaError(
          `${componentPath}/props/${rowsKey}/${rowIndex}/link`,
          '指标值链接必须至少声明一个 navigate 或 openDetail 动作',
        ),
      );
    }
  });
}

function checkMetricRowGroup(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'metricCard' }>,
  rowsKey: 'rows' | 'secondaryRows',
): void {
  (component.props[rowsKey] ?? []).forEach((row, rowIndex): void => {
    const rowPath = `${ctx.componentPath}/props/${rowsKey}/${rowIndex}`;
    ctx.errors.push(...metricCardSelectTabErrors(ctx.page, row, rowPath));
    checkBinding(ctx, row.valueField, `${rowPath}/valueField`, 'measure');
    (row.changes ?? []).forEach((change, changeIndex): void => {
      const changePath = `${rowPath}/changes/${changeIndex}`;
      ctx.errors.push(...metricCardChangeActionErrors(ctx.page, change, changePath));
      checkBinding(ctx, change.field, `${changePath}/field`, 'measure');
      if (change.colorRule) {
        checkColorRule(ctx, change.field, changePath, change.tone !== undefined);
      }
    });
  });
}

export function validateMetricCard(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'metricCard' }>,
): void {
  ctx.errors.push(...metricCardShapeErrors(component.props, ctx.componentPath));
  const hasValueAction =
    component.props.actions?.some(
      (action): boolean => 'navigate' in action || 'openDetail' in action,
    ) ?? false;
  checkMetricRowLinks(component.props.rows, 'rows', ctx.componentPath, hasValueAction, ctx.errors);
  checkMetricRowLinks(
    component.props.secondaryRows,
    'secondaryRows',
    ctx.componentPath,
    hasValueAction,
    ctx.errors,
  );
  checkMetricRowGroup(ctx, component, 'rows');
  checkMetricRowGroup(ctx, component, 'secondaryRows');
  if (component.props.progress) {
    checkBinding(
      ctx,
      component.props.progress.valueField,
      `${ctx.componentPath}/props/progress/valueField`,
      'measure',
    );
  }
  ctx.errors.push(
    ...actionErrors(
      component.props.actions,
      ctx.componentPath,
      ctx.page,
      component,
      ctx.filterIds,
      bindingChecker(ctx),
    ),
  );
}

export function validateKeyValuePanel(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'keyValuePanel' }>,
): void {
  component.props.items.forEach((item, index): void =>
    checkBinding(ctx, item.field, `${ctx.componentPath}/props/items/${index}/field`),
  );
}

export function validateCategoryBreakdown(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'categoryBreakdown' }>,
): void {
  checkBinding(
    ctx,
    component.props.categoryField,
    `${ctx.componentPath}/props/categoryField`,
    'dimension',
  );
  component.props.columns.forEach((column, index): void =>
    checkBinding(ctx, column.field, `${ctx.componentPath}/props/columns/${index}/field`, 'measure'),
  );
  ctx.errors.push(...categorySwatchErrors(ctx.page, component, ctx.componentPath));
}

export function validateFieldText(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'fieldText' }>,
): void {
  checkBinding(
    ctx,
    component.props.field,
    `${ctx.componentPath}/props/field`,
    undefined,
    'semanticHtml',
  );
}

export function validateRankingCard(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'rankingCard' }>,
): void {
  checkBinding(ctx, component.props.nameField, `${ctx.componentPath}/props/nameField`, 'dimension');
  checkBinding(ctx, component.props.valueField, `${ctx.componentPath}/props/valueField`, 'measure');
  if (component.props.changeField) {
    checkBinding(
      ctx,
      component.props.changeField,
      `${ctx.componentPath}/props/changeField`,
      'measure',
    );
  }
  ctx.errors.push(
    ...actionErrors(
      component.props.actions,
      ctx.componentPath,
      ctx.page,
      component,
      ctx.filterIds,
      bindingChecker(ctx),
    ),
  );
}

interface DetailFields {
  itemFields: Record<string, FieldDefinition>;
  detailFieldName: string;
}

function checkDetailItemField(
  { itemFields, detailFieldName }: DetailFields,
  fieldName: string,
  path: string,
  expectedRole: 'dimension' | 'measure',
  errors: TypedError[],
): void {
  const field = itemFields[fieldName];
  if (!field) {
    errors.push(schemaError(path, `嵌套明细字段 ${detailFieldName} 不包含项字段:${fieldName}`));
  } else if (field.role !== expectedRole) {
    errors.push(
      schemaError(
        path,
        `嵌套明细项字段 ${fieldName} 的 role 为 ${field.role}，此处要求 ${expectedRole}`,
      ),
    );
  }
}

function checkRankingDetailRecordList(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'rankingDetailCard' }>,
): void {
  const details = component.props.details;
  if (!details) {
    return;
  }
  const detailsPath = `${ctx.componentPath}/props/details`;
  checkBinding(ctx, details.field, `${detailsPath}/field`, 'detail');
  const resolved = resolveBinding(ctx.page, component, details.field);
  if ('error' in resolved) {
    return;
  }
  if (resolved.field.type !== 'recordList') {
    ctx.errors.push(
      schemaError(
        `${detailsPath}/field`,
        `结构化明细必须绑定 recordList 字段:${resolved.fieldName}`,
      ),
    );
    return;
  }
  const itemFields = resolved.field.items.fields;
  const detailFieldName = resolved.fieldName;
  const fields = { itemFields, detailFieldName };
  checkDetailItemField(
    fields,
    details.titleField,
    `${detailsPath}/titleField`,
    'dimension',
    ctx.errors,
  );
  if (details.valueField) {
    checkDetailItemField(
      fields,
      details.valueField.field,
      `${detailsPath}/valueField/field`,
      'measure',
      ctx.errors,
    );
  }
  if (details.descriptionField) {
    checkDetailItemField(
      fields,
      details.descriptionField,
      `${detailsPath}/descriptionField`,
      'dimension',
      ctx.errors,
    );
  }
}

export function validateRankingDetailCard(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'rankingDetailCard' }>,
): void {
  checkBinding(ctx, component.props.nameField, `${ctx.componentPath}/props/nameField`, 'dimension');
  checkBinding(ctx, component.props.valueField, `${ctx.componentPath}/props/valueField`, 'measure');
  if (component.props.changeField) {
    checkBinding(
      ctx,
      component.props.changeField,
      `${ctx.componentPath}/props/changeField`,
      'measure',
    );
  }
  (component.props.badgeFields ?? []).forEach((field, index): void =>
    checkBinding(ctx, field, `${ctx.componentPath}/props/badgeFields/${index}`, 'dimension'),
  );
  if (component.props.descriptionField) {
    checkBinding(
      ctx,
      component.props.descriptionField,
      `${ctx.componentPath}/props/descriptionField`,
      'dimension',
    );
  }
  if (component.props.semanticDescriptionField) {
    const path = `${ctx.componentPath}/props/semanticDescriptionField`;
    checkBinding(ctx, component.props.semanticDescriptionField, path, 'detail');
    const resolved = resolveBinding(ctx.page, component, component.props.semanticDescriptionField);
    if (!('error' in resolved) && resolved.field.type !== 'semanticHtml') {
      ctx.errors.push(
        schemaError(path, `语义 HTML 说明必须绑定 semanticHtml 字段:${resolved.fieldName}`),
      );
    }
  }
  checkRankingDetailRecordList(ctx, component);
}

/**
 * 分类明细的「同色同序」在协议侧的判定(ADR-0053)。
 *
 * 页面文档只声明两处的类别字段,颜色不进页面文档;色点因此按**类别取值**
 * 在页面共享的类别配色中查得,不按行序或扇区序号查得。开启色点却没有一个
 * 绑同一个类别字段的饼图,「同色」就没有对照物——两边各自按调色板顺序取色
 * 只是「看起来对上了」,数据换一次行序就静默错位。
 */
function categorySwatchErrors(
  page: Page,
  component: Extract<Component, { type: 'categoryBreakdown' }>,
  componentPath: string,
): TypedError[] {
  if (component.props.swatches !== true) {
    return [];
  }
  const own = categoryDomainKey(page, component, component.props.categoryField);
  // 绑定本身有错时不再叠加这条,错误已由字段绑定判定给出。
  if (own === undefined) {
    return [];
  }

  let shared = false;
  walkPageComponents(page, (candidate): void => {
    if (candidate.type !== 'pieChart') {
      return;
    }
    if (categoryDomainKey(page, candidate, candidate.props.categoryField) === own) {
      shared = true;
    }
  });
  if (shared) {
    return [];
  }
  return [
    schemaError(
      `${componentPath}/props/swatches`,
      `色点按类别取值取色，要求同页有饼图绑定同一个类别字段:${own} 没有配对的饼图；不需要与扇区同色时去掉 swatches`,
    ),
  ];
}

/** 类别域的同一性:同一个页面数据源上的同一个字段才算同一批类别取值。 */
function categoryDomainKey(
  page: Page,
  component: Component,
  binding: FieldBinding,
): string | undefined {
  const resolvedBinding = staticFieldBinding(binding);
  const resolved = resolveBinding(page, component, resolvedBinding);
  if ('error' in resolved) {
    return undefined;
  }
  const slotBinding = staticFieldBinding(resolvedBinding);
  const slot = fieldSlot(slotBinding);
  const sourceId = (component.data as ComponentData | undefined)?.[slot];
  return sourceId === undefined ? undefined : `${sourceId}.${resolved.fieldName}`;
}
