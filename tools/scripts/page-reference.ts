import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Ajv } from 'ajv';
import type { Page } from '../../packages/page/src/page-types';
import { parsePage, validate } from '../../packages/page/src/validate';
import { conditionSourceIds } from '../../packages/page/src/query/data-source-references';
import { requiredMinorVersion, supportedVersions } from '../../packages/page/src/version';

export interface ReferenceMap {
  modules: Record<
    string,
    {
      title: string;
      definitions: string[];
      keywords: string[];
      examples: string[];
      sources: string[];
      rules?: string[];
    }
  >;
  fieldNotes: Record<string, string>;
  enumNotes: Record<string, string>;
  branchExceptions?: Record<string, { case: string; rule: string; reason: string; source: string }>;
}
export interface ReferenceNode {
  pointer: string;
  path: string;
  module: string;
  required: string;
  schema: Schema;
}
const escapePointer = (s: string): string => s.replaceAll('~', '~0').replaceAll('/', '~1');
const unescapePointer = (s: string): string => s.replaceAll('~1', '/').replaceAll('~0', '~');
const anchor = (s: string): string => `schema-${Buffer.from(s).toString('hex')}`;
const cell = (value: unknown): string =>
  String(value ?? '')
    .replaceAll('|', '&#124;')
    .replaceAll('\n', '<br>');
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
type JsonObject = Record<string, unknown>;
type Container = JsonObject | unknown[];

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}
function isStrings(value: unknown): value is string[] {
  return isList(value) && value.every((item): item is string => typeof item === 'string');
}
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
function member(node: unknown, key: string): { value: unknown } | undefined {
  if (isList(node)) {
    if (!/^(?:0|[1-9]\d*)$/.test(key) || !Object.hasOwn(node, key)) {
      return undefined;
    }
    return { value: node[Number(key)] };
  }
  if (isObject(node) && Object.hasOwn(node, key)) {
    return { value: node[key] };
  }
  return undefined;
}
export function atPointer(document: unknown, pointer: string): unknown {
  if (pointer === '#' || pointer === '') {
    return document;
  }
  if (!pointer.startsWith('#/') || /~(?![01])/.test(pointer)) {
    throw new Error(`Unsupported JSON Pointer: ${pointer}`);
  }
  let value = document;
  for (const token of pointer.slice(2).split('/')) {
    const next = member(value, unescapePointer(token));
    if (!next) {
      throw new Error(`Missing JSON Pointer: ${pointer}`);
    }
    value = next.value;
  }
  return value;
}

const EXCERPT_DEPTH = 2;
const EXCERPT_TEXT = 200;

function capExcerpt(node: unknown, depth: number): unknown {
  if (typeof node === 'string' && node.length > EXCERPT_TEXT) {
    return `${node.slice(0, EXCERPT_TEXT)}…（共${node.length}字符）`;
  }
  if (isList(node)) {
    return depth <= 0
      ? [`…（共${node.length}项）`]
      : node.slice(0, 2).map((item): unknown => capExcerpt(item, depth - 1));
  }
  if (!isObject(node)) {
    return node;
  }
  if (depth <= 0) {
    return { '…': `共${Object.keys(node).length}个键` };
  }
  return Object.fromEntries(
    Object.entries(node).map(([key, value]): [string, unknown] => [key, capExcerpt(value, depth - 1)]),
  );
}

function emptyExcerpt(node: unknown): Container {
  return isList(node) ? [] : {};
}

function resolveExcerptStep(childValue: unknown, previous: unknown, isLeaf: boolean): unknown {
  if (isLeaf) {
    return capExcerpt(childValue, EXCERPT_DEPTH);
  }
  if (!isObject(previous) && !isList(previous)) {
    return emptyExcerpt(childValue);
  }
  return previous;
}

