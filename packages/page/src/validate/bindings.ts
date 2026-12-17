import { ownEntry } from '../own-entry';
import { valueSourceBinding, type ComponentValueSource } from '../components/component-value';
import { resolveDataSourceFields } from '../query/data-source';
import type { TypedError } from '../errors';
import {
  fieldName as fieldNameOf,
  fieldSlot,
  isDictionaryValueFormat,
  moneyFormatMatchesCurrency,
  staticFieldBinding,
  type FieldBinding,
  type FieldDefinition,
} from '../fields/field';
import {
  deriveComponentCapabilities,
  type Component,
  type ComponentAction,
  type ComponentData,
  type Page,
} from '../page';
import { filterHasObservableConsumer } from '../edit/presentation-policy';
import { matchesFieldValue } from '../query/result-field-contract';
import { schemaError } from './helpers';

export type BindingCheck = (
  binding: FieldBinding,
  path: string,
  expectedRole?: FieldDefinition['role'],
  allowedDetailType?: FieldDefinition['type'],
) => void;

export interface ComponentValidationContext {
  page: Page;
  component: Component;
  componentPath: string;
  filterIds: ReadonlySet<string>;
  errors: TypedError[];
}

function isUnsupportedDictionaryField(
  resolvedBinding: ReturnType<typeof staticFieldBinding>,
  field: FieldDefinition,
): boolean {
  if (typeof resolvedBinding === 'string' || !isDictionaryValueFormat(resolvedBinding.format)) {
    return false;
  }
  return field.type !== 'string' && field.type !== 'number';
}

export function resolveBinding(
  page: Page,
  component: Component,
  binding: FieldBinding,
): { field: FieldDefinition; fieldName: string } | { error: string } {
  const resolvedBinding = staticFieldBinding(binding);
  const slot = fieldSlot(resolvedBinding);
  const fieldName = fieldNameOf(resolvedBinding);
  const sourceId = ownEntry(component.data as ComponentData | undefined, slot);
  if (sourceId === undefined) {
    return { error: `字段绑定引用了组件未声明的数据槽:${slot}` };
  }
  const source = ownEntry(page.dataSources, sourceId);
  if (source === undefined) {
    return { error: `字段绑定的数据槽 ${slot} 指向未知数据源:${sourceId}` };
  }
  const field = ownEntry(resolveDataSourceFields(source), fieldName);
  if (field === undefined) {
    return { error: `字段 ${fieldName} 不在数据槽 ${slot} 的数据源 ${sourceId} 中` };
  }
  if (
    field.type === 'money' &&
    typeof resolvedBinding !== 'string' &&
    !moneyFormatMatchesCurrency(resolvedBinding.format, field.currency)
  ) {
    return { error: '金额格式与静态货币不匹配' };
  }
  if (isUnsupportedDictionaryField(resolvedBinding, field)) {
    return { error: '展示字典格式只支持 string 或 number 字段' };
  }
  return { field, fieldName };
}

export function bindingKey(binding: FieldBinding): string {
  const resolvedBinding = staticFieldBinding(binding);
  return typeof resolvedBinding === 'string'
    ? `main:${resolvedBinding}`
    : `${resolvedBinding.data}:${resolvedBinding.field}`;
}

export function checkColorRule(
  ctx: ComponentValidationContext,
  binding: FieldBinding,
  path: string,
  legacy: boolean,
): void {
  if (legacy) {
    ctx.errors.push(schemaError(`${path}/colorRule`, 'colorRule 不得与旧染色声明同时使用'));
  }
  const resolvedBinding = staticFieldBinding(binding);
  const resolved = resolveBinding(ctx.page, ctx.component, resolvedBinding);
  if (!('error' in resolved) && !['number', 'money'].includes(resolved.field.type)) {
    ctx.errors.push(schemaError(`${path}/colorRule`, 'colorRule 只支持 number 或 money 字段'));
  }
}

