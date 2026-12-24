import type { CandidateResult, Records } from './model';
import { versionPolicy } from '../../../packages/page/src/version';
import { checkTemporalEvaluation } from '../page/evaluation-context';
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
  validateInput,
  isList,
  isPlainObject,
  type JsonRecord,
  type MultislotOperationResult,
} from './shared';
import { MULTISLOT_SELF_TESTS, POSTPROCESS_SELF_TESTS } from './vectors';

export { MULTISLOT_SELF_TESTS, POSTPROCESS_SELF_TESTS };
export type { MultislotOperationResult } from './shared';
export type { MultislotSelfTest, PostprocessSelfTest } from './vectors';

function descriptor(inputSchema: JsonRecord): {
  inputSchema: JsonRecord;
  outputSchema: JsonRecord;
  errorCodes: string[];
  sideEffects: 'none';
} {
  return {
    inputSchema: clone(inputSchema),
    outputSchema: clone(OUTPUT_SCHEMA),
    errorCodes: [...MULTISLOT_ERROR_CODES],
    sideEffects: 'none' as const,
  };
}

export const MULTISLOT_OPERATIONS = {
  'page.compose.v2': /* @__PURE__ */ descriptor(COMPOSE_V2_INPUT_SCHEMA),
  'page.edit.v2': /* @__PURE__ */ descriptor(EDIT_V2_INPUT_SCHEMA),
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

function collectDiagnostics(result: CandidateResult): Array<Record<string, unknown>> {
  const issues: Array<Record<string, unknown>> = clone(result.issues ?? []);
  for (const operation of result.operations) {
    issues.push(...clone(operation.issues ?? []));
  }
  return issues;
}

interface CommonInput {
  request: JsonRecord;
  resultRecords: Records;
  evaluation?: unknown;
}
interface ComposeInput extends CommonInput {
  pageId: string;
  schemaVersion?: string;
}
interface EditInput extends CommonInput {
  baseline: JsonRecord;
  summaryEnabled?: boolean;
  scopeAnnotations?: JsonRecord;
}

function isComposeInput(value: unknown, issues: JsonRecord[]): value is ComposeInput {
  return validateInput(COMPOSE_ENVELOPE_SCHEMA, value, issues);
}

function isEditInput(value: unknown, issues: JsonRecord[]): value is EditInput {
  return validateInput(EDIT_ENVELOPE_SCHEMA, value, issues);
}

function isOperation(operation: string): operation is MultislotOperationName {
  return operation === 'page.compose.v2' || operation === 'page.edit.v2';
}

export function invokeMultislotOperation(
  operation: string,
  value: unknown,
): MultislotOperationResult {
  if (!isOperation(operation)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [{ code: 'OPERATION_UNSUPPORTED', path: '' }],
    };
  }
  const diagnostics: JsonRecord[] = [];
  let candidateResult: CandidateResult;
  if (operation === 'page.compose.v2') {
    if (!isComposeInput(value, diagnostics)) {
      return {
        status: 'error',
        data: {},
        diagnostics,
      };
    }
    candidateResult = composeCandidate(
      value.pageId,
      value.schemaVersion ?? versionPolicy.current,
      value.request,
      value.resultRecords,
      { evaluation: clone(value.evaluation), composeSchema: MULTISLOT_COMPOSE },
    );
  } else {
    if (!isEditInput(value, diagnostics)) {
      return { status: 'error', data: {}, diagnostics };
    }
    candidateResult = editCandidate(value.baseline, value.request, value.resultRecords, {
      summaryEnabled: value.summaryEnabled ?? false,
      scopeAnnotations: value.scopeAnnotations,
      evaluation: clone(value.evaluation),
      multislot: true,
    });
  }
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
  if (!Object.hasOwn(POSTPROCESS, operation) || merged.data.document == null) {
    return merged;
  }
  merged.data.presentation = clone(auditResult.data);
  merged.diagnostics.push(...clone(auditResult.diagnostics));
  if (auditResult.status === 'error') {
    merged.status = 'error';
    merged.data.status = 'failed';
    merged.data.document = null;
    if ('documentChanged' in merged.data) {
      merged.data.documentChanged = false;
    }
    if (isList(merged.data.issues)) {
      merged.data.issues.push(...clone(auditResult.diagnostics));
    }
    return merged;
  }
  if (auditResult.status === 'partial') {
    merged.status = 'partial';
  }
  return merged;
}

export function runMultislotOperation(operation: string, value: unknown): MultislotOperationResult {
  if (!isOperation(operation)) {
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
        diagnostics: evalResult.diagnostics,
      };
    }
  }
  const result = invokeMultislotOperation(operation, value);
  const plan = POSTPROCESS[operation];
  const document = result.data.document;
  if ((result.status !== 'ok' && result.status !== 'partial') || !isPlainObject(document)) {
    return result;
  }
  if (!isPlainObject(value)) {
    return result;
  }
  const input = value;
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
    data: { ...audit.data },
    diagnostics: audit.diagnostics.map((diagnostic): JsonRecord => ({ ...diagnostic })),
  });
}
