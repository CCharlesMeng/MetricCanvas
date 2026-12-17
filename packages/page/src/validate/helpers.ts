import type { ErrorObject } from 'ajv';
import { escapePointer } from '../json-pointer';
import { walkDocumentComponents } from '../components/component-walk';
import type { TypedError } from '../errors';
import type { FilterDeclaration } from '../filters/filter';
import {
  type GroupedPageParams,
  pageParamDeclarations as normalizeParams,
  type PageParamDeclaration,
} from '../params/page-param';
import { compositeCardChildTypes } from '../schema/component';
import {
  missingRequiredFieldDetails,
  unionMismatchDetails,
  unknownFieldDetails,
} from './schema-diagnostic-context';

export interface TypedErrorDetails {
  code?: string;
  expected?: string;
  allowedValues?: ReadonlyArray<string | number | boolean>;
  hint?: string;
  relatedPaths?: readonly string[];
  fixOptions?: readonly string[];
}

function withDetails(base: TypedError, details?: TypedErrorDetails): TypedError {
  if (!details) {
    return base;
  }
  const result: TypedError = { ...base };
  if (details.code !== undefined) {
    result.code = details.code;
  }
  if (details.expected !== undefined) {
    result.expected = details.expected;
  }
  if (details.allowedValues !== undefined) {
    result.allowedValues = details.allowedValues;
  }
  if (details.hint !== undefined) {
    result.hint = details.hint;
  }
  if (details.relatedPaths !== undefined) {
    result.relatedPaths = details.relatedPaths;
  }
  if (details.fixOptions !== undefined) {
    result.fixOptions = details.fixOptions;
  }
  return result;
}

export function schemaError(
  path: string,
  message: string,
  details?: TypedErrorDetails,
): TypedError {
  return withDetails({ type: 'SCHEMA_ERROR', path, message }, details);
}

export function typedError(
  type: TypedError['type'],
  path: string,
  message: string,
  details?: TypedErrorDetails,
): TypedError {
  return withDetails({ type, path, message }, details);
}

export function jsonRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item: unknown): item is string => typeof item === 'string')
    : [];
}

function isInlineFormulaMetric(item: unknown): item is { alias: string } {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return false;
  }
  const candidate = item as { formula?: unknown; name?: unknown; alias?: unknown };
  if ('name' in candidate || typeof candidate.formula !== 'string' || !candidate.formula.trim()) {
    return false;
  }
  return typeof candidate.alias === 'string' && candidate.alias.trim().length > 0;
}

export function dqeMetricNames(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item: unknown): string[] => {
    if (typeof item === 'string') {
      return [item];
    }
    return isInlineFormulaMetric(item) ? [item.alias] : [];
  });
}

