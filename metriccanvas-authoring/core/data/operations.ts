import type { ValidateFunction } from 'ajv';
import pageBuildSpecSchema from '../../contracts/authored/page-build-spec.schema.json';
import { compileSchema, stripSchemaMeta, topLevelErrors } from './ajv-helpers';
import { buildQuerySource, effectiveQuery } from './executable-units';
import { finalizeQueryData, mapQueryFields, prepareQueryData } from './query';
import {
  type DataOperationReceipt,
  type DqeExecutionResult,
  ERROR_CODES,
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

const EXECUTION_ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['rows'],
  properties: {
    rows: { type: 'array', items: { type: 'object' } },
    totalCount: { type: ['integer', 'null'], minimum: 0 },
    capturedAt: { type: ['string', 'null'] },
  },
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

const queryInputValidator = compileSchema({
  type: 'object',
  additionalProperties: false,
  required: ['spec', 'dataContext'],
  properties: {
    spec: structuredClone(inlinedSpecSchema),
    ...SHARED_INPUT_PROPERTIES,
  },
});

const normalizeInputValidator = compileSchema({
  type: 'object',
  additionalProperties: false,
  required: ['spec', 'dataContext', 'executions'],
  properties: {
    spec: structuredClone(inlinedSpecSchema),
    ...SHARED_INPUT_PROPERTIES,
    executions: { type: 'array', items: EXECUTION_ITEM_SCHEMA },
  },
});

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

function inputIssues(
  validator: ValidateFunction,
  value: unknown,
): Array<Record<string, unknown>> {
  if (validator(value)) return [];
  return topLevelErrors(validator.errors).map((error) => ({
    ...issueDetails('INPUT_INVALID', error.instancePath),
    constraint: error.keyword,
  }));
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

function formatQueryResult(queried: QueryDataResult, normalized: boolean): DataOperationReceipt {
  const diagnostics: Array<Record<string, unknown>> = [
    ...queried.issues.map((issue) => ({ ...issue })),
    ...structuredClone(queried.warnings),
  ];
  if (!queried.ok) {
    return { status: 'error', data: { execution: 'not-run' }, diagnostics };
  }
  const data: Record<string, unknown> = {
    execution: 'not-run',
    dataContextVersion: queried.dataContextVersion,
    units: queried.units.map((unit) => ({
      dataSourceId: unit.dataSourceId,
      query: effectiveQuery(unit),
      fields: structuredClone(unit.fields),
    })),
  };
  if (normalized) {
    const sources: Record<string, unknown> = {};
    for (let index = 0; index < queried.units.length; index++) {
      const unit = queried.units[index]!;
      sources[unit.dataSourceId] = buildQuerySource(unit, queried.executions[index]!);
    }
    data.sources = sources;
    data.coverage = queried.executions.map(buildCoverage);
    data.evidence = 'supplied';
  }
  return { status: 'ok', data, diagnostics };
}

function parseExecutions(rawExecutions: unknown): DqeExecutionResult[] {
  const items = rawExecutions as Array<Record<string, unknown>>;
  return items.map((item) => ({
    rows: structuredClone(item.rows) as Array<Record<string, unknown>>,
    totalCount: (item.totalCount as number | null | undefined) ?? null,
    capturedAt: (item.capturedAt as string | null | undefined) ?? null,
  }));
}

export function runDataOperation(operation: string, value: unknown): DataOperationReceipt {
  if (operation !== 'query.prepare' && operation !== 'results.normalize.v2') {
    return {
      status: 'error',
      data: {},
      diagnostics: [{ code: 'OPERATION_UNSUPPORTED', path: '' }],
    };
  }
  const validator =
    operation === 'query.prepare' ? queryInputValidator : normalizeInputValidator;
  const issues = inputIssues(validator, value);
  if (issues.length > 0) {
    return { status: 'error', data: {}, diagnostics: issues };
  }
  const input = value as Record<string, unknown>;
  if (operation === 'query.prepare') {
    return formatQueryResult(prepareFromInput(input), false);
  }
  const executions = parseExecutions(input.executions);
  const queried = finalizeQueryData(prepareFromInput(input), executions, {
    validateRows: true,
    presentationProfile: 'authoring',
  });
  return formatQueryResult(queried, true);
}
