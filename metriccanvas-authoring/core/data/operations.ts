import type { ErrorObject, ValidateFunction } from 'ajv';
import pageBuildSpecSchema from '../../contracts/authored/page-build-spec.schema.json';
import { compileSchema, stripSchemaMeta, topLevelErrors } from './ajv-helpers';
import { buildQuerySource, effectiveQuery } from './executable-units';
import { finalizeQueryData, mapQueryFields, prepareQueryData } from './query';
import {
  type DataOperationReceipt,
  type DqeExecutionResult,
  ERROR_CODES,
  type ExecutableUnit,
  isRecord,
  issueDetails,
  type QueryDataResult,
} from './types';
import { createValidationPolicy } from './validation-policy';
import { DATA_SELF_TESTS } from './vectors';

export { parseDataContext } from './data-context';
export { buildQuerySource, deriveExecutableUnits, effectiveQuery } from './executable-units';
export { applyFieldPresentation } from './field-presentation';
export { validatePageBuildSpec } from './page-build-spec';
export { finalizeQueryData, mapQueryFields, prepareQueryData, validateQuerySpec } from './query';
export {
  deriveSourceFields,
  mapSourceDescription,
  querySha256,
  validateMappedRows,
} from './source-mapping';
export { normalizeTime, TimeRangeError, timeIssue, timeValue } from './time-range';
export {
  type DataOperationReceipt,
  type DqeExecutionResult,
  ERROR_CODES,
  type ExecutableUnit,
  type FieldContract,
  type QueryDataIssue,
  type QueryDataResult,
} from './types';
export {
  createValidationPolicy,
  governanceWarnings,
  normalizeRequest,
  querySnapshotSchema,
} from './validation-policy';
export { DATA_SELF_TESTS, type DataSelfTestVector } from './vectors';

const CANONICAL_EXECUTION_ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['rows'],
  properties: {
    rows: { type: 'array', items: { type: 'object' } },
    totalCount: { type: ['integer', 'null'], minimum: 0 },
    capturedAt: { type: ['string', 'null'] },
  },
};

const RAW_DQE_EXECUTION_ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  required: ['data'],
  not: {
    anyOf: [{ required: ['rows'] }, { required: ['totalCount'] }],
  },
  properties: {
    data: { type: 'array', items: { type: 'object' } },
    total_count: { type: ['integer', 'null'], minimum: 0 },
    capturedAt: { type: ['string', 'null'] },
    code: { type: 'string' },
    retDesc: { type: ['string', 'null'] },
    dqe: { type: ['object', 'null'] },
  },
};

const EXECUTION_ITEM_SCHEMA = {
  oneOf: [CANONICAL_EXECUTION_ITEM_SCHEMA, RAW_DQE_EXECUTION_ITEM_SCHEMA],
};

const SHARED_INPUT_PROPERTIES = {
  dataContext: { type: 'object' },
  strict: { type: 'boolean' },
  sourceDescriptions: { type: 'array', items: { type: 'object' } },
  requireSourceDescription: { type: 'boolean' },
  stableFieldIds: { type: 'boolean' },
};

const COMPACT_QUERY_INPUT = {
  type: 'object',
  additionalProperties: false,
  required: ['spec', 'dataContext'],
  properties: {
    spec: { type: 'object' },
    ...SHARED_INPUT_PROPERTIES,
  },
};

const COMPACT_NORMALIZE_INPUT = {
  type: 'object',
  additionalProperties: false,
  required: ['spec', 'dataContext', 'executions'],
  properties: {
    spec: { type: 'object' },
    ...SHARED_INPUT_PROPERTIES,
    executions: { type: 'array', items: EXECUTION_ITEM_SCHEMA },
  },
};

const OUTPUT_SCHEMA = {
  type: 'object',
  required: ['execution'],
  properties: {
    execution: { const: 'not-run' },
    dataContextVersion: { type: 'string' },
    units: { type: 'array', items: { type: 'object' } },
    sources: { type: 'object' },
    coverage: { type: 'array', items: { type: 'object' } },
    evidence: { const: 'supplied' },
  },
};

const inlinedSpecSchema = stripSchemaMeta(
  pageBuildSpecSchema as unknown as Record<string, unknown>,
);