/** 只保留触发点的祖先链与命中节点，数组下标照原位保留。 */
function excerptAt(document: unknown, pointers: string[]): unknown {
  const paths = pointers
    .filter(Boolean)
    .map((pointer): string[] => pointer.split('/').slice(1).map(unescapePointer));
  if (!paths.length) {
    return capExcerpt(document, 1);
  }
  const root = emptyExcerpt(document);
  for (const tokens of paths) {
    let source = document;
    let target = root;
    for (const [index, token] of tokens.entries()) {
      const child = member(source, token);
      if (!child) {
        break;
      }
      const previous = member(target, token)?.value;
      const next = resolveExcerptStep(child.value, previous, index === tokens.length - 1);
      // Define an own data property even when a JSON key is named __proto__.
      Object.defineProperty(target, token, {
        value: next,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      if (!isObject(next) && !isList(next)) {
        break;
      }
      source = child.value;
      target = next;
    }
  }
  return markSkipped(root);
}

/** 未落在触发点祖先链上的数组兄弟项显式标出，避免被读成值为 null。 */
function markSkipped(node: unknown): unknown {
  if (isList(node)) {
    return Array.from(node, (item): unknown => (item === undefined ? '…' : markSkipped(item)));
  }
  if (!isObject(node)) {
    return node;
  }
  return Object.fromEntries(Object.entries(node).map(([key, value]): [string, unknown] => [key, markSkipped(value)]));
}

interface ExpectedIssue {
  type: string;
  path?: string;
  message?: string;
}
interface ErrorVector {
  case: string;
  invariant: string;
  input: unknown;
  expected: ExpectedIssue[];
}
function isIssue(issue: unknown): issue is ExpectedIssue {
  return (
    isObject(issue) &&
    typeof issue.type === 'string' &&
    (issue.path === undefined || typeof issue.path === 'string') &&
    (issue.message === undefined || typeof issue.message === 'string')
  );
}
function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isOptional<T>(value: unknown, check: (entry: unknown) => entry is T): boolean {
  return value === undefined || check(value);
}

function readVector(content: string, source: string): ErrorVector {
  const vector: unknown = JSON.parse(content);
  if (
    !isObject(vector) ||
    typeof vector.case !== 'string' ||
    typeof vector.invariant !== 'string'
  ) {
    throw new Error(`Invalid conformance vector: ${source}`);
  }
  if (
    !Object.hasOwn(vector, 'input') ||
    !isList(vector.expected) ||
    !vector.expected.every(isIssue)
  ) {
    throw new Error(`Invalid conformance vector: ${source}`);
  }
  return {
    case: vector.case,
    invariant: vector.invariant,
    input: vector.input,
    expected: vector.expected,
  };
}

type Schema = JsonObject & {
  $ref?: string;
  description?: string;
  enum?: unknown[];
  required?: string[];
  properties?: JsonObject;
  patternProperties?: JsonObject;
};

function assertSchema(value: unknown, pointer: string): asserts value is Schema {
  if (!isObject(value)) {
    throw new Error(`Invalid reference schema: ${pointer}`);
  }
  if (!isOptional(value.$ref, isString) || !isOptional(value.description, isString)) {
    throw new Error(`Invalid reference schema: ${pointer}`);
  }
  if (!isOptional(value.enum, isList) || !isOptional(value.required, isStrings)) {
    throw new Error(`Invalid reference schema: ${pointer}`);
  }
  if (!isOptional(value.properties, isObject) || !isOptional(value.patternProperties, isObject)) {
    throw new Error(`Invalid reference schema: ${pointer}`);
  }
}
function branchesAt(schema: Schema, key: string): unknown[] {
  const branches = own(schema, key);
  if (branches === undefined) {
    return [];
  }
  if (!isList(branches)) {
    throw new Error(`Invalid reference branches: ${key}`);
  }
  return branches;
}

/** 反例投影只回答“哪个位置违反了哪条不变式”；完整向量留在契约夹具。 */
interface Issue { type: string; message: string; paths: string[] }
function errorExcerpt(
  vector: ErrorVector,
  source: string,
): {
  case: string;
  invariant: string;
  expected: Issue[];
  inputExcerpt: unknown;
  fullInput: string;
} {
  const grouped = new Map<string, Issue>();
  for (const issue of vector.expected) {
    const key = `${issue.type}\u0000${issue.message ?? ''}`;
    const entry: Issue = grouped.get(key) ?? {
      type: issue.type,
      message: issue.message ?? '',
      paths: [],
    };
    entry.paths.push(issue.path ?? '');
    grouped.set(key, entry);
  }
  return {
    case: vector.case,
    invariant: vector.invariant,
    expected: [...grouped.values()],
    inputExcerpt: excerptAt(
      vector.input,
      vector.expected.map((issue): string => issue.path ?? ''),
    ),
    fullInput: source,
  };
}

/** 每个局部结构只生成一次；$ref指向同一Schema节点，递归通过链接闭合。 */
export function referenceNodes(schema: JsonObject, map: ReferenceMap): ReferenceNode[] {
  assertSchema(schema, '#');
  const owners = new Map<string, string>();
  for (const [file, module] of Object.entries(map.modules)) {
    for (const definition of module.definitions) {
      if (owners.has(definition)) {
        throw new Error(`Duplicate reference owner: ${definition}`);
      }
      if (!isObject(schema.definitions) || !Object.hasOwn(schema.definitions, definition)) {
        throw new Error(`Unknown reference definition: ${definition}`);
      }
      owners.set(definition, file);
    }
  }
  const seen = new Set<string>();
  const nodes: ReferenceNode[] = [];
  function walk(
    node: unknown,
    pointer: string,
    fieldPath: string,
    required: string,
    module: string,
  ): void {
    if (typeof node === 'boolean' || seen.has(pointer)) {
      return;
    }
    seen.add(pointer);
    assertSchema(node, pointer);
    const s = node;
    nodes.push({
      pointer,
      path: fieldPath,
      required,
      module,
      schema: s,
    });
    if (s.$ref) {
      const name = unescapePointer(String(s.$ref).split('/')[2] ?? '');
      const owner = owners.get(name);
      if (!owner) {
        throw new Error(`Unowned reference definition: ${name}`);
      }
      walk(atPointer(schema, s.$ref), s.$ref, `@${name}`, '类型/分支', owner);
    }
    walkChildren(s, pointer, fieldPath, module);
  }
  function walkChildren(s: Schema, pointer: string, fieldPath: string, module: string): void {
    for (const [key, value] of Object.entries(s.properties ?? {})) {
      walk(
        value,
        `${pointer}/properties/${escapePointer(key)}`,
        `${fieldPath}.${key}`,
        s.required?.includes(key) ? '本分支必填' : '本分支可选',
        module,
      );
    }
    for (const [key, value] of Object.entries(s.patternProperties ?? {})) {
      walk(
        value,
        `${pointer}/patternProperties/${escapePointer(key)}`,
        `${fieldPath}{${key}}`,
        '匹配键的值',
        module,
      );
    }
    if (s.additionalProperties && typeof s.additionalProperties === 'object') {
      walk(
        s.additionalProperties,
        `${pointer}/additionalProperties`,
        `${fieldPath}{key}`,
        '动态键的值',
        module,
      );
    }
    // Draft-7 tuples have no single item schema to display at /items.
    if (s.items !== undefined && !isList(s.items)) {
      walk(s.items, `${pointer}/items`, `${fieldPath}[]`, '每个数组项', module);
    }
    for (const keyword of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) {
      for (const [index, branch] of branchesAt(s, keyword).entries()) {
        walk(
          branch,
          `${pointer}/${keyword}/${index}`,
          `${fieldPath} · ${keyword}[${index}]`,
          '独立分支（不合并required）',
          module,
        );
      }
    }
    for (const keyword of ['not', 'if', 'then', 'else', 'contains', 'propertyNames']) {
      if (s[keyword]) {
        walk(s[keyword], `${pointer}/${keyword}`, `${fieldPath} · ${keyword}`, '条件结构', module);
      }
    }
  }
  walk(schema, '#', '$', '页面根', 'page.md');
  return nodes;
}

function constraints(s: Schema): string {
  const omitted = new Set([
    'properties',
    'patternProperties',
    'items',
    'anyOf',
    'oneOf',
    'allOf',
    'prefixItems',
    'definitions',
    '$defs',
    '$schema',
    '$id',
    '$ref',
    'type',
    'description',
    'title',
    'default',
  ]);
  return (
    Object.entries(s)
      .filter(
        ([k, v]): boolean => !omitted.has(k) && (k !== 'additionalProperties' || typeof v !== 'object'),
      )
      .map(([k, v]): string => `${k}=${JSON.stringify(v)}`)
      .join('; ') || '无额外结构约束'
  );
}
function typeOf(s: Schema): string {
  if (s.$ref) {
    return `引用 ${s.$ref}`;
  }
  if (s.type) {
    return JSON.stringify(s.type);
  }
  if (Object.hasOwn(s, 'const')) {
    return `literal ${JSON.stringify(s.const)}`;
  }
  if (s.anyOf) {
    return 'anyOf联合';
  }
  if (s.oneOf) {
    return 'oneOf联合';
  }
  if (s.allOf) {
    return 'allOf交集';
  }
  return '开放JSON';
}

type ExampleComponent = JsonObject & { type: string; props: JsonObject };
type ExamplePage = JsonObject & {
  sections: Array<{ id: string; components: ExampleComponent[] }>;
};
interface ExampleSource {
  document: JsonObject;
  page: Page;
}

function exampleSource(document: unknown): ExampleSource | undefined {
  if (!isObject(document)) {
    return undefined;
  }
  const parsed = parsePage(document);
  return parsed.ok ? { document, page: parsed.page } : undefined;
}
function isComponent(value: unknown): value is ExampleComponent {
  return (
    isObject(value) &&
    typeof value.type === 'string' &&
    isObject(value.layout) &&
    isObject(value.props)
  );
}

function components(value: unknown): ExampleComponent[] {
  if (isList(value)) {
    return value.flatMap(components);
  }
  if (!isObject(value)) {
    return [];
  }
  const ownComponents = isComponent(value) ? [value] : [];
  return [...ownComponents, ...Object.values(value).flatMap(components)];
}

function collectSourceFilters(page: Page, sourceId: string, filters: Set<string>): void {
  for (const dependency of conditionSourceIds(page, sourceId)) {
    const source = own(page.dataSources, dependency)?.source;
    if (source?.type !== 'query') {
      continue;
    }
    for (const id of Object.keys(source.query.filterBindings ?? {})) {
      filters.add(id);
    }
  }
}

/** Keep fixed controls needed by the selected component's query graph. */
function requiredFilterGroups(
  { document, page }: ExampleSource,
  component: ExampleComponent,
): ExampleComponent[] {
  const selected = components(component);
  const ids = new Set(selected.map((child): unknown => child.id));
  const filters = new Set<string>();
  for (const child of selected) {
    if (!isObject(child.data)) {
      continue;
    }
    for (const sourceId of Object.values(child.data)) {
      if (typeof sourceId !== 'string' || !Object.hasOwn(page.dataSources, sourceId)) {
        continue;
      }
      collectSourceFilters(page, sourceId, filters);
    }
  }
  return components(document.sections).filter(
    (child): boolean =>
      child.type === 'filterGroup' &&
      typeof child.props.filterId === 'string' &&
      filters.has(child.props.filterId) &&
      !ids.has(child.id),
  );
}

function collectParams(value: unknown, params: Set<string>): void {
  if (isList(value)) {
    value.forEach((item): void => collectParams(item, params));
    return;
  }
  if (!isObject(value)) {
    return;
  }
  if (typeof value.param === 'string') {
    params.add(value.param);
  }
  if (value.source === 'param' && typeof value.id === 'string') {
    params.add(value.id);
  }
  if (typeof value.initialParam === 'string') {
    params.add(value.initialParam);
  }
  if (isObject(value.paramBindings)) {
    for (const id of Object.keys(value.paramBindings)) {
      params.add(id);
    }
  }
  Object.values(value).forEach((item): void => collectParams(item, params));
}

function keepParams(owner: JsonObject, key: string, params: Set<string>): void {
  const list = own(owner, key);
  if (!isList(list)) {
    return;
  }
  const kept = list.filter(
    (item): boolean => isObject(item) && typeof item.id === 'string' && params.has(item.id),
  );
  if (kept.length > 0) {
    owner[key] = kept;
  } else {
    delete owner[key];
  }
}

function pruneUnusedParams(candidate: JsonObject): void {
  const params = new Set<string>();
  collectParams(candidate.sections, params);
  collectParams(candidate.dataSources, params);
  collectParams(candidate.filters, params);
  const groups = candidate.params;
  if (isList(groups)) {
    keepParams(candidate, 'params', params);
    return;
  }
  if (isObject(groups)) {
    if (isObject(groups.query)) {
      keepParams(groups.query, 'dimensions', params);
      keepParams(groups.query, 'times', params);
      if (!Object.keys(groups.query).length) {
        delete groups.query;
      }
    }
    keepParams(groups, 'display', params);
    if (!Object.keys(groups).length) {
      delete candidate.params;
    }
  }
}

function pruneList(candidate: JsonObject, key: 'filters' | 'params'): void {
  const list = candidate[key];
  if (!isList(list)) {
    return;
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const next = list.slice();
    next.splice(i, 1);
    const attempt = { ...candidate, [key]: next };
    if (!next.length) {
      delete attempt[key];
    }
    if (!validate(attempt).length) {
      list.splice(i, 1);
    }
  }
  if (!list.length) {
    delete candidate[key];
  }
}

function standaloneExample(
  source: ExampleSource,
  component: ExampleComponent,
): ExamplePage | undefined {
  const controls = requiredFilterGroups(source, component);
  const candidate: ExamplePage = structuredClone({
    ...source.document,
    sections: [{ id: 'main', components: [...controls, component] }],
  });
  delete candidate.meta;
  pruneUnusedParams(candidate);
  if (!isObject(candidate.dataSources) || validate(candidate).length > 0) {
    return undefined;
  }
  // 每步都需完整校验，保留语义依赖；不以删除错误字段强行通过。
  for (const id of Object.keys(candidate.dataSources)) {
    const dataSources = { ...candidate.dataSources };
    delete dataSources[id];
    if (!validate({ ...candidate, dataSources }).length) {
      delete candidate.dataSources[id];
    }
  }
  pruneList(candidate, 'filters');
  pruneList(candidate, 'params');
  return candidate;
}

export function minimalExample(document: unknown, component: unknown): ExamplePage | undefined {
  const source = exampleSource(document);
  return source && isComponent(component) ? standaloneExample(source, component) : undefined;
}

function componentPointer(value: unknown, type: string, pointer = '#'): string | undefined {
  if (isComponent(value) && value.type === type) {
    return pointer;
  }
  if (!isObject(value) && !isList(value)) {
    return undefined;
  }
  for (const [key, child] of Object.entries(value)) {
    const found = componentPointer(child, type, `${pointer}/${escapePointer(key)}`);
    if (found) {
      return found;
    }
  }
  return undefined;
}

type BranchMatch = (pointer: string, value: unknown) => boolean;
interface BranchCoverage { schemaPointer: string; module: string; file?: string; pointer?: string }
const branchMatchers = new WeakMap<JsonObject, BranchMatch>();
/** All witnesses in one export share the same immutable schema and compiled checks. */
function branchMatcher(schema: JsonObject): BranchMatch {
  const cached = branchMatchers.get(schema);
  if (cached) {
    return cached;
  }

  const ajv = new Ajv({ strict: false, allErrors: false, validateSchema: false });
  const id = 'https://metriccanvas/reference/coverage';
  ajv.addSchema({ ...schema, $id: id });
  const validators = new Map<string, (value: unknown) => boolean>();
  function matches(pointer: string, value: unknown): boolean {
    let check = validators.get(pointer);
    if (!check) {
      check = ajv.compile({ $ref: id + pointer });
      validators.set(pointer, check);
    }
    return check(value);
  }
  branchMatchers.set(schema, matches);
  return matches;
}
/** 在完整合法页面上记录实际命中的联合分支；不把结构目录计作示例命中。 */
export function branchWitnesses(
  schema: JsonObject,
  examples: Map<string, string>,
  nodes: ReferenceNode[],
): BranchCoverage[] {
  const matches = branchMatcher(schema);
  const evidence = new Map<string, { file: string; pointer: string }>();
  const branches = nodes.filter((n): boolean => /\/(?:anyOf|oneOf)\/\d+$/.test(n.pointer));
  for (const [file, content] of examples) {
    const visited = new Set<string>();
    function visit(pointer: string, value: unknown, location: string): void {
      const key = JSON.stringify([pointer, location]);
      if (visited.has(key)) {
        return;
      }
      visited.add(key);
      const node = atPointer(schema, pointer);
      if (typeof node === 'boolean') {
        return;
      }
      assertSchema(node, pointer);
      if (node.$ref) {
        visit(node.$ref, value, location);
      }
      for (const word of ['anyOf', 'oneOf', 'allOf']) {
        for (const [i] of branchesAt(node, word).entries()) {
          const child = `${pointer}/${word}/${i}`;
          if (matches(child, value)) {
            if (!evidence.has(child)) {
              evidence.set(child, { file, pointer: location });
            }
            visit(child, value, location);
          }
        }
      }
      visitChildren(node, pointer, value, location);
    }
    function visitChildren(node: Schema, pointer: string, value: unknown, location: string): void {
      if (isList(value) && node.items && !isList(node.items)) {
        value.forEach((item, i): void => visit(`${pointer}/items`, item, `${location}/${i}`));
      }
      if (isObject(value)) {
        for (const [name, item] of Object.entries(value)) {
          if (node.properties && Object.hasOwn(node.properties, name)) {
            visit(
              `${pointer}/properties/${escapePointer(name)}`,
              item,
              `${location}/${escapePointer(name)}`,
            );
            continue;
          }
          if (isObject(node.additionalProperties)) {
            visit(`${pointer}/additionalProperties`, item, `${location}/${escapePointer(name)}`);
          }
        }
      }
    }
    visit('#', JSON.parse(content), '#');
  }
  return branches.map((n): { file?: string; pointer?: string; schemaPointer: string; module: string } => ({
    schemaPointer: n.pointer,
    module: n.module,
    ...evidence.get(n.pointer),
  }));
}

/** Missing-value witnesses remain branch evidence, never the default authoring example. */
function onlyMissingConstants(component: ExampleComponent): boolean {
  const props = component.props;
  if (Object.hasOwn(props, 'value')) {
    return props.value === null;
  }
  return (
    isList(props.series) &&
    props.series.length > 0 &&
    props.series.every(
      (series): boolean => isObject(series) && Object.hasOwn(series, 'value') && series.value === null,
    )
  );
}

function projectSourceReferenceLinks(body: string, file: string): string {
  const depth = file.split('/').length - 1;
  const repoPrefix = `${'../'.repeat(depth + 2)}contracts/metriccanvas/page/reference/`;
  const projectedPrefix = '../'.repeat(depth);
  return body
    .replaceAll(repoPrefix, projectedPrefix)
    .replaceAll('../../contracts/metriccanvas/page/reference/', '')
    .replaceAll('../contracts/metriccanvas/page/reference/', '');
}

function isReferenceModule(value: unknown): value is ReferenceMap['modules'][string] {
  return (
    isObject(value) &&
    typeof value.title === 'string' &&
    isStrings(value.definitions) &&
    isStrings(value.keywords) &&
    isStrings(value.examples) &&
    isStrings(value.sources) &&
    (value.rules === undefined || isStrings(value.rules))
  );
}
function isBranchException(
  value: unknown,
): value is NonNullable<ReferenceMap['branchExceptions']>[string] {
  return (
    isObject(value) &&
    typeof value.case === 'string' &&
    typeof value.rule === 'string' &&
    typeof value.reason === 'string' &&
    typeof value.source === 'string'
  );
}
function isDictionary<T>(
  value: unknown,
  valid: (entry: unknown) => entry is T,
): value is Record<string, T> {
  return isObject(value) && Object.values(value).every(valid);
}
function readReferenceMap(text: string): ReferenceMap {
  const value: unknown = JSON.parse(text);
  if (!isObject(value) || !isDictionary(value.modules, isReferenceModule)) {
    throw new Error('Invalid reference map');
  }
  if (!isDictionary(value.fieldNotes, isString) || !isDictionary(value.enumNotes, isString)) {
    throw new Error('Invalid reference map');
  }
  if (
    value.branchExceptions !== undefined &&
    !isDictionary(value.branchExceptions, isBranchException)
  ) {
    throw new Error('Invalid reference map');
  }
  return {
    modules: value.modules,
    fieldNotes: value.fieldNotes,
    enumNotes: value.enumNotes,
    branchExceptions: value.branchExceptions,
  };
}

interface Rule {
  id: string;
  description: string;
  valid: string[];
  invalid: string[];
}
function isRule(value: unknown): value is Rule {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.description === 'string' &&
    isStrings(value.valid) &&
    isStrings(value.invalid)
  );
}
function readRules(content?: string): Rule[] {
  if (content === undefined) {
    return [];
  }
  const coverage: unknown = JSON.parse(content);
  if (!isObject(coverage) || !isList(coverage.invariants) || !coverage.invariants.every(isRule)) {
    throw new Error('Invalid reference coverage');
  }
  return coverage.invariants;
}

interface ExampleCoverage {
  type: string;
  variant?: unknown;
  file?: string;
  pointer?: string;
  source?: string;
  reason?: string;
}
interface ExampleFixture extends ExampleSource {
  file: string;
  all: ExampleComponent[];
  top: ExampleComponent[];
}
function exampleFixtures(inputs: Map<string, string>): ExampleFixture[] {
  const fixtures: ExampleFixture[] = [];
  for (const [file, content] of inputs) {
    if (!file.startsWith('page/conformance/valid/')) {
      continue;
    }
    const source = exampleSource(JSON.parse(content));
    if (!source || !isList(source.document.sections)) {
      throw new Error(`Invalid reference example: ${file}`);
    }
    const top = source.document.sections.flatMap((section): ExampleComponent[] =>
      isObject(section) && isList(section.components) ? section.components.filter(isComponent) : [],
    );
    fixtures.push({ ...source, file, all: components(source.document), top });
  }
  return fixtures;
}
function componentExamples(
  fixture: ExampleFixture,
  type: string,
  variant: unknown,
): Array<{ page: ExamplePage; source: string }> {
  const direct = fixture.all.filter((item): boolean => item.type === type && !onlyMissingConstants(item));
  const parents = fixture.top.filter(
    (item): boolean => item.type !== type && components(item).some((child): boolean => child.type === type),
  );
  return [...direct, ...parents].flatMap((item): Array<{ page: ExamplePage; source: string }> => {
    const clone = structuredClone(item);
    if (variant !== undefined) {
      for (const nested of components(clone)) {
        if (nested.type === type) {
          nested.props.variant = variant;
        }
      }
    }
    const page = standaloneExample(fixture, clone);
    return page ? [{ page, source: fixture.file }] : [];
  });
}

function buildComponentExamples(
  catalog: ReadonlyArray<{ type: string }>,
  nodes: ReferenceNode[],
  inputs: Map<string, string>,
  output: Map<string, string>,
): ExampleCoverage[] {
  const documents = exampleFixtures(inputs);
  const coverage: ExampleCoverage[] = [];
  for (const { type } of catalog) {
    const variants = nodes
      .filter(
        (node): boolean =>
          node.module === `components/${type}.md` && node.pointer.endsWith('/properties/variant'),
      )
      .flatMap((node): unknown[] => enumValues(node.schema));
    for (const variant of [undefined, ...new Set(variants)]) {
      const candidates = documents.flatMap((document): ReturnType<typeof componentExamples> =>
        componentExamples(document, type, variant),
      );
      candidates.sort((a, b): number => JSON.stringify(a.page).length - JSON.stringify(b.page).length);
      const selected = candidates[0];
      const identity = variant === undefined ? { type } : { type, variant };
      if (!selected) {
        coverage.push({ ...identity, reason: '现有夹具缺少可完整校验的分支示例' });
        continue;
      }
      const file = `examples/component-${type}${variant === undefined ? '' : `-${variant}`}.json`;
      const example = stableGeneratedExample(selected.page);
      output.set(file, json(example));
      coverage.push({
        ...identity,
        file,
        pointer: componentPointer(example, type),
        source: selected.source,
      });
    }
  }
  return coverage;
}
function enumValues(schema: Schema): unknown[] {
  return schema.enum ?? (Object.hasOwn(schema, 'const') ? [schema.const] : []);
}
function enumNote(map: ReferenceMap, pointer: string, value: unknown): string | undefined {
  return (
    own(map.enumNotes, `${pointer}=${JSON.stringify(value)}`) ?? own(map.enumNotes, String(value))
  );
}
function requiredContent(output: Map<string, string>, file: string): string {
  const content = output.get(file);
  if (content === undefined) {
    throw new Error(`Missing reference output: ${file}`);
  }
  return content;
}

async function sourceHashes(
  root: string,
  map: ReferenceMap,
): Promise<Array<{ file: string; sha256: string }>> {
  return Promise.all(
    [
      ...new Set([
        ...Object.values(map.modules).flatMap((m): string[] => m.sources),
        ...Object.values(map.branchExceptions ?? {}).map((e): string => e.source),
      ]),
    ]
      .sort()
      .map(async (file): Promise<{ file: string; sha256: string }> => ({
        file,
        sha256: createHash('sha256')
          .update(await readFile(path.join(root, file)))
          .digest('hex'),
      })),
  );
}

type DocumentedBranch = BranchCoverage & { negativeWitness?: NegativeWitness };
function referenceGaps(
  map: ReferenceMap,
  nodes: ReferenceNode[],
  exampleCoverage: ExampleCoverage[],
  documentedBranches: DocumentedBranch[],
): {
  fields: string[];
  enums: Array<{ pointer: string; value: unknown }>;
  examples: ExampleCoverage[];
  branches: DocumentedBranch[];
} {
  const missingEnums = nodes.flatMap((n): Array<{ pointer: string; value: unknown }> =>
    (n.schema.enum ?? [])
      .filter((v: unknown): boolean => !enumNote(map, n.pointer, v))
      .map((v: unknown): { pointer: string; value: unknown } => ({ pointer: n.pointer, value: v })),
  );
  const missingFields = nodes
    .filter(
      (n): boolean =>
        /\/properties\/[^/]+$/.test(n.pointer) &&
        !own(map.fieldNotes, n.pointer) &&
        !n.schema.description &&
        !own(map.fieldNotes, n.path.split('.').at(-1) ?? n.path),
    )
    .map((n): string => n.pointer);
  const semanticGaps = {
    fields: missingFields,
    enums: missingEnums,
    examples: exampleCoverage.filter((e): boolean => !e.file),
    branches: documentedBranches.filter((b): boolean => !b.file && !b.negativeWitness),
  };
  if (Object.values(semanticGaps).some((gaps): number => gaps.length)) {
    throw new Error(`Incomplete page reference: ${json(semanticGaps)}`);
  }
  return semanticGaps;
}

interface ReferenceNodeSummary {
  enum?: unknown[];
  const: unknown;
  ref?: string;
  pointer: string;
  path: string;
  module: string;
  required: string;
}

export async function buildPageReference(
  root: string,
  schema: JsonObject,
  catalog: ReadonlyArray<{
    type: string;
    label: string;
    purpose: string;
    dataShape: string;
    chooseWhen: string[];
  }>,
  inputs: Map<string, string>,
  version: string,
): Promise<Map<string, string>> {
  const authorRoot = path.join(root, 'docs/page-metadata');
  const map = readReferenceMap(await readFile(path.join(authorRoot, 'reference-map.json'), 'utf8'));

  const nodes = referenceNodes(schema, map);
  const output = new Map<string, string>();
  const exampleCoverage = buildComponentExamples(catalog, nodes, inputs, output);
  const rules = readRules(inputs.get('page/conformance/coverage.json'));
  const vectors = new Map<string, ErrorVector>();

  for (const [file, content] of inputs) {
    if (file.startsWith('page/conformance/invalid/')) {
      const vector = readVector(content, file);
      const target = `errors/${path.posix.basename(file)}`;
      vectors.set(target, vector);
      output.set(target, json(errorExcerpt(vector, file)));
    }
  }
  output.set('rules.json', json({ invariants: rules }));
  const semanticSources = await sourceHashes(root, map);
  const schemaHash = createHash('sha256').update(json(schema)).digest('hex');
  const metadata = `页面协议 ${version}。结构真源为本册[schema.json](SCHEMA_LINK)，SHA256 \`${schemaHash}\`。字段表自动生成；可选不等于有默认值。\n\n`;
  await renderModules({
    authorRoot,
    metadata,
    map,
    nodes,
    rules,
    inputs,
    output,
    exampleCoverage,
  });
  for (const file of ['README.md', 'components/README.md', 'examples/README.md']) {
    const body = await readFile(path.join(authorRoot, file), 'utf8');
    output.set(file, projectSourceReferenceLinks(body, file));
  }
  output.set('schema.json', json(schema));
  const branchCoverage = branchWitnesses(
    schema,
    new Map([...output].filter(([file]): boolean => file.startsWith('examples/') && file.endsWith('.json'))),
    nodes,
  );
  const negativeBranches = validateNegativeWitnesses({
    map,
    branchCoverage,
    vectors,
    rules,
    schema,
    nodes,
  });

  const documentedBranches = branchCoverage.map((branch): DocumentedBranch => ({
    ...branch,
    ...(negativeBranches.has(branch.schemaPointer)
      ? { negativeWitness: negativeBranches.get(branch.schemaPointer) }
      : {}),
  }));
  renderBranchWitnesses(map, output, documentedBranches);
  const semanticGaps = referenceGaps(map, nodes, exampleCoverage, documentedBranches);
  output.set(
    'index.json',
    json({
      schemaVersion: version,
      schemaSha256: schemaHash,
      semanticSources,
      modules: map.modules,
      components: catalog.map((c): { type: string; file: string } => ({ type: c.type, file: `components/${c.type}.md` })),
      nodes: nodes.map(({ schema: s, ...n }): ReferenceNodeSummary => ({
        ...n,
        enum: s.enum,
        const: s.const,
        ref: s.$ref,
      })),
      exampleCoverage,
      branchCoverage: documentedBranches,
      semanticGaps,
    }),
  );
  for (const component of catalog) {
    if (!output.has(`components/${component.type}.md`)) {
      throw new Error(`Undocumented component: ${component.type}`);
    }
  }
  validateReferenceLinks(output);
  return output;
}

function renderStructure(
  file: string,
  prefix: string,
  nodes: ReferenceNode[],
  map: ReferenceMap,
): string {
  let body = '';
  for (const node of nodes.filter((n): boolean => n.module === file)) {
    const s = node.schema;
    const field = node.path.split('.').at(-1) ?? node.path;
    const note =
      own(map.fieldNotes, node.pointer) ??
      s.description ??
      own(map.fieldNotes, field) ??
      '结合本节用途与所在结构解释；引用节点见目标类型。';
    const target = s.$ref ? nodes.find((n): boolean => n.pointer === s.$ref) : undefined;
    body += `<a id="${anchor(node.pointer)}"></a>\n\n### \`${node.path}\`\n\n`;
    body += `Schema位置：\`${node.pointer}\`。${target ? `目标：[${s.$ref}](${prefix}${target.module}#${anchor(target.pointer)})。` : ''}\n\n`;
    body += '| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |\n|---|---|---|---|---|\n';
    const defaultNote = Object.hasOwn(s, 'default')
      ? `Schema default=${JSON.stringify(s.default)}`
      : 'Schema未设默认；装配/运行时默认见语义说明';
    const cells = [typeOf(s), node.required, constraints(s), defaultNote, note];
    body += `| ${cells.map(cell).join(' | ')} |\n\n`;
    body += renderEnum(node, map);
  }
  return body;
}

function renderEnum(node: ReferenceNode, map: ReferenceMap): string {
  const s = node.schema;
  let body = '';
  const values = enumValues(s);
  if (values.length > 0) {
    body += '| 允许值 | 解释与适用条件 |\n|---|---|\n';
    for (const value of values) {
      const fallback =
        s.const !== undefined
          ? `用于选择${node.path}分支；同分支其它约束同时成立。`
          : '待补语义解释，当前仅证实Schema允许。';
      const note = enumNote(map, node.pointer, value) ?? fallback;
      body += `| ${cell(JSON.stringify(value))} | ${cell(note)} |\n`;
    }
    body += '\n';
  }
  return body;
}

function renderRules(
  module: ReferenceMap['modules'][string],
  prefix: string,
  rules: Rule[],
): string {
  let body = '';
  body += '## 语义规则与反例（生成）\n\n';
  for (const id of module.rules ?? []) {
    const rule = rules.find((r): boolean => r.id === id);
    if (!rule) {
      throw new Error(`Missing reference rule: ${id}`);
    }
    const links = rule.invalid.map((name): string => `[${name}](${prefix}errors/${name}.json)`).join('、');
    body += `- \`${rule.id}\`：${rule.description}。反例：${links}。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。\n`;
  }
  return body;
}

interface ModuleContext {
  authorRoot: string;
  metadata: string;
  map: ReferenceMap;
  nodes: ReferenceNode[];
  rules: Rule[];
  inputs: Map<string, string>;
  output: Map<string, string>;
  exampleCoverage: ExampleCoverage[];
}
async function renderModules({
  authorRoot,
  metadata,
  map,
  nodes,
  rules,
  inputs,
  output,
  exampleCoverage,
}: ModuleContext): Promise<void> {
  for (const [file, module] of Object.entries(map.modules)) {
    let body = projectSourceReferenceLinks(
      await readFile(path.join(authorRoot, file), 'utf8'),
      file,
    );
    const prefix = file.startsWith('components/') ? '../' : '';
    body += `\n\n${metadata.replace('SCHEMA_LINK', `${prefix}schema.json`)}`;
    body += '## 结构与分支（生成）\n\n';
    body += renderStructure(file, prefix, nodes, map);
    body += renderRules(module, prefix, rules);
    body += '\n## 示例与溯源（生成）\n\n';
    for (const example of exampleCoverage.filter(
      (e): string | false | undefined => `components/${e.type}.md` === file && e.file,
    )) {
      body += `- [${example.variant ?? '最小组件'}](${prefix}${example.file})：独立完整页面，保留必要语义依赖。\n`;
    }
    for (const example of module.examples) {
      output.set(`examples/${example}.json`, referenceExampleContent(example, inputs));
      body += `- [${example}](${prefix}examples/${example}.json)：完整合法页面；查询仅为静态契约证据。\n`;
    }
    const snippet = exampleCoverage.find(
      (e): string | false | undefined => `components/${e.type}.md` === file && e.file && e.pointer,
    );
    if (snippet?.file && snippet.pointer) {
      const page: unknown = JSON.parse(requiredContent(output, snippet.file));
      const content = json(atPointer(page, snippet.pointer));
      body += `\n局部片段提取自[完整页面](${prefix}${snippet.file})的\`${snippet.pointer}\`；此片段依赖完整页面的数据源/字段，不能单独作为页面校验。\n\n`;
      body += `\`\`\`json\n${content}\`\`\`\n\n`;
    }
    for (const source of module.sources) {
      body += `- 源码/验证定位：\`${source}\`（仓库路径，非分发依赖）。\n`;
    }
    output.set(file, body);
  }
}
interface NegativeWitness { file: string; reason: string; rule: string; source: string }
interface WitnessInputs {
  map: ReferenceMap;
  branchCoverage: BranchCoverage[];
  vectors: Map<string, ErrorVector>;
  rules: Rule[];
  schema: JsonObject;
  nodes: ReferenceNode[];
}
function validateNegativeWitnesses({
  map,
  branchCoverage,
  vectors,
  rules,
  schema,
  nodes,
}: WitnessInputs): Map<string, NegativeWitness> {
  const negativeBranches = new Map<string, NegativeWitness>();
  for (const [pointer, exception] of Object.entries(map.branchExceptions ?? {})) {
    const branch = branchCoverage.find((b): boolean => b.schemaPointer === pointer);
    if (!branch || branch.file) {
      throw new Error(`Obsolete branch exception: ${pointer}`);
    }
    const file = `errors/${exception.case}.json`;
    const vector = vectors.get(file);

    const rule = rules.find((r): boolean => r.id === exception.rule);
    if (!vector || vector.invariant !== exception.rule) {
      throw new Error(`Invalid branch exception: ${pointer}`);
    }
    if (!rule?.invalid.includes(exception.case) || !exception.reason.trim()) {
      throw new Error(`Invalid branch exception: ${pointer}`);
    }
    const actual = validate(vector.input).map(
      ({ type, path: issuePath }): { type: typeof type; path: string } => ({
        type,
        path: issuePath,
      }),
    );
    const expected = vector.expected.map(
      ({ type, path: issuePath }): { type: string; path?: string } => ({
        type,
        path: issuePath,
      }),
    );
    if (!actual.length || json(actual) !== json(expected)) {
      throw new Error(`Stale branch rejection: ${pointer}`);
    }
    const hit = branchWitnesses(schema, new Map([[file, json(vector.input)]]), nodes).find(
      (b): boolean => b.schemaPointer === pointer,
    );
    if (!hit?.file) {
      throw new Error(`Negative witness does not exercise branch: ${pointer}`);
    }
    negativeBranches.set(pointer, {
      file,
      reason: exception.reason,
      rule: exception.rule,
      source: exception.source,
    });
  }
  return negativeBranches;
}
function renderBranchWitnesses(
  map: ReferenceMap,
  output: Map<string, string>,
  documentedBranches: DocumentedBranch[],
): void {
  for (const [file] of Object.entries(map.modules)) {
    const prefix = file.startsWith('components/') ? '../' : '';
    let body = `${requiredContent(output, file)}\n## 联合分支见证（生成）\n\n`;
    for (const branch of documentedBranches.filter((b): boolean => b.module === file)) {
      body += `- \`${branch.schemaPointer}\`：`;
      if (branch.file) {
        body += `[合法完整页面](${prefix}${branch.file})，JSON Pointer \`${branch.pointer}\`。\n`;
      } else if (branch.negativeWitness) {
        body += `[语义拒绝反例](${prefix}${branch.negativeWitness.file})：${branch.negativeWitness.reason}（规则 \`${branch.negativeWitness.rule}\`）。此项不计入合法示例覆盖。\n`;
      } else {
        body += '缺少见证。\n';
      }
    }
    output.set(file, `${body.trimEnd()}\n`);
  }
}

/** A synthesized recipe has no authored version stamp to preserve. */
function referenceExampleContent(example: string, inputs: Map<string, string>): string {
  const source = `page/conformance/valid/${example}.json`;
  const content = inputs.get(source);
  if (content === undefined) {
    throw new Error(`Missing reference example: ${source}`);
  }
  if (!example.startsWith('ioc-component-')) {
    return content;
  }
  const original = `page/conformance/valid/${example.slice('ioc-component-'.length)}.json`;
  return inputs.has(original) ? json(stableGeneratedExample(JSON.parse(content))) : content;
}

export function stableGeneratedExample(document: unknown): JsonObject {
  if (!isObject(document) || typeof document.schemaVersion !== 'string') {
    throw new Error('Invalid generated example');
  }
  if (!String(document.schemaVersion).startsWith('6.')) {
    return document;
  }
  const floor = requiredMinorVersion(document);
  const version = supportedVersions().find(
    (supported): boolean => supported.startsWith('6.') && Number(supported.split('.')[1]) >= floor,
  );
  if (!version) {
    throw new Error(`No supported generated example version for minor ${floor}`);
  }
  const example = { ...document, schemaVersion: version };
  const errors = validate(example);
  if (errors.length > 0) {
    throw new Error(`Generated example capability floor invalid: ${JSON.stringify(errors)}`);
  }
  return example;
}

/** 产物自身闭合：完整Bundle和只复制Skill目录都使用同一套相对链接。 */
export function validateReferenceLinks(outputs: Map<string, string>): void {
  for (const [file, text] of outputs) {
    if (file.endsWith('.md')) {
      for (const match of text.matchAll(/\[[^\]]*\]\((?<href>[^)]+)\)/g)) {
        const href = match.groups?.href ?? '';
        if (/^(?:https?:|mailto:)/.test(href)) {
          continue;
        }
        const [relative, fragment] = href.split('#');
        const target = path.posix.normalize(
          path.posix.join(path.posix.dirname(file), relative || path.posix.basename(file)),
        );
        const contents = outputs.get(target);
        if (target.startsWith('../') || contents === undefined) {
          throw new Error(`Broken reference link: ${file} -> ${href}`);
        }
        if (fragment && !contents.includes(`id="${fragment}"`)) {
          throw new Error(`Missing reference anchor: ${file} -> ${href}`);
        }
      }
    }
  }
}
