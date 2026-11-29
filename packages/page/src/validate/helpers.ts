import type { ErrorObject } from 'ajv';
import { walkDocumentComponents } from '../component-walk';
import type { TypedError } from '../errors';
import type { FilterDeclaration } from '../filter';
import {
  pageParamDeclarations as normalizeParams,
  type GroupedPageParams,
  type PageParamDeclaration
} from '../page-param';
import { compositeCardChildTypes } from '../schema/component';

export function schemaError(path: string, message: string): TypedError {
  return { type: 'SCHEMA_ERROR', path, message };
}

export function typedError(
  type: TypedError['type'],
  path: string,
  message: string
): TypedError {
  return { type, path, message };
}

export function escapePointer(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

export function jsonRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export function dqeMetricNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string') return [item];
    if (
      typeof item === 'object' &&
      item !== null &&
      !Array.isArray(item) &&
      'formula' in item &&
      typeof item.formula === 'string' &&
      item.formula.trim().length > 0 &&
      !('name' in item) &&
      'alias' in item &&
      typeof item.alias === 'string' &&
      item.alias.trim().length > 0
    ) {
      return [item.alias];
    }
    return [];
  });
}

export function toTypedError(error: ErrorObject): TypedError {
  if (
    (error.keyword === 'minItems' || error.keyword === 'maxItems') &&
    error.instancePath.endsWith('/dsl_list') &&
    error.params.limit === 1 &&
    typeof error.params.actualCount === 'number'
  ) {
    return schemaError(
      error.instancePath,
      `每个查询定义必须且只能包含 1 条查询，当前为 ${error.params.actualCount} 条。请将多条查询拆为独立页面数据源，再按需关联展示。`
    );
  }
  if (error.keyword === 'required') {
    const missing = (error.params as { missingProperty: string }).missingProperty;
    return schemaError(`${error.instancePath}/${escapePointer(missing)}`, `缺少必填字段 ${missing}`);
  }
  if (error.keyword === 'additionalProperties') {
    const extra = (error.params as { additionalProperty: string }).additionalProperty;
    return schemaError(
      `${error.instancePath}/${escapePointer(extra)}`,
      `存在未定义字段 ${extra}(拼写错误?)`
    );
  }
  if (error.keyword === 'enum') {
    return schemaError(
      error.instancePath || '/',
      `取值不在允许范围:${JSON.stringify((error.params as { allowedValues: unknown[] }).allowedValues)}`
    );
  }
  return schemaError(error.instancePath || '/', error.message ?? '结构不合法');
}

/**
 * 少数几处形状由结构自己说不清楚:版本枚举失配读起来像「取值不在允许范围」,
 * 判别联合失配在 ajv 侧摊成一堆 anyOf 分支错误。这些位置先给出定位到位的
 * 引导错误,再把它们已经解释过的那段结构噪声去掉。
 */
export function withoutGuidedPaths(
  structural: TypedError[],
  guided: TypedError[]
): TypedError[] {
  return structural.filter(
    (error) =>
      !guided.some(
        (hint) => error.path === hint.path || error.path.startsWith(`${hint.path}/`)
      )
  );
}

/**
 * 可选参数缺失时引用处整体消失,必填文本属性因此不能引用可选参数。
 * 这条规则不需要一张按位置枚举的必填性表:代入可选参数缺席后再做一次
 * 结构复检,缺了必填属性的文档自然过不去,这里只补上原因。
 */
export function optionalParamHint(): TypedError {
  return schemaError(
    '/params',
    '可选页面参数缺失时引用处整体消失；必填文本属性只能引用必需参数'
  );
}

export function pageParamDeclarations(document: unknown): PageParamDeclaration[] {
  const params = (document as { params?: unknown } | null)?.params;
  return normalizeParams(params as GroupedPageParams | PageParamDeclaration[] | undefined);
}

export function filterDeclarations(document: unknown): FilterDeclaration[] {
  const filters = (document as { filters?: unknown } | null)?.filters;
  return Array.isArray(filters) ? (filters as FilterDeclaration[]) : [];
}

/**
 * 组合卡的四条结构不变量(ADR-0053)。它们都在结构校验的接缝上判定,读的是
 * **原始文档**:白名单由判别联合表达,失配后 ajv 只会说某个分支不匹配,说不出
 * 「这个子组件类型不在白名单里」。
 *
 * 纯容器与至少一个子组件同样在这里,理由一致——`additionalProperties` 与
 * `minItems` 的原文都不解释为什么。
 */
export function compositeCardStructureErrors(document: unknown): TypedError[] {
  const errors: TypedError[] = [];
  walkDocumentComponents(document, (component, path) => {
    if (component.type !== 'compositeCard') return;
    checkCompositeCardNode(component, path, errors);
  });
  return errors;
}

function checkCompositeCardNode(
  component: Record<string, unknown>,
  path: string,
  errors: TypedError[]
): void {
  if (component.data !== undefined) {
    errors.push(
      schemaError(
        `${path}/data`,
        '组合卡是纯容器，自己不承载数据，不得声明 data；数据由子组件各自声明'
      )
    );
  }
  const props = component.props as Record<string, unknown> | undefined;
  if (props?.actions !== undefined) {
    errors.push(
      schemaError(
        `${path}/props/actions`,
        '组合卡是纯容器，不承载交互，不得声明 actions；卡里哪个数字可点由那个数字所属的子组件自己声明'
      )
    );
  }
  const children = props?.components;
  if (!Array.isArray(children)) return;
  if (children.length === 0) {
    errors.push(schemaError(`${path}/props/components`, '组合卡至少要有一个子组件'));
    return;
  }
  children.forEach((candidate, index) => checkCompositeCardChild(candidate, `${path}/props/components/${index}`, errors));
}

function checkCompositeCardChild(candidate: unknown, path: string, errors: TypedError[]): void {
  const childType = (candidate as { type?: unknown } | null)?.type;
  if (typeof childType !== 'string') return;
  if (childType === 'compositeCard' || childType === 'tabContainer') {
    errors.push(
      schemaError(
        path,
        `组合卡内不得再嵌套容器组件:${childType}；组合卡内只接受其白名单中的普通子组件`
      )
    );
    return;
  }
  if (!compositeCardChildTypes.includes(childType)) {
    errors.push(
      schemaError(
        path,
        `组合卡子组件不在白名单内:${childType}；当前只准入 ${compositeCardChildTypes.join(' / ')}`
      )
    );
  }
}

export function tabContainerStructureErrors(document: unknown): TypedError[] {
  const errors: TypedError[] = [];
  walkDocumentComponents(document, (component, path) => {
    if (component.type !== 'tabContainer') return;
    const tabs = (
      component.props as
        | { tabs?: Array<{ component?: { type?: string }; components?: Array<{ type?: string }> }> }
        | undefined
    )?.tabs;
    if (!Array.isArray(tabs)) return;
    tabs.forEach((tab, index) => {
      const children = tab?.component
        ? [tab.component]
        : Array.isArray(tab?.components)
          ? tab.components
          : [];
      children.forEach((child, childIndex) => {
        if (child?.type !== 'reportHeader' && child?.type !== 'tabContainer') return;
        const location = tab.component ? 'component' : `components/${childIndex}`;
        errors.push(
          schemaError(
            `${path}/props/tabs/${index}/${location}`,
            `Tab 内容不得包含 ${child.type}，只接受普通内容组件与组合卡`
          )
        );
      });
    });
  });
  return errors;
}