const queryInputValidator = compileSchema(
  {
    type: 'object',
    additionalProperties: false,
    required: ['spec', 'dataContext'],
    properties: {
      spec: structuredClone(inlinedSpecSchema),
      ...SHARED_INPUT_PROPERTIES,
    },
  },
  { verbose: true },
);

const normalizeInputValidator = compileSchema(
  {
    type: 'object',
    additionalProperties: false,
    required: ['spec', 'dataContext', 'executions'],
    properties: {
      spec: structuredClone(inlinedSpecSchema),
      ...SHARED_INPUT_PROPERTIES,
      executions: { type: 'array', items: EXECUTION_ITEM_SCHEMA },
    },
  },
  { verbose: true },
);

export const DATA_OPERATIONS = {
  'query.prepare': {
    inputSchema: COMPACT_QUERY_INPUT,
    outputSchema: structuredClone(OUTPUT_SCHEMA),
    errorCodes: [...ERROR_CODES],
    sideEffects: 'none' as const,
  },
  'results.normalize.v2': {
    inputSchema: COMPACT_NORMALIZE_INPUT,
    outputSchema: structuredClone(OUTPUT_SCHEMA),
    errorCodes: [...ERROR_CODES],
    sideEffects: 'none' as const,
  },
};

function extractAllowedFields(parentSchema: unknown): string[] | undefined {
  if (!isRecord(parentSchema) || !isRecord(parentSchema.properties)) {
    return undefined;
  }
  return Object.keys(parentSchema.properties).sort();
}

function resolveInputHint(instancePath: string, missingProperty?: string): string | undefined {
  if (instancePath === '/spec' || instancePath.startsWith('/spec/') || missingProperty === 'spec') {
    return '请调用 content.read(topic="schemas", key="spec") 核对页面构建规格输入结构。';
  }
  if (
    instancePath === '/executions' ||
    instancePath.startsWith('/executions/') ||
    missingProperty === 'executions'
  ) {
    return '请调用 content.read(topic="schemas", key="executions") 核对执行结果载荷结构。';
  }
  return undefined;
}

function formatAdditionalPropertyDetail(error: ErrorObject): Record<string, unknown> {
  const params = error.params as { additionalProperty?: unknown };
  const extra = String(params.additionalProperty ?? '');
  const allowedFields = extractAllowedFields(error.parentSchema);
  if (allowedFields && allowedFields.length > 0) {
    return {
      message: `不允许的字段 "${extra}"；当前对象允许字段：${allowedFields.join(', ')}`,
      expected: `object with allowed fields (${allowedFields.join(', ')})`,
      allowedValues: allowedFields,
    };
  }
  return {
    message: `不允许的字段 "${extra}"`,
    expected: 'object without unknown properties',
  };
}

function formatEnumDetail(error: ErrorObject): Record<string, unknown> {
  const params = error.params as { allowedValues?: unknown };
  const allowedValues = Array.isArray(params.allowedValues) ? [...params.allowedValues] : [];
  if (allowedValues.length > 0) {
    const joined = allowedValues.map((item: unknown): string => String(item)).join(', ');
    return {
      message: `取值不在枚举范围内；允许值：${joined}`,
      expected: `one of [${joined}]`,
      allowedValues,
    };
  }
  return {
    message: error.message ?? '枚举值不合法',
    expected: 'enum value',
  };
}

function formatRequiredDetail(error: ErrorObject): {
  detail: Record<string, unknown>;
  missingProperty?: string;
} {
  const params = error.params as { missingProperty?: unknown };
  const missing = typeof params.missingProperty === 'string' ? params.missingProperty : '';
  return {
    missingProperty: missing || undefined,
    detail: {
      message: missing ? `缺少必填字段 "${missing}"` : (error.message ?? '缺少必填字段'),
      expected: missing ? `required property "${missing}"` : 'required property',
      ...(missing ? { missingProperty: missing } : {}),
    },
  };
}

