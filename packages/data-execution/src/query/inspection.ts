import type { DataSnapshot, QueryError, QueryRowNormalizationWarning } from '@metriccanvas/page/internal';
import type { QueryDiagnosticContext } from '../ports';
import type { QueryRunner } from '../query-runner';

export interface QueryObservation {
  sourceIds: readonly string[];
  origin: 'gateway' | 'local' | 'dqe' | 'intersection' | 'cache' | 'workbench';
  stage?: 'encode' | 'transport' | 'response' | 'mapping';
  startedAt: number;
  elapsedMs?: number;
  executionId?: string;
  batchId?: string;
  offset?: number;
  omittedFields?: number;
  recovery?: boolean;
  unavailable?: boolean;
  upstreamCode?: string;
  path?: string;
  fieldId?: string;
  rowCount?: number;
  errorCode?: QueryError['code'];
  fields?: Array<{
    code: QueryRowNormalizationWarning['code'] | 'NULL_VALUE';
    fieldId: string;
    count: number;
  }>;
  shared?: boolean;
}

// Transport metadata follows the existing context through spread copies. It never
// enters a query, wire body, snapshot, cache identity or serializable log field.
const inspection = Symbol('inspection');
const observations = new WeakMap<object, QueryObservation>();
type Carrier = QueryDiagnosticContext & { [inspection]?: object };

export function observationOf(context?: QueryDiagnosticContext): QueryObservation | undefined {
  const token = (context as Carrier | undefined)?.[inspection];
  return token && observations.get(token);
}

export function markWorkbenchCacheHit(context?: QueryDiagnosticContext): void {
  const observation = observationOf(context);
  if (observation) {
    observation.origin = 'workbench';
  }
}

export function markIntersection(context?: QueryDiagnosticContext): void {
  const observation = observationOf(context);
  if (observation) {
    observation.origin = 'intersection';
  }
}

export function recordResponse(context: QueryDiagnosticContext | undefined, item: unknown): void {
  const observation = observationOf(context);
  if (!observation || !item || typeof item !== 'object') {
    return;
  }
  const { code, data } = item as { code?: unknown; data?: unknown };
  if (typeof code === 'string' && ['NO_MATCH', 'FILTER_NO_MATCH', 'NO_PERMISSION', 'ERROR', 'SUCCESS'].includes(code)) {
    observation.upstreamCode = code;
  }
  if (Array.isArray(data)) {
    observation.rowCount = data.length;
  }
}

export function observeLocalIntersection(observe: (fact: QueryObservation) => void, id: string): void {
  deliver(observe, { sourceIds: [id], origin: 'intersection', startedAt: Date.now() });
}

function deliver(observe: (fact: QueryObservation) => void, fact: QueryObservation): void {
  try {
    void Promise.resolve(observe(fact)).catch(() => undefined);
  } catch {
    // An observer has no control over the result of a read.
  }
}

export function observedRunner(runner: QueryRunner, observe?: (fact: QueryObservation) => void): QueryRunner {
  if (!observe) {
    return runner;
  }
  return {
    ...runner,
    async run(query, context, scope, signal, background): Promise<DataSnapshot> {
      const fact: QueryObservation = {
        sourceIds: context.dataSourceIds ?? [],
        startedAt: Date.now(),
        offset: query.pagination?.offset,
        recovery: query.resultPolicy === 'display',
        origin: query.matchNone ? 'intersection' : 'gateway',
      };
      const token = {};
      observations.set(token, fact);
      const carrier: Carrier = { ...context, [inspection]: token };
      const snapshot = await runner.run(query, carrier, scope, signal, background);
      if (snapshot.status === 'error') {
        fact.errorCode = snapshot.error.code;
      } else if (snapshot.status !== 'loading') {
        fact.rowCount ??= snapshot.status === 'ready' ? snapshot.rows.length : 0;
      }
      fact.elapsedMs = Date.now() - fact.startedAt;
      deliver(observe, fact);
      return snapshot;
    },
  };
}

export function recordFieldWarnings(
  context: QueryDiagnosticContext | undefined,
  warnings: readonly QueryRowNormalizationWarning[] | undefined,
  mappings: object,
): void {
  const observation = observationOf(context);
  if (!observation || !Array.isArray(warnings) || !warnings.length) {
    return;
  }
  const allowed = new Set(['MISSING_NUMERIC_QUERY_FIELD', 'INVALID_NUMERIC_VALUE',
    'NUMERIC_NULL_NOT_ALLOWED', 'SCALAR_TYPE_MISMATCH', 'SCALAR_NULL_NOT_ALLOWED']);
  const fields = warnings.slice(0, 32).filter(Boolean)
    .filter(({ fieldId, code, count }): boolean =>
      Object.hasOwn(mappings, fieldId) && allowed.has(code) && Number.isSafeInteger(count) && count > 0)
    .map(({ fieldId, count, code }) => ({ fieldId, count, code }));
  const combined = [...fields, ...(observation.fields ?? [])];
  observation.omittedFields = (observation.omittedFields ?? 0) + Math.max(0, combined.length - 32)
    + Math.max(0, warnings.length - 32);
  observation.fields = combined.slice(0, 32);
}

export function shareObservation(
  context: QueryDiagnosticContext,
  active: QueryDiagnosticContext | undefined,
  cached: boolean,
): void {
  const target = observationOf(context);
  if (!target) {
    return;
  }
  if (cached) {
    target.origin = 'cache';
  } else if (active) {
    const original = observationOf(active);
    Object.assign(target, original, { sourceIds: target.sourceIds, shared: true });
  }
}