function isPrimitiveDiagnosticValue(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function primitiveAllowedValues(
  values: readonly unknown[],
): ReadonlyArray<string | number | boolean> | undefined {
  const allowed = values.filter(isPrimitiveDiagnosticValue);
  return allowed.length > 0 ? allowed : undefined;
}

function enumDetails(params: {
  allowedValues?: unknown[];
  discriminator?: boolean;
}): TypedErrorDetails {
  const allowed = Array.isArray(params.allowedValues)
    ? primitiveAllowedValues(params.allowedValues)
    : undefined;
  const isDiscriminator = Boolean(params.discriminator);
  const joined = allowed ? allowed.join(' | ') : undefined;
  const list = allowed ? allowed.join(', ') : '';
  return {
    code: isDiscriminator ? 'INVALID_DISCRIMINATOR' : 'INVALID_ENUM',
    expected: joined,
    allowedValues: allowed,
    hint: isDiscriminator
      ? `请将类型字段改为以下合法值之一：${list}`
      : `请将取值改为允许枚举值之一：${list}`,
  };
}

function constDetails(params: Record<string, unknown>): TypedErrorDetails {
  const allowedValue = params.allowedValue;
  const allowed = primitiveAllowedValues([allowedValue]);
  const serialized = JSON.stringify(allowedValue);
  return {
    code: 'INVALID_ENUM',
    expected: serialized,
    allowedValues: allowed,
    hint: `取值必须固定为 ${serialized}`,
  };
}

function typeDetails(params: Record<string, unknown>): TypedErrorDetails {
  const expectedType = typeof params.type === 'string' ? params.type : undefined;
  return {
    code: 'TYPE_MISMATCH',
    expected: expectedType,
    hint: expectedType ? `请将该字段值修正为 ${expectedType} 类型` : '请修正该字段的数据类型',
  };
}

function arrayLengthDetails(
  keyword: 'minItems' | 'maxItems',
  params: Record<string, unknown>,
): TypedErrorDetails {
  const limit = params.limit;
  if (keyword === 'minItems') {
    return {
      code: 'INVALID_ARRAY_LENGTH',
      expected: `array with at least ${String(limit)} item(s)`,
      hint: `数组至少需要 ${String(limit)} 项`,
    };
  }
  return {
    code: 'INVALID_ARRAY_LENGTH',
    expected: `array with at most ${String(limit)} item(s)`,
    hint: `数组最多允许 ${String(limit)} 项`,
  };
}

function rangeDetails(params: Record<string, unknown>): TypedErrorDetails {
  const comparison = typeof params.comparison === 'string' ? params.comparison : undefined;
  const limit = params.limit;
  const hasBound = comparison !== undefined && limit !== undefined;
  return {
    code: 'OUT_OF_RANGE',
    expected: hasBound ? `number ${comparison} ${String(limit)}` : 'number within schema range',
    hint: hasBound ? `数值必须满足 ${comparison} ${String(limit)}` : '请将数值调整到允许范围内',
  };
}

function stringLengthDetails(
  keyword: 'minLength' | 'maxLength',
  params: Record<string, unknown>,
): TypedErrorDetails {
  const limit = params.limit;
  if (keyword === 'minLength') {
    return {
      code: 'OUT_OF_RANGE',
      expected: `string with length >= ${String(limit)}`,
      hint: `字符串长度至少为 ${String(limit)}`,
    };
  }
  return {
    code: 'OUT_OF_RANGE',
    expected: `string with length <= ${String(limit)}`,
    hint: `字符串长度不能超过 ${String(limit)}`,
  };
}

function patternDetails(params: Record<string, unknown>): TypedErrorDetails {
  const pattern = typeof params.pattern === 'string' ? params.pattern : undefined;
  return {
    code: 'PATTERN_MISMATCH',
    expected: pattern ? `string matching /${pattern}/` : 'string matching required pattern',
    hint: pattern
      ? `字符串格式不符合正则要求 /${pattern}/，请修正命名或格式`
      : '请修正字符串格式以匹配正则约束',
  };
}

function propertyCountDetails(
  keyword: 'minProperties' | 'maxProperties',
  params: Record<string, unknown>,
): TypedErrorDetails {
  const limit = params.limit;
  if (keyword === 'minProperties') {
    return {
      code: 'OUT_OF_RANGE',
      expected: `object with at least ${String(limit)} property(ies)`,
      hint: `对象至少需要 ${String(limit)} 个属性`,
    };
  }
  return {
    code: 'OUT_OF_RANGE',
    expected: `object with at most ${String(limit)} property(ies)`,
    hint: `对象最多允许 ${String(limit)} 个属性`,
  };
}

function propertyNameDetails(params: Record<string, unknown>): TypedErrorDetails {
  const name = typeof params.propertyName === 'string' ? params.propertyName : undefined;
  return {
    code: 'PATTERN_MISMATCH',
    expected: 'valid schema property name',
    hint: name
      ? `属性名 "${name}" 不符合 Schema 约束，请修正`
      : '对象存在不符合约束的属性名，请修正',
  };
}

type KeywordDetailBuilder = (params: Record<string, unknown>) => TypedErrorDetails;

const KEYWORD_DETAIL_BUILDERS: Record<string, KeywordDetailBuilder> = {
  const: constDetails,
  type: typeDetails,
  minItems: (params): TypedErrorDetails => arrayLengthDetails('minItems', params),
  maxItems: (params): TypedErrorDetails => arrayLengthDetails('maxItems', params),
  minimum: rangeDetails,
  maximum: rangeDetails,
  exclusiveMinimum: rangeDetails,
  exclusiveMaximum: rangeDetails,
  minLength: (params): TypedErrorDetails => stringLengthDetails('minLength', params),
  maxLength: (params): TypedErrorDetails => stringLengthDetails('maxLength', params),
  pattern: patternDetails,
  uniqueItems: (): { code: string; expected: string; hint: string } => ({
    code: 'DUPLICATE_ARRAY_ITEM',
    expected: 'array with unique items',
    hint: '数组中存在重复项，请去重',
  }),
  minProperties: (params): TypedErrorDetails => propertyCountDetails('minProperties', params),
  maxProperties: (params): TypedErrorDetails => propertyCountDetails('maxProperties', params),
  propertyNames: propertyNameDetails,
};

function isDslListCountError(error: ErrorObject): boolean {
  return (
    (error.keyword === 'minItems' || error.keyword === 'maxItems') &&
    error.instancePath.endsWith('/dsl_list') &&
    error.params.limit === 1 &&
    typeof error.params.actualCount === 'number'
  );
}

export function toTypedError(error: ErrorObject): TypedError {
  if (isDslListCountError(error)) {
    return schemaError(
      error.instancePath,
      `每个查询定义必须且只能包含 1 条查询，当前为 ${error.params.actualCount} 条。请将多条查询拆为独立页面数据源，再按需关联展示。`,
      {
        code: 'INVALID_ARRAY_LENGTH',
        expected: 'array with exactly 1 item',
        hint: '请将多条查询拆为独立页面数据源，保证每个 dsl_list 仅包含 1 条查询',
      },
    );
  }
  if (error.keyword === 'required') {
    const missing = (error.params as { missingProperty: string }).missingProperty;
    return schemaError(
      `${error.instancePath}/${escapePointer(missing)}`,
      `缺少必填字段 ${missing}`,
      missingRequiredFieldDetails(missing, error.parentSchema),
    );
  }
  if (error.keyword === 'additionalProperties') {
    const extra = (error.params as { additionalProperty: string }).additionalProperty;
    return schemaError(
      `${error.instancePath}/${escapePointer(extra)}`,
      `存在未定义字段 ${extra}(拼写错误?)`,
      unknownFieldDetails(extra, error.parentSchema),
    );
  }
  if (error.keyword === 'enum') {
    const params = error.params as { allowedValues: unknown[]; discriminator?: boolean };
    return schemaError(
      error.instancePath || '/',
      `取值不在允许范围:${JSON.stringify(params.allowedValues)}`,
      enumDetails(params),
    );
  }
  if (error.keyword === 'oneOf' || error.keyword === 'anyOf') {
    return schemaError(
      error.instancePath || '/',
      error.message ?? '结构不合法',
      unionMismatchDetails(error),
    );
  }
  const builder = KEYWORD_DETAIL_BUILDERS[error.keyword];
  const details = builder ? builder(error.params as Record<string, unknown>) : undefined;
  return schemaError(error.instancePath || '/', error.message ?? '结构不合法', details);
}

/**
 * 少数几处形状由结构自己说不清楚:版本枚举失配读起来像「取值不在允许范围」,
 * 判别联合失配在 ajv 侧摊成一堆 anyOf 分支错误。这些位置先给出定位到位的
 * 引导错误,再把它们已经解释过的那段结构噪声去掉。
 */
export function withoutGuidedPaths(structural: TypedError[], guided: TypedError[]): TypedError[] {
  return structural.filter(
    (error): boolean =>
      !guided.some(
        (hint): boolean => error.path === hint.path || error.path.startsWith(`${hint.path}/`),
      ),
  );
}

/**
 * 可选参数缺失时引用处整体消失,必填文本属性因此不能引用可选参数。
 * 这条规则不需要一张按位置枚举的必填性表:代入可选参数缺席后再做一次
 * 结构复检,缺了必填属性的文档自然过不去,这里只补上原因。
 */
export function optionalParamHint(): TypedError {
  return schemaError('/params', '可选页面参数缺失时引用处整体消失；必填文本属性只能引用必需参数');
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
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'compositeCard') {
      return;
    }
    checkCompositeCardNode(component, path, errors);
  });
  return errors;
}

