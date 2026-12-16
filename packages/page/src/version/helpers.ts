import { walkDocumentComponents } from '../components/component-walk';
import { collectFilterTextValueReferences } from '../filters/filter-text-value';
import { collectTextValueReferences } from '../params/page-param';

export type Json = Record<string, unknown>;

export interface PageCapabilityDefinition {
  /** 引入该能力的次版本。 */
  minor: number;
  description: string;
  /** 显式 false 的新能力不得借 5.x 只读兼容通道进入。既有能力保持原策略。 */
  legacyReadable?: false;
  /**
   * 文档中使用该能力的位置(JSON Pointer),空数组表示未使用。
   *
   * 能力探测只关心文档「用没用到某个结构」,因此按结构读取,并且读的是
   * **原始文档**而不是解析产物:文本取值引用在解析接缝就被整值替换掉了,
   * 拿解析产物去探测会漏判它。
   */
  usedAt(document: unknown): string[];
}

export function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

export function has(value: Json | undefined, key: string): boolean {
  return value !== undefined && value[key] !== undefined;
}

export function arrayValue(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

export function nonEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

export function props(component: Json): Json | undefined {
  return record(component.props);
}

export function escapePointer(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

export function dataSourcePaths(
  document: unknown,
  matches: (dataSource: Json) => boolean,
): string[] {
  const dataSources = record(record(document)?.dataSources) ?? {};
  return Object.entries(dataSources).flatMap(([sourceId, candidate]): string[] => {
    const dataSource = record(candidate);
    return dataSource && matches(dataSource) ? [`/dataSources/${escapePointer(sourceId)}`] : [];
  });
}

/** 扁平与分组结果字段的属性均沿原始 fields 子树定位。 */
export function resultFieldPropertyPaths(document: unknown, property: string): string[] {
  const dataSources = record(record(document)?.dataSources) ?? {};
  return Object.entries(dataSources).flatMap(([sourceId, candidate]): string[] => {
    const fields = record(record(candidate)?.fields);
    if (!fields) {
      return [];
    }
    const paths: string[] = [];
    visitFieldNode(fields, `/dataSources/${escapePointer(sourceId)}/fields`, property, paths);
    return paths;
  });
}

function visitFieldNode(node: Json, path: string, property: string, paths: string[]): void {
  if (typeof node.type === 'string' && has(node, property)) {
    paths.push(`${path}/${property}`);
  }
  for (const [key, child] of Object.entries(node)) {
    const nested = record(child);
    if (nested) {
      visitFieldNode(nested, `${path}/${escapePointer(key)}`, property, paths);
    }
  }
}

export function filterPaths(document: unknown, matches: (filter: Json) => boolean): string[] {
  const filters = record(document)?.filters;
  if (!Array.isArray(filters)) {
    return [];
  }
  return filters.flatMap((candidate: unknown, index): string[] => {
    const filter = record(candidate);
    return filter && matches(filter) ? [`/filters/${index}`] : [];
  });
}

export function componentPaths(document: unknown, matches: (component: Json) => boolean): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (matches(component)) {
      paths.push(path);
    }
  });
  return paths;
}

export function containsPresentationKey(value: unknown, key: string): boolean {
  if (Array.isArray(value)) {
    return value.some((item: unknown): boolean => containsPresentationKey(item, key));
  }
  const object = record(value);
  return (
    object !== undefined &&
    (has(object, key) || Object.values(object).some((item): boolean => containsPresentationKey(item, key)))
  );
}

export function containsMissingText(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsMissingText);
  }
  const object = record(value);
  return (
    object !== undefined &&
    (has(object, 'missingText') || Object.values(object).some(containsMissingText))
  );
}

export function findPaths(
  document: unknown,
  matches: (value: Record<string, unknown>) => boolean,
  opaque = new WeakSet<object>(),
): string[] {
  const paths: string[] = [];
  visitMatchedNode(document, '', matches, opaque, paths);
  return paths;
}

function visitMatchedNode(
  value: unknown,
  path: string,
  matches: (value: Record<string, unknown>) => boolean,
  opaque: WeakSet<object>,
  paths: string[],
): void {
  if (Array.isArray(value)) {
    value.forEach((element: unknown, index): void =>
      visitMatchedNode(element, `${path}/${index}`, matches, opaque, paths),
    );
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  if (opaque.has(value)) {
    return;
  }
  const item = value as Record<string, unknown>;
  if (matches(item)) {
    paths.push(path);
  }
  for (const [key, child] of Object.entries(item)) {
    visitMatchedNode(child, `${path}/${key}`, matches, opaque, paths);
  }
}

function visitNamedFormat(
  value: unknown,
  path: string,
  key: string,
  pattern: RegExp,
  paths: string[],
): void {
  if (Array.isArray(value)) {
    value.forEach((child: unknown, index): void =>
      visitNamedFormat(child, `${path}/${index}`, key, pattern, paths),
    );
    return;
  }
  const node = record(value);
  if (!node) {
    return;
  }
  for (const [name, child] of Object.entries(node)) {
    const childPath = `${path}/${escapePointer(name)}`;
    if (name === key && typeof child === 'string' && pattern.test(child)) {
      paths.push(childPath);
    } else {
      visitNamedFormat(child, childPath, key, pattern, paths);
    }
  }
}

export function namedFormatPaths(document: unknown, pattern: RegExp): string[] {
  const paths: string[] = [];
  for (const [id, source] of Object.entries(record(record(document)?.dataSources) ?? {})) {
    visitNamedFormat(
      record(source)?.fields,
      `/dataSources/${escapePointer(id)}/fields`,
      'defaultFormat',
      pattern,
      paths,
    );
  }
  walkDocumentComponents(document, (component, path): void =>
    visitNamedFormat(component.props, `${path}/props`, 'format', pattern, paths),
  );
  for (const { path, reference } of [
    ...collectTextValueReferences(document),
    ...collectFilterTextValueReferences(document),
  ]) {
    if (reference.format && pattern.test(reference.format)) {
      paths.push(`${path}/format`);
    }
  }
  return [...new Set(paths)];
}
