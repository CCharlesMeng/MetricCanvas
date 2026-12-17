import { parseDataContext } from './data-context';
import { deriveExecutableUnits } from './executable-units';
import { applyFieldPresentation, type PresentationProfile } from './field-presentation';
import { validatePageBuildSpec } from './page-build-spec';
import { deriveSourceFields, mapSourceDescription, validateMappedRows } from './source-mapping';
import {
  DataContextError,
  type DqeExecutionResult,
  type ExecutableUnit,
  type FailureStage,
  isRecord,
  PageBuildingIssue,
  pythonReprString,
  type QueryDataIssue,
  type QueryDataResult,
  SourceMappingError,
} from './types';
import {
  createValidationPolicy,
  governanceWarnings,
  normalizeRequest,
  type QueryValidationPolicy,
} from './validation-policy';

function makeIssue(
  code: string,
  path: string,
  message: string,
  {
    stage = 'generation',
    candidates = [],
    retrySafe = false,
  }: { stage?: FailureStage; candidates?: readonly string[]; retrySafe?: boolean } = {},
): QueryDataIssue {
  return {
    code,
    path,
    message,
    stage,
    candidates: [...candidates],
    retry_safe: retrySafe,
  };
}

function errorResult(
  issues: QueryDataIssue[],
  completedStages: FailureStage[] = [],
): QueryDataResult {
  return {
    ok: false,
    units: [],
    executions: [],
    dataContextVersion: null,
    sourceDescriptions: [],
    issues,
    completedStages: [...completedStages],
    warnings: [],
  };
}

export function validateQuerySpec<T>(spec: T): {
  normalized: T;
  invalid: QueryDataResult | null;
} {
  const { value: normalized } = normalizeRequest(spec);
  const issues = validatePageBuildSpec(normalized);
  if (issues.length === 0) {
    return { normalized, invalid: null };
  }
  return {
    normalized,
    invalid: errorResult(
      issues.map(
        (item): QueryDataIssue =>
          makeIssue(item.code, item.path, item.message, {
            stage: 'generation',
            candidates: item.candidates,
          }),
      ),
    ),
  };
}

function parseSnapshotContext(
  snapshot: unknown,
  policy: QueryValidationPolicy,
): { context: ReturnType<typeof parseDataContext>['context']; error: QueryDataResult | null } {
  try {
    const { context, issues } = parseDataContext(snapshot, policy);
    if (issues.length > 0) {
      return {
        context: null,
        error: errorResult(
          issues.map(
            (item): QueryDataIssue =>
              makeIssue(item.code, item.path, item.message, { stage: 'discovery' }),
          ),
        ),
      };
    }
    return { context, error: null };
  } catch (cause) {
    if (cause instanceof DataContextError) {
      return {
        context: null,
        error: errorResult([makeIssue(cause.code, '', cause.message, { stage: 'discovery' })]),
      };
    }
    throw cause;
  }
}

export function prepareQueryData(
  spec: unknown,
  snapshot: unknown,
  policy: QueryValidationPolicy = createValidationPolicy(false),
): QueryDataResult {
  const { normalized, invalid } = validateQuerySpec(spec);
  if (invalid !== null) {
    return invalid;
  }

  const { context, error } = parseSnapshotContext(snapshot, policy);
  if (error !== null) {
    return error;
  }
  if (!context || !isRecord(normalized) || !isRecord(snapshot)) {
    return errorResult([
      makeIssue('DATA_CONTEXT_UNPARSEABLE', '', 'parsed data context is empty', {
        stage: 'discovery',
      }),
    ]);
  }

  const expected = normalized.dataContextVersion;
  if (typeof expected === 'string' && expected !== context.version) {
    return errorResult([
      makeIssue(
        'DATA_CONTEXT_VERSION_CHANGED',
        '/dataContextVersion',
        `discovery data context version ${pythonReprString(expected)} does not match current version ${pythonReprString(context.version)}`,
        { stage: 'discovery' },
      ),
    ]);
  }

  const warnings = governanceWarnings(snapshot);
  let units: ExecutableUnit[];
  try {
    units = deriveExecutableUnits(normalized, context, policy, warnings);
  } catch (cause) {
    if (cause instanceof PageBuildingIssue) {
      return errorResult(
        [
          makeIssue(cause.code, cause.path, cause.message, {
            stage: 'generation',
            candidates: cause.candidates,
          }),
        ],
        ['discovery'],
      );
    }
    throw cause;
  }

  return {
    ok: true,
    units,
    executions: [],
    dataContextVersion: context.version,
    sourceDescriptions: [],
    issues: [],
    completedStages: ['discovery', 'generation'],
    warnings,
  };
}