function formatFallbackDetail(error: ErrorObject): Record<string, unknown> {
  const params = error.params as Record<string, unknown>;
  if (error.keyword === 'type') {
    const expected = Array.isArray(params.type)
      ? params.type.map(String).join(' | ')
      : String(params.type ?? 'valid type');
    return { message: `字段类型不匹配，期望 ${expected}`, expected };
  }
  if (error.keyword === 'const') {
    const allowed = params.allowedValue;
    return {
      message: `取值必须为 ${JSON.stringify(allowed)}`,
      expected: JSON.stringify(allowed),
      allowedValues: [allowed],
    };
  }
  if (error.keyword === 'oneOf' && error.instancePath.startsWith('/executions')) {
    return {
      message:
        '执行项必须严格匹配规范形态（rows/totalCount/capturedAt）或 DQE 原始形态（data/total_count/code/retDesc/dqe），且不得混用 rows/totalCount 与 data。',
      expected: 'canonical execution item OR raw DQE execution item',
    };
  }
  const limit = params.limit;
  return {
    message: error.message ?? `不满足 ${error.keyword} 约束`,
    expected: limit !== undefined ? `${error.keyword}: ${String(limit)}` : error.keyword,
  };
}

function formatAjvError(error: ErrorObject): Record<string, unknown> {
  let detail: Record<string, unknown>;
  let missingProperty: string | undefined;
  if (error.keyword === 'additionalProperties') {
    detail = formatAdditionalPropertyDetail(error);
  } else if (error.keyword === 'enum') {
    detail = formatEnumDetail(error);
  } else if (error.keyword === 'required') {
    const formatted = formatRequiredDetail(error);
    detail = formatted.detail;
    missingProperty = formatted.missingProperty;
  } else {
    detail = formatFallbackDetail(error);
  }
  const hint = resolveInputHint(error.instancePath, missingProperty);
  return {
    ...issueDetails('INPUT_INVALID', error.instancePath),
    ...detail,
    constraint: error.keyword,
    ...(hint ? { hint } : {}),
  };
}

function isNullableObjectOneOf(error: ErrorObject): boolean {
  if (error.keyword !== 'oneOf' || !isRecord(error.data) || !Array.isArray(error.schema)) {
    return false;
  }
  return error.schema.some((branch: unknown): boolean => isRecord(branch) && branch.type === 'null');
}

function unwrapNullableOneOf(error: ErrorObject, rawErrors: readonly ErrorObject[]): ErrorObject[] {
  const prefix = error.instancePath ? `${error.instancePath}/` : '/';
  const inner = rawErrors.filter((candidate): boolean => {
    if (candidate === error || candidate.keyword === 'if') {
      return false;
    }
    if (candidate.instancePath === error.instancePath) {
      const params = candidate.params as { type?: unknown };
      return (
        !(candidate.keyword === 'type' && params.type === 'null') && candidate.keyword !== 'oneOf'
      );
    }
    return candidate.instancePath.startsWith(prefix);
  });
  return inner.length > 0 ? inner : [error];
}

function inputIssues(validator: ValidateFunction, value: unknown): Array<Record<string, unknown>> {
  if (validator(value)) {
    return [];
  }
  const rawErrors = validator.errors ?? [];
  const expanded = topLevelErrors(rawErrors).flatMap((error): ErrorObject[] =>
    isNullableObjectOneOf(error) ? unwrapNullableOneOf(error, rawErrors) : [error],
  );
  return expanded.map(formatAjvError);
}

function prepareFromInput(value: Record<string, unknown>): QueryDataResult {
  const policy = createValidationPolicy(Boolean(value.strict));
  const queried = prepareQueryData(value.spec, value.dataContext, policy);
  const descriptions = Array.isArray(value.sourceDescriptions) ? value.sourceDescriptions : [];
  return mapQueryFields(queried, descriptions, {
    required: Boolean(value.requireSourceDescription),
    stableFieldIds: Boolean(value.stableFieldIds),
  });
}

function buildCoverage(execution: DqeExecutionResult): Record<string, unknown> {
  const returned = execution.rows.length;
  const total = execution.totalCount;
  return {
    returnedCount: returned,
    totalCount: total,
    complete: total !== null && returned === total,
    truncated: total !== null && returned < total,
  };
}

interface QueryUnitSummary {
  dataSourceId: string;
  query: ReturnType<typeof effectiveQuery>;
  fields: ExecutableUnit['fields'];
}