export function checkBinding(
  ctx: ComponentValidationContext,
  binding: FieldBinding,
  path: string,
  expectedRole?: FieldDefinition['role'],
  allowedDetailType?: FieldDefinition['type'],
): void {
  const resolvedBinding = staticFieldBinding(binding);
  const resolved = resolveBinding(ctx.page, ctx.component, resolvedBinding);
  if ('error' in resolved) {
    ctx.errors.push(schemaError(path, resolved.error));
    return;
  }
  checkBindingRole(ctx.errors, resolved, path, expectedRole, allowedDetailType);
  if (typeof resolvedBinding !== 'string' && resolvedBinding.match !== undefined) {
    checkBindingMatch(ctx, resolvedBinding.match, `${path}/match`, resolvedBinding.data);
  }
}

function checkBindingRole(
  errors: TypedError[],
  resolved: { field: FieldDefinition; fieldName: string },
  path: string,
  expectedRole?: FieldDefinition['role'],
  allowedDetailType?: FieldDefinition['type'],
): void {
  if (expectedRole !== undefined) {
    if (resolved.field.role !== expectedRole) {
      errors.push(
        schemaError(
          path,
          `字段 ${resolved.fieldName} 的 role 为 ${resolved.field.role}，此处要求 ${expectedRole}`,
        ),
      );
    }
    return;
  }
  if (resolved.field.role === 'detail' && resolved.field.type !== allowedDetailType) {
    errors.push(
      schemaError(
        path,
        allowedDetailType === undefined
          ? `嵌套明细字段 ${resolved.fieldName} 只能由显式支持 detail 的组件属性消费`
          : `此组件属性只支持 ${allowedDetailType} 类型的 detail 字段:${resolved.fieldName}`,
      ),
    );
  }
}

function checkBindingMatch(
  ctx: ComponentValidationContext,
  match: { field: string; equals: unknown },
  matchPath: string,
  data?: string,
): void {
  const matched = resolveBinding(ctx.page, ctx.component, { data, field: match.field });
  if ('error' in matched) {
    ctx.errors.push(schemaError(`${matchPath}/field`, matched.error));
    return;
  }
  if (matched.field.role !== 'dimension') {
    ctx.errors.push(
      schemaError(`${matchPath}/field`, `行匹配字段 ${matched.fieldName} 的 role 必须为 dimension`),
    );
  }
  if (!matchesFieldValue(match.equals, matched.field)) {
    ctx.errors.push(
      schemaError(
        `${matchPath}/equals`,
        `匹配值不符合字段 ${matched.fieldName} 的类型 ${matched.field.type}`,
      ),
    );
  }
}

export function checkValueSource(
  ctx: ComponentValidationContext,
  source: ComponentValueSource,
  path: string,
  key: string,
  role?: FieldDefinition['role'],
): void {
  const binding = valueSourceBinding(source);
  if (binding !== undefined) {
    checkBinding(ctx, binding, `${path}/${key}`, role);
  }
}

export function bindingChecker(ctx: ComponentValidationContext): BindingCheck {
  return (binding, path, expectedRole, allowedDetailType): void =>
    checkBinding(ctx, binding, path, expectedRole, allowedDetailType);
}

export function detailTitleErrors(
  detail: Extract<ComponentAction, { openDetail: unknown }>['openDetail'],
  path: string,
  check: BindingCheck,
): TypedError[] {
  if (detail.title === undefined) {
    return [];
  }
  const errors =
    detail.titleField === undefined
      ? []
      : [schemaError(`${path}/title`, 'title 与 titleField 不得同时声明')];
  if (typeof detail.title !== 'string') {
    detail.title.parts.forEach((part, index): void => {
      if (typeof part !== 'string') {
        check(part.field, `${path}/title/parts/${index}/field`);
      }
    });
  }
  return errors;
}

