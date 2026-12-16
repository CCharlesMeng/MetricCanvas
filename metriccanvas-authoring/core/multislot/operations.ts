import { versionPolicy } from '../../../packages/page/src/version';
import { checkTemporalEvaluation, type TemporalEvaluation } from '../page/evaluation-context';
import { runPresentationOperation } from '../presentation/operation';
import { composeCandidate, editCandidate } from './composition-and-editing';
import {
  COMPOSE_ENVELOPE_SCHEMA,
  COMPOSE_V2_INPUT_SCHEMA,
  EDIT_ENVELOPE_SCHEMA,
  EDIT_V2_INPUT_SCHEMA,
  MULTISLOT_COMPOSE,
  MULTISLOT_ERROR_CODES,
  OUTPUT_SCHEMA,
} from './contracts';
import {
  clone,
  inputIssues,
  isPlainObject,
  type JsonRecord,
  type MultislotOperationResult,
} from './shared';
import { MULTISLOT_SELF_TESTS, POSTPROCESS_SELF_TESTS } from './vectors';

export { MULTISLOT_SELF_TESTS, POSTPROCESS_SELF_TESTS };
export type { MultislotOperationResult } from './shared';
export type { MultislotSelfTest, PostprocessSelfTest } from './vectors';

function descriptor(inputSchema: JsonRecord): { inputSchema: JsonRecord; outputSchema: JsonRecord; errorCodes: string[]; sideEffects: 'none' } {
  return {
    inputSchema: clone(inputSchema),
    outputSchema: clone(OUTPUT_SCHEMA),
    errorCodes: [...MULTISLOT_ERROR_CODES],
    sideEffects: 'none' as const,
  };
}

export const MULTISLOT_OPERATIONS = {
  'page.compose.v2': descriptor(COMPOSE_V2_INPUT_SCHEMA),
  'page.edit.v2': descriptor(EDIT_V2_INPUT_SCHEMA),
};

export type MultislotOperationName = keyof typeof MULTISLOT_OPERATIONS;

export const POSTPROCESS: Readonly<
  Record<
    MultislotOperationName,
    { readonly operation: 'page.presentation'; readonly baseline: boolean }
  >
> = {
  'page.compose.v2': { operation: 'page.presentation', baseline: false },
  'page.edit.v2': { operation: 'page.presentation', baseline: true },
};

function collectDiagnostics(result: JsonRecord): Array<Record<string, unknown>> {
  const issues: Array<Record<string, unknown>> = clone(result.issues ?? []);
  for (const operation of (result.operations ?? []) as JsonRecord[]) {
    issues.push(...clone(operation.issues ?? []));
  }
  return issues;
}

export function invokeMultislotOperation(
  operation: string,
  value: unknown,
): MultislotOperationResult {
  if (!(operation in MULTISLOT_OPERATIONS)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [{ code: 'OPERATION_UNSUPPORTED', path: '' }],
    };
  }
  const envelopeSchema =
    operation === 'page.compose.v2' ? COMPOSE_ENVELOPE_SCHEMA : EDIT_ENVELOPE_SCHEMA;
  const issues = inputIssues(envelopeSchema, value);
  if (issues.length > 0) {
    return { status: 'error', data: {}, diagnostics: issues };
  }
  const input = value as JsonRecord;
  const evaluation =
    'evaluation' in input ? (clone(input.evaluation) as TemporalEvaluation) : undefined;
  const candidateResult =
    operation === 'page.compose.v2'
      ? composeCandidate(
          input.pageId,
          input.schemaVersion ?? versionPolicy.current,
          input.request,
          input.resultRecords,
          { evaluation, composeSchema: MULTISLOT_COMPOSE },
        )
      : editCandidate(input.baseline, input.request, input.resultRecords, {
          summaryEnabled: input.summaryEnabled ?? false,
          scopeAnnotations: input.scopeAnnotations,
          evaluation,
          multislot: true,
        });
  let status: MultislotOperationResult['status'];
  if (candidateResult.status === 'partial') {
    status = 'partial';
  } else if (candidateResult.status === 'changed' || candidateResult.status === 'unchanged') {
    status = 'ok';
  } else {
    status = 'error';
  }
  return {
    status,
    data: { ...candidateResult, execution: 'not-run', saveStatus: 'not_requested' },
    diagnostics: collectDiagnostics(candidateResult),
  };
}

export function applyPostprocess(
  operation: string,
  _value: unknown,
  result: MultislotOperationResult,
  auditResult: {
    status: 'ok' | 'partial' | 'error';
    data: Record<string, unknown>;
    diagnostics: Array<Record<string, unknown>>;
  },
): MultislotOperationResult {
  const merged = clone(result);
  if (!(operation in POSTPROCESS) || merged.data.document == null) {
    return merged;
  }
  merged.data.presentation = clone(auditResult.data);
  merged.diagnostics.push(...clone(auditResult.diagnostics));
  if (auditResult.status === 'error') {
    merged.status = 'error';
    merged.data.status = 'failed';
    merged.data.document = null;
    (merged.data.issues as Array<Record<string, unknown>>).push(...clone(auditResult.diagnostics));
  } else if (auditResult.status === 'partial') {
    merged.status = 'partial';
  }
  return merged;
}

export function runMultislotOperation(operation: string, value: unknown): MultislotOperationResult {
  if (!(operation in MULTISLOT_OPERATIONS)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [{ code: 'OPERATION_UNSUPPORTED', path: '' }],
    };
  }
  if (isPlainObject(value) && 'evaluation' in value) {
    const evalResult = checkTemporalEvaluation(value.evaluation);
    if (evalResult.status === 'error') {
      return {
        status: 'error',
        data: evalResult.data,
        diagnostics: evalResult.diagnostics as Array<Record<string, unknown>>,
      };
    }
  }
  const result = invokeMultislotOperation(operation, value);
  const plan = POSTPROCESS[operation as MultislotOperationName];
  const document = result.data.document;
  if ((result.status !== 'ok' && result.status !== 'partial') || !isPlainObject(document)) {
    return result;
  }
  const input = value as JsonRecord;
  const payload: Record<string, unknown> = { document };
  if ('evaluation' in input) {
    payload.evaluation = input.evaluation;
  }
  if ('presentationIntent' in input) {
    payload.presentationIntent = input.presentationIntent;
  }
  if (plan.baseline) {
    payload.baseline = input.baseline;
  }
  const audit = runPresentationOperation(payload);
  return applyPostprocess(operation, value, result, {
    status: audit.status,
    data: audit.data as Record<string, unknown>,
    diagnostics: audit.diagnostics as Array<Record<string, unknown>>,
  });
}
