import type { AnySchemaObject, ErrorObject } from 'ajv';
import { ownEntry } from '../own-entry';
import { pageSchema } from '../schema';

export interface SchemaDiagnosticDetails {
  code?: string;
  expected?: string;
  allowedValues?: ReadonlyArray<string | number | boolean>;
  hint?: string;
  fixOptions?: readonly string[];
}

type SchemaNode = Record<string, unknown>;

interface SchemaExpectation {
  expected: string;
  allowedValues?: ReadonlyArray<string | number | boolean>;
}

const definitions = (pageSchema as unknown as { definitions: Record<string, AnySchemaObject> })
  .definitions;

const DIRECT_SCHEMA_KEYS = ['type', 'properties', 'anyOf', 'oneOf', 'enum', 'const'] as const;
const MAX_INLINE_ENUM = 8;
const MAX_UNION_LABELS = 6;
const MAX_SUGGESTIONS = 3;

const COMMON_FIELD_ALIASES: Readonly<Record<string, readonly string[]>> = {
  label: ['title', 'name'],
  title: ['label'],
  name: ['id', 'title', 'label'],
  fields: ['rows', 'valueField', 'columns'],
  table: ['components', 'component'],
  component: ['components'],
  point: ['mode', 'from', 'to'],
  start: ['from'],
  end: ['to'],
  searchable: ['showSearch'],
  selectall: ['showSelectAll'],
  trendarrow: ['arrowRule'],
  trendcolor: ['colorRule'],
  columns: ['components'],
  header: ['title', 'iocHeader'],
  tooltip: ['description', 'tip'],
  widthpx: ['width'],
  sort: ['sortable', 'defaultSort'],
  filter: ['filterable', 'filterIds', 'filters'],
  filters: ['filterIds'],
  page: ['pagination'],
  pagesize: ['pagination'],
  datasource: ['data', 'dataSources'],
  value: ['valueField', 'field'],
  format: ['defaultFormat'],
  aligntext: ['align'],
  textalign: ['align'],
  click: ['actions', 'navigate', 'openDetail'],
  linkurl: ['href', 'navigate'],
  url: ['href'],
  children: ['components'],
  items: ['components', 'rows', 'options'],
  span: ['layout'],
  colspan: ['span'],
  type: ['kind', 'mode'],
  kind: ['type', 'mode'],
  mode: ['type', 'kind'],
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isPrimitiveValue(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function resolveRef(node: unknown, visited = new Set<string>()): SchemaNode | undefined {
  const record = asRecord(node);
  if (!record) {
    return undefined;
  }
  const ref = record.$ref;
  if (typeof ref !== 'string' || !ref.startsWith('#/definitions/') || visited.has(ref)) {
    return record;
  }
  const target = definitions[ref.slice('#/definitions/'.length)];
  if (!target) {
    return record;
  }
  visited.add(ref);
  return resolveRef(target, visited);
}

function unwrapSchema(node: unknown, visited = new Set<unknown>()): SchemaNode | undefined {
  const resolved = resolveRef(node);
  if (!resolved || visited.has(resolved)) {
    return resolved;
  }
  visited.add(resolved);
  const allOf = resolved.allOf;
  if (
    Array.isArray(allOf) &&
    allOf.length === 1 &&
    !DIRECT_SCHEMA_KEYS.some((key): boolean => key in resolved)
  ) {
    return unwrapSchema(allOf[0], visited);
  }
  return resolved;
}

function isForbiddenPropertySchema(schema: unknown): boolean {
  const record = asRecord(schema);
  if (!record || !('not' in record)) {
    return false;
  }
  const notSchema = asRecord(record.not);
  return notSchema !== undefined && Object.keys(notSchema).length === 0;
}

function collectPropsRecursive(
  node: unknown,
  allowed: Set<string>,
  forbidden: Set<string>,
  visited: Set<unknown>,
): void {
  const resolved = resolveRef(node);
  if (!resolved || visited.has(resolved)) {
    return;
  }
  visited.add(resolved);
  const props = asRecord(resolved.properties);
  if (props) {
    for (const [key, propSchema] of Object.entries(props)) {
      if (isForbiddenPropertySchema(propSchema)) {
        forbidden.add(key);
      } else {
        allowed.add(key);
      }
    }
  }
  if (Array.isArray(resolved.allOf)) {
    for (const member of resolved.allOf as readonly unknown[]) {
      collectPropsRecursive(member, allowed, forbidden, visited);
    }
  }
}

/** 提取当前对象 Schema 允许的全部属性名（解 $ref、合并 allOf、排除 { not: {} } 禁用属性）。 */
export function collectAllowedPropertyNames(parentSchema: unknown): string[] {
  const allowed = new Set<string>();
  const forbidden = new Set<string>();
  collectPropsRecursive(parentSchema, allowed, forbidden, new Set<unknown>());
  for (const key of forbidden) {
    allowed.delete(key);
  }
  return [...allowed].sort();
}

function findPropertySchema(
  node: unknown,
  propName: string,
  visited = new Set<unknown>(),
): SchemaNode | undefined {
  const resolved = resolveRef(node);
  if (!resolved || visited.has(resolved)) {
    return undefined;
  }
  visited.add(resolved);
  const props = asRecord(resolved.properties);
  if (props && propName in props) {
    return unwrapSchema(props[propName]);
  }
  if (Array.isArray(resolved.allOf)) {
    for (const member of resolved.allOf as readonly unknown[]) {
      const found = findPropertySchema(member, propName, visited);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

function editDistance(source: string, target: string): number {
  const rows = source.length;
  const cols = target.length;
  let previous = Array.from({ length: cols + 1 }, (_, index): number => index);
  for (let i = 1; i <= rows; i += 1) {
    const current = [i];
    for (let j = 1; j <= cols; j += 1) {
      const cost = source[i - 1] === target[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[cols];
}

function matchScore(extraLower: string, candidate: string): number | undefined {
  const candidateLower = candidate.toLowerCase();
  if (candidateLower === extraLower) {
    return 0;
  }
  const distance = editDistance(extraLower, candidateLower);
  const maxLen = Math.max(extraLower.length, candidateLower.length);
  const threshold = maxLen <= 4 ? 1 : Math.min(3, Math.floor(maxLen / 2));
  if (distance <= threshold) {
    return distance;
  }
  if (
    extraLower.length >= 3 &&
    (candidateLower.includes(extraLower) || extraLower.includes(candidateLower))
  ) {
    return threshold + 1;
  }
  return undefined;
}

function suggestFieldNames(extra: string, allowed: readonly string[]): string[] {
  const allowedSet = new Set(allowed);
  const extraLower = extra.toLowerCase();
  const aliases = ownEntry(COMMON_FIELD_ALIASES, extraLower) ?? [];
  const aliasHits = aliases.filter((name): boolean => allowedSet.has(name));
  const fuzzy: Array<{ name: string; score: number; diff: number }> = [];
  for (const name of allowed) {
    const score = matchScore(extraLower, name);
    if (score !== undefined) {
      fuzzy.push({ name, score, diff: Math.abs(name.length - extra.length) });
    }
  }
  fuzzy.sort(
    (a, b): number => a.score - b.score || a.diff - b.diff || a.name.localeCompare(b.name),
  );
  const merged: string[] = [];
  for (const name of [...aliasHits, ...fuzzy.map((item): string => item.name)]) {
    if (!merged.includes(name)) {
      merged.push(name);
    }
    if (merged.length >= MAX_SUGGESTIONS) {
      break;
    }
  }
  return merged;
}

/** 为 UNKNOWN_FIELD 生成包含合法属性清单、拼写/别名建议与 fixOptions 的诊断细节。 */
export function unknownFieldDetails(extra: string, parentSchema: unknown): SchemaDiagnosticDetails {
  const allowed = collectAllowedPropertyNames(parentSchema);
  if (allowed.length === 0) {
    return {
      code: 'UNKNOWN_FIELD',
      expected: 'only schema-defined properties',
      hint: `请移除未定义字段 "${extra}"，或核对属性拼写是否与 Schema 一致`,
    };
  }
  const suggestions = suggestFieldNames(extra, allowed);
  const allowedList = allowed.join(', ');
  const details: SchemaDiagnosticDetails = {
    code: 'UNKNOWN_FIELD',
    expected: 'only schema-defined properties',
    allowedValues: allowed,
    hint:
      suggestions.length > 0
        ? `未定义字段 "${extra}"，可能想写：${suggestions.join(' / ')}；当前对象允许的字段：${allowedList}`
        : `请移除未定义字段 "${extra}"，当前对象允许的字段：${allowedList}`,
  };
  if (suggestions.length > 0) {
    details.fixOptions = [
      ...suggestions.map((name): string => `将未定义字段 "${extra}" 改为 "${name}"`),
      `移除未定义字段 "${extra}"`,
    ];
  }
  return details;
}

function describeStringSchema(schema: SchemaNode): string {
  if (typeof schema.pattern === 'string') {
    return `string matching /${schema.pattern}/`;
  }
  const min = typeof schema.minLength === 'number' ? schema.minLength : undefined;
  const max = typeof schema.maxLength === 'number' ? schema.maxLength : undefined;
  if (min !== undefined && max !== undefined) {
    return `string (length ${min}..${max})`;
  }
  if (min !== undefined) {
    return `string (minLength >= ${min})`;
  }
  if (max !== undefined) {
    return `string (maxLength <= ${max})`;
  }
  return 'string';
}

function numericBound(
  inclusive: unknown,
  exclusive: unknown,
  inclusiveOp: '>=' | '<=',
  exclusiveOp: '>' | '<',
): string | undefined {
  if (typeof inclusive === 'number') {
    return `${inclusiveOp} ${inclusive}`;
  }
  return typeof exclusive === 'number' ? `${exclusiveOp} ${exclusive}` : undefined;
}

function describeNumericSchema(schema: SchemaNode, base: string): string {
  const lower = numericBound(schema.minimum, schema.exclusiveMinimum, '>=', '>');
  const upper = numericBound(schema.maximum, schema.exclusiveMaximum, '<=', '<');
  if (typeof schema.minimum === 'number' && typeof schema.maximum === 'number') {
    return `${base} (${schema.minimum}..${schema.maximum})`;
  }
  const bounds = [lower, upper].filter((item): item is string => item !== undefined);
  return bounds.length > 0 ? `${base} (${bounds.join(', ')})` : base;
}

function describeArraySchema(schema: SchemaNode): string {
  const min = typeof schema.minItems === 'number' ? schema.minItems : undefined;
  const max = typeof schema.maxItems === 'number' ? schema.maxItems : undefined;
  if (min !== undefined && max !== undefined) {
    return `array (${min}..${max} items)`;
  }
  if (min !== undefined) {
    return `array (minItems >= ${min})`;
  }
  if (max !== undefined) {
    return `array (maxItems <= ${max})`;
  }
  return 'array';
}

function describeObjectSchema(schema: SchemaNode): string {
  const required = Array.isArray(schema.required)
    ? schema.required.filter((item: unknown): item is string => typeof item === 'string')
    : [];
  if (required.length > 0) {
    return `object (required: ${required.join(', ')})`;
  }
  if (typeof schema.minProperties === 'number') {
    return `object (minProperties >= ${schema.minProperties})`;
  }
  return 'object';
}

function flattenUnionBranches(branches: readonly unknown[], depth: number): SchemaNode[] {
  const result: SchemaNode[] = [];
  for (const branch of branches) {
    const resolved = unwrapSchema(branch);
    if (!resolved) {
      continue;
    }
    const nested = resolved.anyOf ?? resolved.oneOf;
    if (Array.isArray(nested) && depth < 3) {
      result.push(...flattenUnionBranches(nested, depth + 1));
      continue;
    }
    result.push(resolved);
  }
  return result;
}

function branchDiscreteValues(schema: SchemaNode): {
  values: Array<string | number | boolean>;
  hasLiteral: boolean;
} {
  if ('const' in schema && isPrimitiveValue(schema.const)) {
    return { values: [schema.const], hasLiteral: true };
  }
  if (Array.isArray(schema.enum)) {
    const allowed = schema.enum.filter(isPrimitiveValue);
    return { values: allowed, hasLiteral: allowed.length > 0 };
  }
  return { values: [], hasLiteral: false };
}

function formatEnumExpectation(
  allowed: ReadonlyArray<string | number | boolean>,
  typeName: string,
  quoteStrings: boolean,
): string {
  if (allowed.length > MAX_INLINE_ENUM) {
    return `${typeName} (${allowed.length} allowed values)`;
  }
  return allowed
    .map((item): string => (quoteStrings && typeof item === 'string' ? JSON.stringify(item) : String(item)))
    .join(' | ');
}

function describeLeafSchema(schema: SchemaNode, quoteLiterals: boolean): SchemaExpectation {
  if ('const' in schema && isPrimitiveValue(schema.const)) {
    return { expected: JSON.stringify(schema.const), allowedValues: [schema.const] };
  }
  if (Array.isArray(schema.enum)) {
    const allowed = schema.enum.filter(isPrimitiveValue);
    if (allowed.length > 0) {
      const base = typeof schema.type === 'string' ? schema.type : 'enum';
      return {
        expected: formatEnumExpectation(allowed, base, quoteLiterals),
        allowedValues: allowed,
      };
    }
  }
  const type = schema.type;
  if (type === 'string') {
    return { expected: describeStringSchema(schema) };
  }
  if (type === 'integer' || type === 'number') {
    return { expected: describeNumericSchema(schema, type) };
  }
  if (type === 'boolean') {
    return { expected: 'boolean' };
  }
  if (type === 'array') {
    return { expected: describeArraySchema(schema) };
  }
  if (type === 'object' || asRecord(schema.properties)) {
    return { expected: describeObjectSchema(schema) };
  }
  return { expected: typeof type === 'string' ? type : 'valid schema value' };
}

function formatUnionLabels(labels: readonly string[]): string {
  if (labels.length <= MAX_UNION_LABELS) {
    return labels.join(' | ');
  }
  return `${labels.slice(0, MAX_UNION_LABELS - 1).join(' | ')} | ... (${labels.length} variants)`;
}

function describeUnionBranches(branches: readonly unknown[], depth: number): SchemaExpectation {
  const flat = flattenUnionBranches(branches, depth);
  const labels: string[] = [];
  const discrete: Array<string | number | boolean> = [];
  let hasLiteral = false;
  let hasBoolean = false;
  for (const branch of flat) {
    if (branch.type === 'boolean' && !('const' in branch) && !Array.isArray(branch.enum)) {
      hasBoolean = true;
    }
    const branchDiscrete = branchDiscreteValues(branch);
    if (branchDiscrete.hasLiteral) {
      hasLiteral = true;
    }
    for (const val of branchDiscrete.values) {
      if (!discrete.includes(val)) {
        discrete.push(val);
      }
    }
    const label = describeLeafSchema(branch, true).expected;
    if (!labels.includes(label)) {
      labels.push(label);
    }
  }
  let allowedValues: Array<string | number | boolean> | undefined;
  if (hasLiteral) {
    allowedValues = hasBoolean
      ? [
          true,
          false,
          ...discrete.filter((item): item is string | number => typeof item !== 'boolean'),
        ]
      : discrete;
  }
  return {
    expected: labels.length > 0 ? formatUnionLabels(labels) : 'value matching an allowed branch',
    allowedValues: allowedValues && allowedValues.length > 0 ? allowedValues : undefined,
  };
}

function describeSchemaExpectation(schema: unknown, depth = 0): SchemaExpectation | undefined {
  const resolved = unwrapSchema(schema);
  if (!resolved) {
    return undefined;
  }
  const union = resolved.anyOf ?? resolved.oneOf;
  if (Array.isArray(union)) {
    return describeUnionBranches(union, depth);
  }
  return describeLeafSchema(resolved, false);
}

/** 判断 anyOf/oneOf 分支中是否包含 enum 或 const 字面量分支。 */
export function hasDiscreteUnionBranch(branches: unknown): boolean {
  if (!Array.isArray(branches)) {
    return false;
  }
  return flattenUnionBranches(branches, 0).some(
    (branch): boolean => branchDiscreteValues(branch).hasLiteral,
  );
}

/** 为 MISSING_REQUIRED_FIELD 提取目标字段的精确类型/约束与可选枚举集合。 */
export function missingRequiredFieldDetails(
  missing: string,
  parentSchema: unknown,
): SchemaDiagnosticDetails {
  const propSchema = findPropertySchema(parentSchema, missing);
  const expectation = propSchema ? describeSchemaExpectation(propSchema) : undefined;
  if (!expectation) {
    return {
      code: 'MISSING_REQUIRED_FIELD',
      expected: `property "${missing}"`,
      hint: `请补充必填字段 "${missing}"`,
    };
  }
  const allowed = expectation.allowedValues;
  const suffix = allowed && allowed.length <= 12 ? `（允许值：${allowed.join(', ')}）` : '';
  const details: SchemaDiagnosticDetails = {
    code: 'MISSING_REQUIRED_FIELD',
    expected: expectation.expected,
    hint: `请补充必填字段 "${missing}"，期望 ${expectation.expected}${suffix}`,
  };
  if (allowed) {
    details.allowedValues = allowed;
  }
  return details;
}

const MAX_UNION_SKELETONS = 4;
const MAX_SKELETON_DEPTH = 2;

function pickSimpleUnionBranch(branches: readonly unknown[]): SchemaNode | undefined {
  const flat = flattenUnionBranches(branches, 0);
  const primitive = flat.find((b): boolean => 'const' in b || Array.isArray(b.enum) || b.type === 'string' || b.type === 'number' || b.type === 'integer' || b.type === 'boolean');
  return primitive ?? flat[0];
}

function synthesizeObjectPlaceholder(schema: SchemaNode, depth: number): Record<string, unknown> {
  const props = asRecord(schema.properties) ?? {};
  const required = Array.isArray(schema.required)
    ? schema.required.filter((item: unknown): item is string => typeof item === 'string')
    : [];
  const keys = required.length > 0 ? required : Object.keys(props).slice(0, 2);
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    result[key] = synthesizeSchemaPlaceholder(props[key], depth + 1);
  }
  return result;
}

function synthesizePrimitivePlaceholder(schema: SchemaNode): { hit: true; value: unknown } | undefined {
  if ('const' in schema && isPrimitiveValue(schema.const)) {
    return { hit: true, value: schema.const };
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return { hit: true, value: schema.enum[0] };
  }
  if (schema.type === 'string') {
    return { hit: true, value: '<string>' };
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    return { hit: true, value: typeof schema.minimum === 'number' ? schema.minimum : 0 };
  }
  if (schema.type === 'boolean') {
    return { hit: true, value: false };
  }
  return undefined;
}

function synthesizeSchemaPlaceholder(node: unknown, depth: number): unknown {
  const schema = unwrapSchema(node);
  if (!schema) {
    return '<value>';
  }
  const primitive = synthesizePrimitivePlaceholder(schema);
  if (primitive) {
    return primitive.value;
  }
  const union = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(union)) {
    const picked = pickSimpleUnionBranch(union);
    return picked ? synthesizeSchemaPlaceholder(picked, depth) : '<value>';
  }
  if (schema.type === 'array') {
    return depth < MAX_SKELETON_DEPTH && schema.items
      ? [synthesizeSchemaPlaceholder(schema.items, depth + 1)]
      : [];
  }
  if (schema.type === 'object' || asRecord(schema.properties)) {
    return depth < MAX_SKELETON_DEPTH ? synthesizeObjectPlaceholder(schema, depth) : {};
  }
  return '<value>';
}

/** 从 JSON Schema 联合分支自动合成去重后的最小合法对象骨架（零硬编码，随 Schema 真源同步）。 */
export function synthesizeUnionObjectSkeletons(branches: readonly unknown[]): string[] {
  const flat = flattenUnionBranches(branches, 0);
  const skeletons: string[] = [];
  for (const branch of flat) {
    if (branch.type !== 'object' && !asRecord(branch.properties)) {
      continue;
    }
    const required = Array.isArray(branch.required) ? branch.required : [];
    if (required.length === 0) {
      continue;
    }
    const snippet = JSON.stringify(synthesizeObjectPlaceholder(branch, 0));
    if (snippet.length <= 160 && !skeletons.includes(snippet)) {
      skeletons.push(snippet);
    }
    if (skeletons.length >= MAX_UNION_SKELETONS) {
      break;
    }
  }
  return skeletons;
}

/** 为 anyOf/oneOf 联合错误聚合分支形态说明、离散合法值集合与 Schema 派生最小对象骨架。 */
export function unionMismatchDetails(error: ErrorObject): SchemaDiagnosticDetails {
  if (!Array.isArray(error.schema)) {
    return {
      code: 'UNION_MISMATCH',
      expected: 'value matching one of the allowed schema branches',
      hint: '当前对象不匹配任意合法分支，请核对类型判别字段与结构',
    };
  }
  const expectation = describeUnionBranches(error.schema, 0);
  const allowed = expectation.allowedValues;
  const skeletons = synthesizeUnionObjectSkeletons(error.schema);
  const fixOptions =
    skeletons.length > 0
      ? skeletons.map((snippet): string => `最小合法分支示例：${snippet}`)
      : undefined;
  if (!allowed) {
    return {
      code: 'UNION_MISMATCH',
      expected: expectation.expected,
      hint: `当前取值不匹配任意合法分支，期望 ${expectation.expected}`,
      ...(fixOptions ? { fixOptions } : {}),
    };
  }
  const suffix = allowed.length <= 12 ? `（允许离散值：${allowed.join(', ')}）` : '';
  return {
    code: 'UNION_MISMATCH',
    expected: expectation.expected,
    allowedValues: allowed,
    hint: `取值不合法，期望 ${expectation.expected}${suffix}`,
    ...(fixOptions ? { fixOptions } : {}),
  };
}
