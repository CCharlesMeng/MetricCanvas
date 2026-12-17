import type { AnalysisIssue } from './analysis-types';
import {
  temporalEvaluationIssue,
  type TemporalEvaluation,
} from '../../../packages/page/src/period/temporal-evaluation';

function isDisabledFutureTimePoint(filter: object & { type: unknown }): boolean {
  if (filter.type !== 'timePoint' || !('default' in filter) || filter.default === undefined) {
    return false;
  }
  return 'disableFuture' in filter && filter.disableFuture === true;
}

/** Only operations reaching date-sensitive product rules require a business clock. */
function requiresEvaluation(operation: string, input: Record<string, unknown>): boolean {
  if (operation === 'page.scan') {
    return false;
  }
  const document = input.document;
  if (!document || typeof document !== 'object' || !('filters' in document)) {
    return false;
  }
  const filters = document.filters;
  if (!Array.isArray(filters)) {
    return false;
  }
  return filters.some((filter: unknown): boolean => {
    if (!filter || typeof filter !== 'object' || !('type' in filter)) {
      return false;
    }
    if (isDisabledFutureTimePoint(filter)) {
      return true;
    }
    const resolving = operation === 'page.parameters' && input.action !== 'extract';
    return (
      resolving &&
      (filter.type === 'timePoint' || filter.type === 'timeRange') &&
      (!('disableFuture' in filter) || filter.disableFuture !== false)
    );
  });
}

export function evaluationContextIssue(
  operation: string,
  input: Record<string, unknown>,
): { code: string; path: string; message: string } | undefined {
  if (input.evaluation !== undefined) {
    const message = temporalEvaluationIssue(input.evaluation);
    return message
      ? { code: 'INVALID_EVALUATION_CONTEXT', path: '/evaluation', message }
      : undefined;
  }
  return requiresEvaluation(operation, input)
    ? {
        code: 'EVALUATION_CONTEXT_REQUIRED',
        path: '/evaluation',
        message:
          'This time-sensitive calculation requires an explicit instant and IANA business timeZone',
      }
    : undefined;
}

interface TemporalEvaluationResult {
  status: 'error' | 'ok';
  data: { ok: boolean };
  diagnostics: AnalysisIssue[];
}

/** Program-only check for non-page operations; not registered as a public operation. */
export function checkTemporalEvaluation(evaluation: unknown): TemporalEvaluationResult {
  const missing = evaluation === undefined;
  const message = missing
    ? 'An explicit instant and IANA business timeZone are required'
    : temporalEvaluationIssue(evaluation);
  const code = missing ? 'EVALUATION_CONTEXT_REQUIRED' : 'INVALID_EVALUATION_CONTEXT';
  const diagnostics = message ? [{ code, path: '/evaluation', message }] : [];
  return {
    status: message ? ('error' as const) : ('ok' as const),
    data: { ok: !message },
    diagnostics,
  };
}

export type { TemporalEvaluation };