export function actionErrors(
  componentPath: string,
  page: Page,
  component: Component,
  check: BindingCheck,
  actions?: ComponentAction[],
): TypedError[] {
  if (!actions) {
    return [];
  }
  const errors: TypedError[] = [];
  if (!deriveComponentCapabilities(page, component).live) {
    const hasWriteFilter = actions.some(
      (action): boolean =>
        'writeFilter' in action &&
        !(
          Number(page.schemaVersion.split('.')[1]) >= 34 &&
          filterHasObservableConsumer(page, action.writeFilter)
        ),
    );
    if (hasWriteFilter) {
      errors.push(
        schemaError(
          `${componentPath}/props/actions`,
          'writeFilter 只允许绑定 query 数据源的组件；navigate 与 openDetail 可以挂在 inline 组件上',
        ),
      );
    }
  }
  actions.forEach((action, index): void => {
    const path = `${componentPath}/props/actions/${index}`;
    if ('writeFilter' in action) {
      checkWriteFilterAction(action, path, page, check, errors);
      return;
    }
    if ('openDetail' in action) {
      checkOpenDetailAction(action.openDetail, path, page, check, errors);
    }
  });
  return errors;
}

function checkWriteFilterAction(
  action: Extract<ComponentAction, { writeFilter: string }>,
  path: string,
  page: Page,
  check: BindingCheck,
  errors: TypedError[],
): void {
  const target = (page.filters ?? []).find((filter): boolean => filter.id === action.writeFilter);
  if (!target) {
    errors.push(schemaError(`${path}/writeFilter`, `回写了未声明的筛选器:${action.writeFilter}`));
  }
  if (target && target.type !== 'dimension') {
    errors.push(
      schemaError(`${path}/writeFilter`, `回写目标必须是 dimension 筛选器:${action.writeFilter}`),
    );
  }
  if ('field' in action) {
    check(action.field, `${path}/field`, 'dimension');
  }
}

function checkOpenDetailAction(
  detail: Extract<ComponentAction, { openDetail: unknown }>['openDetail'],
  path: string,
  page: Page,
  check: BindingCheck,
  errors: TypedError[],
): void {
  // 详情浮层读被点那一行,因此每个字段都要能在组件自己的数据槽里解析。
  errors.push(...detailTitleErrors(detail, `${path}/openDetail`, check));
  if (detail.titleField !== undefined) {
    check(detail.titleField, `${path}/openDetail/titleField`);
  }
  if ('fields' in detail) {
    detail.fields.forEach((item, fieldIndex): void => {
      check(item.field, `${path}/openDetail/fields/${fieldIndex}/field`);
    });
    return;
  }
  checkDetailViewBindings(detail, path, page, check, errors);
}

function checkDetailViewBindings(
  detail: Extract<
    Extract<ComponentAction, { openDetail: unknown }>['openDetail'],
    { view: string }
  >,
  path: string,
  page: Page,
  check: BindingCheck,
  errors: TypedError[],
): void {
  const view = page.detailViews?.find((candidate): boolean => candidate.id === detail.view);
  if (!view) {
    errors.push(schemaError(`${path}/openDetail/view`, '详情视图不存在'));
  }
  const required = view?.filters ?? [];
  if (
    required.some((id): boolean => !detail.bindings?.[id]) ||
    Object.keys(detail.bindings ?? {}).some((id): boolean => !required.includes(id))
  ) {
    errors.push(schemaError(`${path}/openDetail/bindings`, '必须且只能绑定详情视图声明的全部参数'));
  }
  for (const binding of Object.values(detail.bindings ?? {})) {
    if (binding.source === 'row') {
      check(binding.field, `${path}/openDetail/bindings`);
      continue;
    }
    if (
      binding.source === 'param' &&
      !page.params?.some((param): boolean => param.id === binding.id)
    ) {
      errors.push(schemaError(path, '详情绑定页面参数不存在'));
      continue;
    }
    if (
      binding.source === 'filter' &&
      !page.filters?.some((filter): boolean => filter.id === binding.id)
    ) {
      errors.push(schemaError(path, '详情绑定页面筛选不存在'));
    }
  }
}
