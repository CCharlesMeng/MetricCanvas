import type { Component, DataSource, DraftPage, InitialRows, JsonRecord } from './model';
import { createHash } from 'node:crypto';
import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import { canonicalizeJson } from '../../../packages/page/src/canonical-json';
import type { TypedError } from '../../../packages/page/src/errors';
import { parsePage } from '../../../packages/page/src/validate';
import { versionPolicy } from '../../../packages/page/src/version';
import { evaluationContextIssue, type TemporalEvaluation } from '../page/evaluation-context';

export type { JsonRecord } from './model';

export function ownValue<T>(values: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(values, key) ? values[key] : undefined;
}

/** Preserve JSON keys such as __proto__ without invoking inherited setters. */
export function writeEntry<T>(values: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(values, key, {
    value,
    configurable: true,
    enumerable: true,
    writable: true,
  });
}

export function initialRows(source: DataSource['source']): InitialRows | undefined {
  if (source.type === 'inline') {
    return source;
  }
  return source.initial;
}

export function queryField(field: JsonRecord, fallback: string): string {
  return typeof field.queryField === 'string' ? field.queryField : fallback;
}

export function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export interface MultislotOperationResult {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

export interface PageContractIssue {
  type: string;
  path: string;
  message: string;
  code?: string;
  expected?: string;
  allowedValues?: Array<string | number | boolean>;
  hint?: string;
}

const ajv = new Ajv({ allErrors: true, strict: false, validateSchema: false, verbose: true });
const validatorCache = new WeakMap<object, ValidateFunction>();

const GUIDANCE: Record<string, readonly [string, string, string]> = {
  RESULT_SCOPE_MISMATCH: [
    '引用无法在当前创作轮次读取。sources 的值直接使用本轮 query_data 返回的原始 resultRef；由集成程序核对轮次和共享存储。',
    'check_current_turn_and_store',
    'integration',
  ],
  RESULT_VERSION_STALE: [
    '结果对应的数据上下文已变化；保留已有页面，核对所需数据版本后仅重查受影响项。',
    'refresh_affected_request',
    'model',
  ],
  RESULT_VALIDATION_POLICY_CHANGED: [
    '结果的校验策略已改变；当前策略下重查受影响项。',
    'refresh_affected_request',
    'model',
  ],
  RESULT_NOT_READY: [
    '该结果尚未就绪；读取同一 resultRef 的状态，其他独立内容可继续。',
    'read_result_status',
    'model',
  ],
  COMPOSE_REQUEST_INVALID: [
    '页面组装请求的外层结构不合法；修正请求结构并复用已有 resultRef。',
    'correct_request',
    'model',
  ],
  QUERY_REQUEST_INVALID: [
    '查询批的外层结构不合法；修正请求结构，保留业务条件。',
    'correct_request',
    'model',
  ],
  OPERATION_INVALID: [
    '编辑操作不符合契约；按 operationId、字段位置和 constraint 修正该操作，保留其他独立操作。',
    'correct_affected_input',
    'model',
  ],
  WORK_BUSY: ['同轮操作正在进行；等待后读取工作稿状态。', 'read_work_status', 'model'],
  TIME_GRANULARITY_UNSUPPORTED: [
    '时间粒度只支持 year、month、day；M 等价于 month。',
    'correct_time_granularity',
    'model',
  ],
  TIME_VALUE_PRECISION_INVALID: [
    '时间值必须匹配粒度：year 用 YYYY，month 用 YYYY-MM，day 用 YYYY-MM-DD；月和日可用同精度紧凑写法，不能截去日改变范围。',
    'correct_time_precision',
    'model',
  ],
  TIME_VALUE_CALENDAR_INVALID: [
    '时间值不是有效日历日期；核对年份、月份、月末及闰年。',
    'correct_calendar_date',
    'model',
  ],
  TIME_RANGE_REVERSED: [
    '开始时间晚于结束时间；按原始业务需求修正起止值。',
    'correct_time_range',
    'model',
  ],
  TIME_GRANULARITY_NOT_IN_DATA_CONTEXT: [
    '当前数据上下文未声明该粒度；核对可用粒度与原始需求。',
    'check_time_capability',
    'model',
  ],
  DATA_CONTEXT_NAME_NOT_FOUND: [
    '当前业务域未找到所选名称；核对规范名称、受治理别名及可见域候选，选择后重新授权。',
    'check_governed_name',
    'model',
  ],
  METRIC_NOT_IN_DATA_CONTEXT: [
    '当前业务域未找到该指标；核对精确名称或当前授权快照中的跨域候选，不自动改用派生指标。',
    'check_governed_metric',
    'model',
  ],
  TYPE_CHANGE_UNSUPPORTED: [
    '目标组件不能直接转换：需要支持的数据组件和唯一 main 数据槽。先读取该组件的实际类型与绑定。',
    'inspect_component_binding',
    'model',
  ],
  TYPE_CHANGE_COMPUTED_SOURCE_UNSUPPORTED: [
    '当前组件使用计算数据源，直接类型转换不支持此来源。',
    'inspect_component_binding',
    'model',
  ],
  TYPE_CHANGE_REQUIRES_ROW_EVIDENCE: [
    '转换需要行数证据；保留原组件并核对对应结果。',
    'inspect_result_evidence',
    'model',
  ],
  STRUCTURE_SOURCE_NOT_FOUND: [
    '指定来源不在本次可用来源中；使用本轮已授权结果对应的来源引用。',
    'select_available_source',
    'model',
  ],
  STRUCTURE_ROW_SELECTION_UNVERIFIED: [
    '无法证明行集合完整或匹配字段不是维度；核对完整结果与 totalCount。',
    'inspect_result_coverage',
    'model',
  ],
  STRUCTURE_ROW_SELECTION_AMBIGUOUS: [
    '指标卡需要唯一行或唯一维度匹配；当前匹配数不是一行。',
    'correct_unique_match',
    'model',
  ],
  STRUCTURE_CHANGE_FIELD_INVALID: [
    '变化字段必须已列入 fields、为 measure 且未被重复消费。',
    'correct_change_field',
    'model',
  ],
  STRUCTURE_CHANGE_RELATION_UNVERIFIED: [
    '变化字段与主指标的关系未被所选证据证实。',
    'select_relation_evidence',
    'model',
  ],
  STRUCTURE_CHANGE_UNIT_INVALID: [
    '变化字段需要 number 类型及 % 单位。',
    'check_change_unit',
    'model',
  ],
  DQE_ITEM_ERROR: [
    '执行服务返回条目失败；没有证据确定具体业务原因，请按关联调用检查服务。',
    'inspect_execution_failure',
    'integration',
  ],
  DQE_QUERY_REJECTED: [
    '执行服务拒绝该查询；核对服务诊断，保留原始业务范围。',
    'inspect_execution_failure',
    'integration',
  ],
  DQE_FORBIDDEN: [
    '执行服务拒绝访问；由集成方检查当前身份和授权。',
    'check_execution_authorization',
    'integration',
  ],
  VALIDATOR_ENVIRONMENT_ERROR: [
    'Node.js 22+ 页面校验环境或本地校验 Bridge 不可用、完整性不匹配或执行失败；由集成方检查 Node.js 22+ 与完整校验产物。',
    'check_validator_environment',
    'integration',
  ],
};

export class StructureError extends Error {
  readonly code: string;
  readonly path: string;
  readonly reason?: string;
  readonly candidates: readonly string[];

  constructor(
    code: string,
    path = '',
    message?: string,
    options: { reason?: string; candidates?: readonly string[] } = {},
  ) {
    super(message ?? code);
    this.code = code;
    this.path = path;
    this.reason = options.reason;
    this.candidates = options.candidates ?? [];
  }

  issue(): JsonRecord {
    const value = publicIssue(this);
    if (this.candidates.length > 0) {
      value.candidates = this.candidates.slice(0, 10);
    }
    return value;
  }
}

export class EditFailure extends Error {
  readonly code: string;
  readonly path: string;
  readonly reason?: string;

  constructor(code: string, path = '', reason?: string) {
    super(code);
    this.code = code;
    this.path = path;
    this.reason = reason;
  }
}

export class PageBuildingIssue extends Error {
  readonly code: string;
  readonly path: string;

  constructor(code: string, path: string, message: string) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

export function isPlainObject(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function clone<T>(value: T): T {
  if (value === undefined) {
    return value;
  }
  return structuredClone(value);
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (isList(left) && isList(right)) {
    return (
      left.length === right.length &&
      left.every((item, index): boolean => deepEqual(item, right[index]))
    );
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left).filter((key): boolean => left[key] !== undefined);
    const rightKeys = Object.keys(right).filter((key): boolean => right[key] !== undefined);
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key): boolean => Object.hasOwn(right, key) && deepEqual(left[key], right[key]),
      )
    );
  }
  return false;
}

