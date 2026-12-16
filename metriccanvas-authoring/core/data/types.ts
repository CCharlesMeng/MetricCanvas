import { createHash } from 'node:crypto';

export type FailureStage = 'discovery' | 'generation' | 'execution' | 'presentation' | 'save';

export interface QueryDataIssue {
  code: string;
  path: string;
  message: string;
  stage: FailureStage;
  candidates: string[];
  retry_safe: boolean;
}

export interface DqeExecutionResult {
  rows: Array<Record<string, unknown>>;
  totalCount: number | null;
  capturedAt: string | null;
}

export interface FormulaTrace {
  question: string;
  expression: string;
  referencedMetrics: string[];
}

export interface ScopeFilter {
  dimension: string;
  values: string[];
}

export interface UnitScope {
  businessDomain: string;
  groupBy: string[];
  timeRange: string;
  granularity: string;
  filters: ScopeFilter[];
}

export type FieldContract = Record<string, unknown> & {
  queryField: string;
  type: string;
  role: string;
  nullable?: boolean;
  label?: string;
  unit?: string;
  currency?: string;
  defaultFormat?: string;
};

export interface ExecutableUnit {
  dataSourceId: string;
  title: string | null;
  fields: Record<string, FieldContract>;
  queryBody: Record<string, unknown>;
  intent: string;
  pinnedComponent: string | null;
  scope: UnitScope;
  formulaTraces: FormulaTrace[];
}

export interface QueryDataResult {
  ok: boolean;
  units: ExecutableUnit[];
  executions: DqeExecutionResult[];
  dataContextVersion: string | null;
  sourceDescriptions: Array<Record<string, unknown>>;
  issues: QueryDataIssue[];
  completedStages: FailureStage[];
  warnings: Array<Record<string, unknown>>;
}

export interface DataOperationReceipt {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

export class PageBuildingIssue extends Error {
  readonly code: string;
  readonly path: string;
  readonly candidates: string[];

  constructor(code: string, path: string, message: string, candidates: readonly string[] = []) {
    super(message);
    this.name = 'PageBuildingIssue';
    this.code = code;
    this.path = path;
    this.candidates = [...candidates];
  }
}

export class DataContextError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DataContextError';
    this.code = code;
  }
}

export class SourceMappingError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'SourceMappingError';
    this.code = code;
  }
}

export const ERROR_CODES = [
  'DATA_CONTEXT_DOMAIN_AMBIGUOUS',
  'DATA_CONTEXT_GOVERNANCE_UNKNOWN',
  'DATA_CONTEXT_NAME_AMBIGUOUS',
  'DATA_CONTEXT_NAME_NOT_FOUND',
  'DATA_CONTEXT_PARTIAL',
  'DATA_CONTEXT_SCHEMA_ERROR',
  'DATA_CONTEXT_UNPARSEABLE',
  'DATA_CONTEXT_VERSION_CHANGED',
  'DIMENSION_NOT_IN_DATA_CONTEXT',
  'DIMENSION_VALUE_NOT_IN_DATA_CONTEXT',
  'DQE_EXECUTION_FAILED',
  'FORMULA_QUESTION_MISSING',
  'INPUT_INVALID',
  'METRIC_CATALOG_ENTRY_MISSING',
  'METRIC_DIMENSION_COMPATIBILITY_UNKNOWN',
  'METRIC_NOT_IN_DATA_CONTEXT',
  'PAGE_BUILD_SPEC_CLOSED_SET_ERROR',
  'PAGE_BUILD_SPEC_DUPLICATE_UNIT_ID',
  'PAGE_BUILD_SPEC_SCHEMA_ERROR',
  'PRESENTATION_FORMAT_ADJUSTED',
  'PRESENTATION_PRECISION_LIMIT',
  'QUERY_VALIDATION_CONFIG_ERROR',
  'RESULT_EVIDENCE_MISSING',
  'SOURCE_CONTEXT_MISMATCH',
  'SOURCE_DESCRIPTION_INVALID',
  'SOURCE_DESCRIPTION_UNAVAILABLE',
  'SOURCE_FIELD_CONTRACT_MISMATCH',
  'SOURCE_FIELD_IDENTITY_DUPLICATE',
  'SOURCE_FORMAT_UNSUPPORTED',
  'SOURCE_QUERY_MISMATCH',
  'SOURCE_ROWS_INVALID',
  'SOURCE_ROW_MAPPING_MISSING',
  'SOURCE_ROW_TYPE_MISMATCH',
  'SOURCE_RULES_UNSUPPORTED',
  'SOURCE_SCALE_UNSUPPORTED',
  'SOURCE_SEMANTIC_MAPPING_MISMATCH',
  'TIME_GRANULARITY_NOT_IN_DATA_CONTEXT',
  'TIME_GRANULARITY_UNSUPPORTED',
  'TIME_RANGE_REVERSED',
  'TIME_VALUE_CALENDAR_INVALID',
  'TIME_VALUE_PRECISION_INVALID',
] as const;

const GUIDANCE: Record<string, readonly [string, string, 'model' | 'integration']> = {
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
};

export function issueDetails(
  code: string,
  path = '',
  stage: FailureStage = 'generation',
): Record<string, unknown> {
  const known = Object.hasOwn(GUIDANCE, code) ? GUIDANCE[code] : undefined;
  if (known) {
    return {
      code,
      path,
      message: known[0],
      action: known[1],
      recoveryOwner: known[2],
    };
  }
  const isExec = stage === 'execution';
  return {
    code,
    path,
    message: '该步骤未完成；按错误码和字段位置核对当前契约，保留原始业务范围。',
    action: isExec ? 'inspect_execution_failure' : 'correct_affected_input',
    recoveryOwner: isExec ? 'integration' : 'model',
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function encodePointerSegment(part: string | number): string {
  return String(part).replaceAll('~', '~0').replaceAll('/', '~1');
}

export function joinPointer(base: string, part: string | number): string {
  const encoded = encodePointerSegment(part);
  return base ? `${base}/${encoded}` : `/${encoded}`;
}

export function pythonReprString(value: string): string {
  const escaped = value.replaceAll('\\', '\\\\');
  if (value.includes("'") && !value.includes('"')) {
    return `"${escaped}"`;
  }
  return `'${escaped.replaceAll("'", "\\'")}'`;
}