function hasInvalidDescriptionCount(
  unitCount: number,
  descriptionCount: number,
  required?: boolean,
): boolean {
  const hasDescriptions = descriptionCount > 0;
  if (required && !hasDescriptions) {
    return true;
  }
  return hasDescriptions && descriptionCount !== unitCount;
}

function resolveQueryUnit(
  unit: ExecutableUnit,
  description: unknown,
  dataContextVersion: string | null,
  hasDescriptions: boolean,
  stableFieldIds?: boolean,
): ExecutableUnit {
  if (hasDescriptions) {
    return mapSourceDescription(unit, description, dataContextVersion);
  }
  if (stableFieldIds) {
    return deriveSourceFields(unit);
  }
  return unit;
}

export function mapQueryFields(
  queried: QueryDataResult,
  descriptions: readonly unknown[] = [],
  options: { required?: boolean; stableFieldIds?: boolean } = {},
): QueryDataResult {
  if (!queried.ok) {
    return queried;
  }
  const hasDescriptions = descriptions.length > 0;
  if (hasInvalidDescriptionCount(queried.units.length, descriptions.length, options.required)) {
    return errorResult(
      [makeIssue('SOURCE_DESCRIPTION_UNAVAILABLE', '', 'SOURCE_DESCRIPTION_UNAVAILABLE')],
      ['discovery', 'generation'],
    );
  }

  const units: ExecutableUnit[] = [];
  for (let index = 0; index < queried.units.length; index++) {
    try {
      units.push(
        resolveQueryUnit(
          queried.units[index],
          descriptions[index],
          queried.dataContextVersion,
          hasDescriptions,
          options.stableFieldIds,
        ),
      );
    } catch (cause) {
      if (cause instanceof SourceMappingError) {
        const path = hasDescriptions ? `/units/${index}` : '';
        return errorResult([makeIssue(cause.code, path, cause.code)], ['discovery', 'generation']);
      }
      throw cause;
    }
  }

  return {
    ...queried,
    units,
    sourceDescriptions: structuredClone(descriptions) as Array<Record<string, unknown>>,
  };
}

export function finalizeQueryData(
  queried: QueryDataResult,
  executions: readonly DqeExecutionResult[],
  options: { validateRows?: boolean; presentationProfile?: PresentationProfile } = {},
): QueryDataResult {
  if (!queried.ok) {
    return queried;
  }
  if (executions.length !== queried.units.length) {
    return errorResult(
      [
        makeIssue(
          'RESULT_EVIDENCE_MISSING',
          '/executions',
          'one execution is required for each unit',
          { stage: 'presentation' },
        ),
      ],
      queried.completedStages,
    );
  }

  const warnings = structuredClone(queried.warnings);
  const units: ExecutableUnit[] = [];
  const profile = options.presentationProfile ?? 'legacy';

  for (let index = 0; index < queried.units.length; index++) {
    const unit = queried.units[index];
    const execution = executions[index];
    if (options.validateRows) {
      try {
        validateMappedRows(unit.fields, execution.rows);
      } catch (cause) {
        if (cause instanceof SourceMappingError) {
          return errorResult(
            [makeIssue(cause.code, `/units/${index}`, cause.code, { stage: 'presentation' })],
            ['discovery', 'generation', 'execution'],
          );
        }
        throw cause;
      }
    }
    const description =
      queried.sourceDescriptions.length > 0 ? queried.sourceDescriptions[index] : null;
    units.push(applyFieldPresentation(unit, execution, description, { warnings, profile }));
  }

  return {
    ...queried,
    units,
    executions: structuredClone(executions) as DqeExecutionResult[],
    warnings,
    completedStages: ['discovery', 'generation', 'execution'],
  };
}