export function canonicalSha256(value: unknown): string {
  return createHash('sha256').update(canonicalizeJson(value), 'utf8').digest('hex');
}

export function escapePointer(part: unknown): string {
  return String(part).replaceAll('~', '~0').replaceAll('/', '~1');
}

const INLINE_IGNORED_META_KEYS = new Set(['$defs', 'definitions', '$schema', '$id']);

function removeSchemaMeta(value: unknown): void {
  if (isList(value)) {
    value.forEach(removeSchemaMeta);
    return;
  }
  if (!isPlainObject(value)) {
    return;
  }
  delete value.$schema;
  delete value.$id;
  Object.values(value).forEach(removeSchemaMeta);
}

export function stripSchemaMeta<T>(value: T): T {
  const copy = clone(value);
  removeSchemaMeta(copy);
  return copy;
}

export function inlineLocalRefs(
  value: unknown,
  root: JsonRecord,
  visiting: ReadonlySet<string> = new Set(),
): unknown {
  if (isList(value)) {
    return value.map((item): unknown => inlineLocalRefs(item, root, visiting));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const reference = value.$ref;
  if (
    typeof reference === 'string' &&
    (reference.startsWith('#/$defs/') || reference.startsWith('#/definitions/'))
  ) {
    if (visiting.has(reference)) {
      throw new Error('Recursive schema requires a registered MCP definition');
    }
    let target: unknown = root;
    for (const token of reference.slice(2).split('/')) {
      target = isPlainObject(target)
        ? ownValue(target, token.replaceAll('~1', '/').replaceAll('~0', '~'))
        : undefined;
    }
    const nextVisiting = new Set(visiting);
    nextVisiting.add(reference);
    const { $ref: _ignored, ...siblings } = value;
    return inlineLocalRefs(
      { ...(isPlainObject(target) ? target : {}), ...siblings },
      root,
      nextVisiting,
    );
  }
  const out = new Map<string, unknown>();
  for (const [key, item] of Object.entries(value)) {
    if (!INLINE_IGNORED_META_KEYS.has(key)) {
      out.set(key, inlineLocalRefs(item, root, visiting));
    }
  }
  return Object.fromEntries(out);
}

export function compileValidator(schema: object): ValidateFunction {
  const cached = validatorCache.get(schema);
  if (cached !== undefined) {
    return cached;
  }
  const compiled = ajv.compile(stripSchemaMeta(schema));
  validatorCache.set(schema, compiled);
  return compiled;
}

export function isSchemaValid(schema: object, value: unknown): boolean {
  return Boolean(compileValidator(schema)(value));
}

export function issueDetails(
  code: string,
  path = '',
  stage: 'generation' | 'execution' = 'generation',
): JsonRecord {
  const fallback: readonly [string, string, string] = [
    '该步骤未完成；按错误码和字段位置核对当前契约，保留原始业务范围。',
    stage === 'execution' ? 'inspect_execution_failure' : 'correct_affected_input',
    stage === 'execution' ? 'integration' : 'model',
  ];
  const [message, action, recoveryOwner] = ownValue(GUIDANCE, code) ?? fallback;
  return {
    code,
    path,
    message,
    action,
    recoveryOwner,
  };
}

export function publicIssue(error: {
  code: string;
  path?: string;
  reason?: string;
  stage?: 'generation' | 'execution';
}): JsonRecord {
  const result = issueDetails(error.code, error.path ?? '', error.stage ?? 'generation');
  if (error.reason !== undefined) {
    result.reason = error.reason;
  }
  return result;
}

export function validateInput(schema: object, value: unknown, issues: JsonRecord[]): boolean {
  const validate = compileValidator(schema);
  if (validate(value)) {
    return true;
  }
  const seenRequired = new Set<string>();
  for (const error of validate.errors ?? []) {
    if (error.keyword === 'required') {
      const key = `${error.instancePath}::${error.schemaPath}`;
      if (seenRequired.has(key)) {
        continue;
      }
      seenRequired.add(key);
    }
    issues.push({
      ...issueDetails('INPUT_INVALID', error.instancePath),
      constraint: error.keyword,
    });
  }
  return false;
}

function selectOperationVariant(schema: JsonRecord, value: unknown): JsonRecord {
  if (!isPlainObject(value) || !isList(schema.oneOf)) {
    return schema;
  }
  const branches = schema.oneOf.filter(
    (branch): branch is JsonRecord =>
      isPlainObject(branch) &&
      isPlainObject(branch.properties) &&
      isPlainObject(branch.properties.type) &&
      branch.properties.type.const === value.type,
  );
  return branches.length === 1 ? branches[0] : schema;
}

const EXPECTED_SCHEMA_KEYWORDS = new Set(['type', 'enum', 'const', 'pattern']);

function appendExpected(issue: JsonRecord, error: ErrorObject): void {
  if (error.keyword === 'required' && Array.isArray(error.schema) && isPlainObject(error.data)) {
    const data = error.data;
    issue.expected = error.schema.filter((key: string): boolean => !(key in data)).slice(0, 20);
    return;
  }
  if (EXPECTED_SCHEMA_KEYWORDS.has(error.keyword)) {
    issue.expected = clone(error.schema);
  }
}

export function schemaIssues(
  schema: JsonRecord,
  value: unknown,
  code: string,
  basePath = '',
): JsonRecord[] {
  const targetSchema = selectOperationVariant(schema, value);
  const validate = compileValidator(targetSchema);
  if (validate(value)) {
    return [];
  }
  const seenRequired = new Set<string>();
  const issues: JsonRecord[] = [];
  for (const error of validate.errors ?? []) {
    if (error.keyword === 'required') {
      const reqKey = `${error.instancePath}::${error.schemaPath}`;
      if (seenRequired.has(reqKey)) {
        continue;
      }
      seenRequired.add(reqKey);
    }
    const issue = issueDetails(code, basePath + error.instancePath);
    issue.constraint = error.keyword;
    appendExpected(issue, error);
    issues.push(issue);
    if (issues.length === 10) {
      break;
    }
  }
  return issues;
}

function walkComponentTree(component: Component, out: Component[]): void {
  out.push(component);
  const props = component.props ?? {};
  if (component.type === 'compositeCard') {
    for (const child of props.components ?? []) {
      walkComponentTree(child, out);
    }
    return;
  }
  if (component.type !== 'tabContainer') {
    return;
  }
  for (const tab of props.tabs ?? []) {
    if (tab.component !== undefined) {
      walkComponentTree(tab.component, out);
    }
    for (const child of tab.components ?? []) {
      walkComponentTree(child, out);
    }
  }
}

export function walkSectionComponents(page: Pick<DraftPage, 'sections'>): Component[] {
  const out: Component[] = [];
  for (const section of page.sections ?? []) {
    for (const component of section.components ?? []) {
      walkComponentTree(component, out);
    }
  }
  return out;
}

export function walkAllPageComponents(page: DraftPage): Component[] {
  const out = walkSectionComponents(page);
  for (const detail of page.detailViews ?? []) {
    if (detail?.mode === 'snapshot') {
      for (const component of detail.components ?? []) {
        walkComponentTree(component, out);
      }
    }
  }
  return out;
}

function isFieldBindingLeaf(leaf: unknown): leaf is { data?: string; field: string } {
  if (!isPlainObject(leaf) || typeof leaf.field !== 'string') {
    return false;
  }
  return leaf.data === undefined || typeof leaf.data === 'string';
}

export function bindingKeys(binding: unknown): Array<readonly [string, string]> {
  const leaves =
    isPlainObject(binding) &&
    isPlainObject(binding.byFilter) &&
    isPlainObject(binding.byFilter.cases)
      ? Object.values(binding.byFilter.cases)
      : [binding];
  const seen = new Set<string>();
  const pairs: Array<readonly [string, string]> = [];
  for (const leaf of leaves) {
    let pair: readonly [string, string];
    if (typeof leaf === 'string') {
      pair = ['main', leaf];
    } else if (isFieldBindingLeaf(leaf)) {
      pair = [leaf.data ?? 'main', leaf.field];
    } else {
      continue;
    }
    const token = `${pair[0]}\u0000${pair[1]}`;
    if (!seen.has(token)) {
      seen.add(token);
      pairs.push(pair);
    }
  }
  return pairs;
}

function toContractIssue(error: TypedError): PageContractIssue {
  return {
    type: error.type,
    path: error.path,
    message: error.message,
    ...(error.code !== undefined ? { code: error.code } : {}),
    ...(error.expected !== undefined ? { expected: error.expected } : {}),
    ...(error.allowedValues !== undefined ? { allowedValues: [...error.allowedValues] } : {}),
    ...(error.hint !== undefined ? { hint: error.hint } : {}),
  };
}

function temporalContext(value: unknown): TemporalEvaluation | undefined {
  if (
    isPlainObject(value) &&
    typeof value.instant === 'string' &&
    typeof value.timeZone === 'string'
  ) {
    return { instant: value.instant, timeZone: value.timeZone };
  }
  return undefined;
}

export function validatePageDocument(document: unknown, evaluation?: unknown): PageContractIssue[] {
  const req: JsonRecord = { document };
  if (evaluation !== undefined) {
    req.evaluation = evaluation;
  }
  const ctxIssue = evaluationContextIssue('page.validate', req);
  if (ctxIssue !== undefined) {
    return [{ type: ctxIssue.code, path: ctxIssue.path, message: ctxIssue.message }];
  }
  const parsed = parsePage(document, { evaluation: temporalContext(evaluation) });
  return parsed.ok ? [] : parsed.errors.map(toContractIssue);
}

function validDraft(
  value: unknown,
  evaluation: unknown,
  issues: PageContractIssue[],
): value is DraftPage {
  issues.push(...validatePageDocument(value, evaluation));
  return issues.length === 0;
}

export function normalizePageDocument(
  value: unknown,
  evaluation?: unknown,
): { ok: true; document: DraftPage; errors: [] } | { ok: false; errors: PageContractIssue[] } {
  const issues: PageContractIssue[] = [];
  if (!validDraft(value, evaluation, issues)) {
    return { ok: false, errors: issues };
  }
  const document = clone(value);
  if (!['6.5', '6.13', '6.14'].includes(document.schemaVersion)) {
    document.schemaVersion = versionPolicy.current;
  }
  document.layout = document.layout ?? document.layoutForm ?? 'report';
  delete document.layoutForm;
  return { ok: true, document, errors: [] };
}

function collectGroupFields(
  group: JsonRecord,
  groupName: string,
  {
    role,
    basePath,
    fields,
    paths,
    issues,
  }: {
    role: string;
    basePath: string;
    fields: Map<string, JsonRecord>;
    paths: Map<string, string>;
    issues: PageContractIssue[];
  },
): void {
  for (const [fieldId, rawDef] of Object.entries(group)) {
    if (!isPlainObject(rawDef)) {
      continue;
    }
    const path = `${basePath}/${groupName}/${escapePointer(fieldId)}`;
    if (fields.has(fieldId)) {
      issues.push({ type: 'SCHEMA_ERROR', path, message: `duplicate grouped field: ${fieldId}` });
      continue;
    }
    if (rawDef.label === fieldId) {
      issues.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/label`,
        message: `field label equals its id and must be omitted: ${fieldId}`,
      });
    }
    fields.set(fieldId, { ...rawDef, role: rawDef.type === 'money' ? 'measure' : role });
    paths.set(fieldId, path);
  }
}

export function resolvedFields(
  rawFields: JsonRecord,
  basePath: string,
): {
  fields: Record<string, JsonRecord>;
  paths: Record<string, string>;
  issues: PageContractIssue[];
} {
  if ('dimensions' in rawFields || 'measures' in rawFields) {
    const groupedFields = new Map<string, JsonRecord>();
    const groupedPaths = new Map<string, string>();
    const issues: PageContractIssue[] = [];
    for (const [groupName, role] of [
      ['dimensions', 'dimension'],
      ['measures', 'measure'],
    ] as const) {
      const group = rawFields[groupName];
      if (isPlainObject(group)) {
        collectGroupFields(group, groupName, {
          role,
          basePath,
          fields: groupedFields,
          paths: groupedPaths,
          issues,
        });
      }
    }
    return {
      fields: Object.fromEntries(groupedFields),
      paths: Object.fromEntries(groupedPaths),
      issues,
    };
  }
  const fields = new Map<string, JsonRecord>();
  const paths = new Map<string, string>();
  for (const [fieldId, definition] of Object.entries(rawFields)) {
    if (!isPlainObject(definition)) {
      continue;
    }
    fields.set(fieldId, definition);
    paths.set(fieldId, `${basePath}/${escapePointer(fieldId)}`);
  }
  return { fields: Object.fromEntries(fields), paths: Object.fromEntries(paths), issues: [] };
}
