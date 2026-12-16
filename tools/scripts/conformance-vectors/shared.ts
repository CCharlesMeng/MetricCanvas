import { versionPolicy } from '../../../packages/page/src/version.ts';

/** 反例会刻意写入错误类型。只约束被修改的容器，不把反例当作合法页面。 */
export type Doc = Record<string, unknown>;

type PathKey = string | number;

function isRecord(value: unknown): value is Doc {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fixtureValue(value: unknown, keys: PathKey[]): unknown {
  let current = value;
  for (const key of keys) {
    if (typeof key === 'number' && Array.isArray(current)) {
      current = current[key];
    } else if (typeof key === 'string' && isRecord(current)) {
      current = current[key];
    } else {
      throw new TypeError('反例基底的路径与预期容器不匹配');
    }
  }
  return current;
}

export function recordAt(value: unknown, ...keys: PathKey[]): Doc {
  const field = fixtureValue(value, keys);
  if (!isRecord(field)) {
    throw new TypeError('反例基底缺少预期对象');
  }
  return field;
}

export function arrayAt(value: unknown, ...keys: PathKey[]): unknown[] {
  const field = fixtureValue(value, keys);
  if (!Array.isArray(field)) {
    throw new TypeError('反例基底缺少预期数组');
  }
  return field;
}

export function recordsAt(value: unknown, ...keys: PathKey[]): Doc[] {
  const entries = arrayAt(value, ...keys);
  if (!entries.every(isRecord)) {
    throw new TypeError('反例基底的数组项应为对象');
  }
  return entries;
}

export function stringsAt(value: unknown, ...keys: PathKey[]): string[] {
  const items = arrayAt(value, ...keys);
  if (!items.every((item): item is string => typeof item === 'string')) {
    throw new TypeError('反例基底的数组项应为字符串');
  }
  return items;
}

export function recordsWithText<Key extends string>(
  entries: Doc[],
  field: Key,
): Array<Doc & Record<Key, string>> {
  if (
    !entries.every((item): item is Doc & Record<Key, string> => typeof item[field] === 'string')
  ) {
    throw new TypeError('反例基底的数组项缺少预期字符串字段');
  }
  return entries;
}

/** 恰好领先当前次版本一位；写死的版本号会在每次次版本递增时失效。 */
export const minorAheadOfCurrent = `${versionPolicy.major}.${versionPolicy.minor + 1}`;

export interface ConformanceCase {
  case: string;
  base: string;
  expect: RegExp;
  mutate: (document: Doc) => void;
}

export interface InvariantDefinition {
  id: string;
  description: string;
  valid: string[];
  cases: ConformanceCase[];
}

export const ALL_VALID = [
  'inline-report',
  'mixed-page',
  'query-dashboard',
  'filters-page',
  'compute-page',
  'grouped-fields-page',
  'params-page',
  'composite-page',
  'map-page',
  'forecast-page',
  'url-navigation-page',
];

export function firstComponent(document: Doc, section = 0, index = 0): Doc {
  return recordAt(document, 'sections', section, 'components', index);
}

export function longString(length: number): string {
  return 'x'.repeat(length);
}

export function componentProps(document: Doc, section = 0, index = 0): Doc {
  return recordAt(firstComponent(document, section, index), 'props');
}

export function sourceAt(document: Doc, id: string): Doc {
  return recordAt(document, 'dataSources', id, 'source');
}

export function queryAt(document: Doc, id: string): Doc {
  return recordAt(sourceAt(document, id), 'query');
}