function checkCompositeCardNode(
  component: Record<string, unknown>,
  path: string,
  errors: TypedError[],
): void {
  if (component.data !== undefined) {
    errors.push(
      schemaError(
        `${path}/data`,
        '组合卡是纯容器，自己不承载数据，不得声明 data；数据由子组件各自声明',
      ),
    );
  }
  const props = component.props as Record<string, unknown> | undefined;
  if (props?.actions !== undefined) {
    errors.push(
      schemaError(
        `${path}/props/actions`,
        '组合卡是纯容器，不承载交互，不得声明 actions；卡里哪个数字可点由那个数字所属的子组件自己声明',
      ),
    );
  }
  const children = props?.components;
  if (!Array.isArray(children)) {
    return;
  }
  if (children.length === 0) {
    errors.push(schemaError(`${path}/props/components`, '组合卡至少要有一个子组件'));
    return;
  }
  children.forEach((candidate: unknown, index): void =>
    checkCompositeCardChild(candidate, `${path}/props/components/${index}`, errors),
  );
}

function checkCompositeCardChild(candidate: unknown, path: string, errors: TypedError[]): void {
  const childType = (candidate as { type?: unknown } | null)?.type;
  if (typeof childType !== 'string') {
    return;
  }
  if (childType === 'compositeCard' || childType === 'tabContainer') {
    errors.push(
      schemaError(
        path,
        `组合卡内不得再嵌套容器组件:${childType}；组合卡内只接受其白名单中的普通子组件`,
      ),
    );
    return;
  }
  if (!compositeCardChildTypes.includes(childType)) {
    errors.push(
      schemaError(
        path,
        `组合卡子组件不在白名单内:${childType}；当前只准入 ${compositeCardChildTypes.join(' / ')}`,
      ),
    );
  }
}

function tabChildrenForValidation(tab: {
  component?: { type?: unknown };
  components?: Array<{ type?: unknown }>;
}): Array<{ type?: unknown }> {
  if (tab?.component) {
    return [tab.component];
  }
  return Array.isArray(tab?.components) ? tab.components : [];
}

export function tabContainerStructureErrors(document: unknown): TypedError[] {
  const errors: TypedError[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'tabContainer') {
      return;
    }
    const tabs = (
      component.props as
        | { tabs?: Array<{ component?: { type?: string }; components?: Array<{ type?: string }> }> }
        | undefined
    )?.tabs;
    if (!Array.isArray(tabs)) {
      return;
    }
    tabs.forEach((tab, index): void => {
      const children = tabChildrenForValidation(tab);
      children.forEach((child, childIndex): void => {
        if (child?.type !== 'reportHeader' && child?.type !== 'tabContainer') {
          return;
        }
        const location = tab.component ? 'component' : `components/${childIndex}`;
        errors.push(
          schemaError(
            `${path}/props/tabs/${index}/${location}`,
            `Tab 内容不得包含 ${child.type}，只接受普通内容组件与组合卡`,
          ),
        );
      });
    });
  });
  return errors;
}