function formatQueryResult(queried: QueryDataResult, normalized: boolean): DataOperationReceipt {
  const diagnostics: Array<Record<string, unknown>> = [
    ...queried.issues.map((issue): Record<string, unknown> => ({ ...issue })),
    ...structuredClone(queried.warnings),
  ];
  if (!queried.ok) {
    return { status: 'error', data: { execution: 'not-run' }, diagnostics };
  }
  const data: Record<string, unknown> = {
    execution: 'not-run',
    dataContextVersion: queried.dataContextVersion,
    units: queried.units.map((unit): QueryUnitSummary => ({
      dataSourceId: unit.dataSourceId,
      query: effectiveQuery(unit),
      fields: structuredClone(unit.fields),
    })),
  };
  if (normalized) {
    const sources: Record<string, unknown> = {};
    for (let index = 0; index < queried.units.length; index++) {
      const unit = queried.units[index];
      sources[unit.dataSourceId] = buildQuerySource(unit, queried.executions[index]);
    }
    data.sources = sources;
    data.coverage = queried.executions.map(buildCoverage);
    data.evidence = 'supplied';
  }
  return { status: 'ok', data, diagnostics };
}

type ParsedExecutionsResult =
  | { ok: true; executions: DqeExecutionResult[] }
  | { ok: false; diagnostics: Array<Record<string, unknown>> };

function normalizeExecutionItem(
  item: Record<string, unknown>,
  index: number,
): { ok: true; value: DqeExecutionResult } | { ok: false; diagnostic: Record<string, unknown> } {
  if (Object.hasOwn(item, 'data')) {
    if (typeof item.code === 'string' && item.code !== 'SUCCESS') {
      const retDesc =
        typeof item.retDesc === 'string' && item.retDesc.trim().length > 0 ? item.retDesc : null;
      const message = retDesc
        ? `DQE 查询执行失败（code=${item.code}）：${retDesc}`
        : `DQE 查询执行失败（code=${item.code}）`;
      return {
        ok: false,
        diagnostic: {
          ...issueDetails('DQE_EXECUTION_FAILED', `/executions/${index}`, 'execution'),
          message,
          dqeCode: item.code,
          ...(retDesc !== null ? { retDesc } : {}),
        },
      };
    }
    return {
      ok: true,
      value: {
        rows: structuredClone(item.data) as Array<Record<string, unknown>>,
        totalCount: (item.total_count as number | null | undefined) ?? null,
        capturedAt: (item.capturedAt as string | null | undefined) ?? null,
      },
    };
  }
  return {
    ok: true,
    value: {
      rows: structuredClone(item.rows) as Array<Record<string, unknown>>,
      totalCount: (item.totalCount as number | null | undefined) ?? null,
      capturedAt: (item.capturedAt as string | null | undefined) ?? null,
    },
  };
}

function parseExecutions(rawExecutions: unknown): ParsedExecutionsResult {
  const items = rawExecutions as Array<Record<string, unknown>>;
  const executions: DqeExecutionResult[] = [];
  const diagnostics: Array<Record<string, unknown>> = [];
  for (let index = 0; index < items.length; index++) {
    const normalized = normalizeExecutionItem(items[index], index);
    if (normalized.ok) {
      executions.push(normalized.value);
    } else {
      diagnostics.push(normalized.diagnostic);
    }
  }
  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }
  return { ok: true, executions };
}

export function runDataOperation(operation: string, value: unknown): DataOperationReceipt {
  if (operation !== 'query.prepare' && operation !== 'results.normalize.v2') {
    return {
      status: 'error',
      data: {},
      diagnostics: [{ code: 'OPERATION_UNSUPPORTED', path: '' }],
    };
  }
  const validator = operation === 'query.prepare' ? queryInputValidator : normalizeInputValidator;
  const issues = inputIssues(validator, value);
  if (issues.length > 0) {
    return { status: 'error', data: {}, diagnostics: issues };
  }
  const input = value as Record<string, unknown>;
  if (operation === 'query.prepare') {
    return formatQueryResult(prepareFromInput(input), false);
  }
  const parsedExecutions = parseExecutions(input.executions);
  if (!parsedExecutions.ok) {
    return {
      status: 'error',
      data: { execution: 'not-run' },
      diagnostics: parsedExecutions.diagnostics,
    };
  }
  const queried = finalizeQueryData(prepareFromInput(input), parsedExecutions.executions, {
    validateRows: true,
    presentationProfile: 'authoring',
  });
  return formatQueryResult(queried, true);
}
