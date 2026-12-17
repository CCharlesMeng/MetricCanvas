import { escapePointer, unescapePointer } from '../json-pointer';
import { chartOptionScopes } from '../components/chart-option';
import type { TypedError } from '../errors';
import type { DimensionFilterDeclaration, FilterDeclaration } from './filter';
import { matchingDimensionDefault } from './filter-dependencies';
import { isValueFormatPreset } from '../fields/field';
import {
  formatSuitsParamType,
  textValueScope,
  isTextValueComposition,
  type TextValueComposition,
  type FilterTextValueReference,
  type PageParamType,
  type PageParamValue,
} from '../params/page-param';

export interface FilterTextValueUsage {
  path: string;
  reference: FilterTextValueReference;
  /** 组合按整个属性重新投影，不能写入已经物化成字符串的 parts 子路径。 */
  composition?: { path: string; value: TextValueComposition };
}

/** 无时钟求值的已初始化默认值；相对时间由执行/运行时的实际筛选状态提供。 */
export function initialFilterTextValues(
  declarations: readonly FilterDeclaration[],
): ReadonlyMap<string, PageParamValue> {
  const values = new Map<string, PageParamValue>();
  for (const filter of declarations) {
    const value = filter.default === undefined ? undefined : initialFilterTextValue(filter);
    if (value !== undefined) {
      values.set(filter.id, value);
    }
  }
  for (const filter of declarations) {
    applyConditionalTextDefault(filter, values);
  }
  return values;
}

function isExplicitTimeRangeDefault(value: unknown): value is { from: string; to: string } {
  if (!value || typeof value !== 'object') {
    return false;
  }
  return 'from' in value && 'to' in value;
}

function initialFilterTextValue(filter: FilterDeclaration): PageParamValue | undefined {
  switch (filter.type) {
    case 'timeRange': {
      const range = filter.default;
      if (isExplicitTimeRangeDefault(range)) {
        return { start: range.from, end: range.to };
      }
      return undefined;
    }
    case 'numberRange':
      return filter.default && numberRangeTextDefault(filter.default);
    case 'boolean':
      return filter.default === true ? true : undefined;
    case 'dimension':
      return plainDimensionTextDefault(filter);
    case 'timePoint':
      return typeof filter.default === 'string' ? filter.default : undefined;
    case 'search':
      return filter.default?.trim() ? filter.default : undefined;
    default: {
      const exhaustive: never = filter;
      throw new Error(`未处理的筛选器类型: ${String(exhaustive)}`);
    }
  }
}

function numberRangeTextDefault(
  range: NonNullable<Extract<FilterDeclaration, { type: 'numberRange' }>['default']>,
): string | undefined {
  if (range.from === undefined) {
    return range.to === undefined ? undefined : `≤ ${range.to}`;
  }
  return range.to === undefined ? `≥ ${range.from}` : `${range.from} 至 ${range.to}`;
}

function plainDimensionTextDefault(filter: DimensionFilterDeclaration): string[] | undefined {
  if (!filter.defaultWhen && filter.default?.length) {
    return filter.default;
  }
  return undefined;
}

function applyConditionalTextDefault(
  filter: FilterDeclaration,
  values: Map<string, PageParamValue>,
): void {
  if (filter.type !== 'dimension' || !filter.defaultWhen) {
    return;
  }
  const driver = values.get(filter.defaultWhen.filter);
  const selected = matchingDimensionDefault(filter, Array.isArray(driver) ? driver : undefined);
  if (selected) {
    values.set(filter.id, selected);
  }
}

export function isFilterTextValueReference(value: unknown): value is FilterTextValueReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const node = value as Record<string, unknown>;
  return (
    typeof node.filter === 'string' &&
    Object.keys(node).every((key): boolean => key === 'filter' || key === 'format') &&
    (node.format === undefined || isValueFormatPreset(node.format))
  );
}

/** 仅扫描声明文本，不能把不透明 DQE 请求或业务数据当作引用。 */
export function collectFilterTextValueReferences(document: unknown): FilterTextValueUsage[] {
  const opaque = chartOptionScopes(document);
  const usages: FilterTextValueUsage[] = [];
  visit(textValueScope(document), '');
  return usages;
  function visit(
    value: unknown,
    path: string,
    composition?: NonNullable<FilterTextValueUsage['composition']>,
  ): void {
    if (value && typeof value === 'object' && opaque.has(value)) {
      return;
    }
    if (isFilterTextValueReference(value)) {
      usages.push({ path, reference: value, ...(composition ? { composition } : {}) });
      return;
    }
    if (isTextValueComposition(value)) {
      value.parts.forEach((part, index): void =>
        visit(part, `${path}/parts/${index}`, { path, value }),
      );
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((child: unknown, index): void => visit(child, `${path}/${index}`));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        visit(child, `${path}/${escapePointer(key)}`);
      }
    }
  }
}

export function filterTextValueErrors(
  document: unknown,
  declarations: readonly FilterDeclaration[],
): TypedError[] {
  const byId = new Map(
    declarations.map((filter): [string, FilterDeclaration] => [filter.id, filter]),
  );
  const errors: TypedError[] = [];
  for (const { path, reference } of collectFilterTextValueReferences(document)) {
    const filter = byId.get(reference.filter);
    if (!filter) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/filter`,
        message: `文本取值引用了未声明的筛选器:${reference.filter}`,
      });
      continue;
    }
    let type: PageParamType;
    if (filter.type === 'numberRange') {
      type = 'number';
    } else if (filter.type === 'timePoint') {
      type = 'time';
    } else if (filter.type === 'search') {
      type = 'string';
    } else {
      type = filter.type;
    }
    if (reference.format && !formatSuitsParamType(reference.format, type)) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/format`,
        message: `格式 ${reference.format} 与筛选器 ${filter.id} 的类型 ${filter.type} 不相容`,
      });
    }
  }
  return errors;
}

/** 只复制引用路径上的声明对象；查询/数据快照与参数保持原身份、原值。 */
export function applyFilterTextValues<T>(
  page: T,
  usages: readonly FilterTextValueUsage[],
  resolve: (reference: FilterTextValueReference) => string,
): T {
  let projected: unknown = page;
  const composed = new Set<string>();
  for (const { path, reference, composition } of usages) {
    if (composition && composed.has(composition.path)) {
      continue;
    }
    let text: string;
    if (composition) {
      composed.add(composition.path);
      text = composition.value.parts
        .map((part): string => {
          if (typeof part === 'string') {
            return part;
          }
          if (isFilterTextValueReference(part)) {
            return resolve(part);
          }
          throw new Error('文本组合须先解析参数再编译筛选引用');
        })
        .join('');
    } else {
      text = resolve(reference);
    }
    const keys = (composition?.path ?? path)
      .slice(1)
      .split('/')
      .map((key): string => unescapePointer(key));
    projected = replace(projected, keys, text);
  }
  return projected as T;
  function replace(node: unknown, keys: string[], value: string): unknown {
    if (!keys.length) {
      return value;
    }
    const [key, ...rest] = keys;
    if (Array.isArray(node)) {
      const copy = [...node];
      copy[Number(key)] = replace(node[Number(key)], rest, value);
      return copy;
    }
    const object = node as Record<string, unknown>;
    return { ...object, [key]: replace(object?.[key], rest, value) };
  }
}
