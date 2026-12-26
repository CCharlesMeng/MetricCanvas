import type {
  DataSnapshot,
  EffectiveQuery,
  JsonObject,
  QueryError,
  QueryRowNormalizationWarning,
} from '@metriccanvas/page/internal';
import type { QueryDiagnosticContext } from '../ports';
import { inspectShape, type ResponseShape } from './response-shape';
import type { QueryRunner } from '../query-runner';

export interface QueryObservation {
  sourceIds: readonly string[];
  origin: 'gateway' | 'local' | 'dqe' | 'intersection' | 'cache' | 'workbench';
  stage?: 'config' | 'binding' | 'encode' | 'transport' | 'response' | 'mapping';
  startedAt: number;
  elapsedMs?: number;
  dispatch?: 'not_sent' | 'attempted' | 'responded';
  httpStatus?: number;
  executionId?: string;
  batchId?: string;
  request?: {
    metrics: string[];
    dimensions: string[];
    filteredFields: string[];
    time: boolean;
    limit?: number;
    omitted: number;
  };
  firstRowFields?: string[];
  shape?: ResponseShape;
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

function declaredOutput(query: EffectiveQuery, names: unknown): string[] {
  if (!Array.isArray(names)) {
    return [];
  }
  const requested = new Set(names);
  return Object.entries(query.fieldMappings)
    .filter(([, mapping]): boolean => 'queryField' in mapping && requested.has(mapping.queryField))
    .map(([id]): string => id);
}

/** Compare encoded output names to the declared contract. Retain identifiers only. */
export function recordRequest(
  observation: QueryObservation,
  query: EffectiveQuery,
  item: JsonObject,
): void {
  try {
    collectRequest(observation, query, item);
  } catch {
    // An optional encoder may return an unfamiliar structure. Never interrupt execution.
  }
}

function collectRequest(
  observation: QueryObservation,
  query: EffectiveQuery,
  item: JsonObject,
): void {
  const metrics = declaredOutput(query, item.output_metrics);
  const dimensions = declaredOutput(query, item.output_dims);
  const filter = item.filter as JsonObject | undefined;
  const clauses = [filter?.dims, filter?.metrics].flatMap((group): JsonObject[] =>
    Array.isArray(group) ? (group as JsonObject[]) : [],
  );
  const filteredFields = declaredOutput(
    query,
    clauses.map((clause) => clause?.dim_name ?? clause?.metric_name),
  );
  const ids = [...metrics, ...dimensions, ...filteredFields];
  observation.request = {
    metrics: metrics.slice(0, 32),
    dimensions: dimensions.slice(0, Math.max(0, 32 - metrics.length)),
    filteredFields: filteredFields.slice(0, Math.max(0, 32 - metrics.length - dimensions.length)),
    time: Boolean(filter?.time),
    limit: query.pagination?.limit,
    omitted: Math.max(0, ids.length - 32),
  };
}

export function recordResponse(
  item: unknown,
  query: EffectiveQuery,
  index: number,
  context?: QueryDiagnosticContext,
): void {
  const observation = observationOf(context);
  if (!observation || !item || typeof item !== 'object') {
    return;
  }
  const { code, data, total_count: total } = item as Record<string, unknown>;
  if (
    typeof code === 'string' &&
    ['NO_MATCH', 'FILTER_NO_MATCH', 'NO_PERMISSION', 'ERROR', 'SUCCESS'].includes(code)
  ) {
    observation.upstreamCode = code;
  }
  const shape = inspectShape(data, query.fieldMappings, index);
  observation.shape = shape;
  const hasValidTotal = typeof total === 'number' && Number.isSafeInteger(total) && total >= 0;
  if (shape && hasValidTotal) {
    shape.total = total;
  }
  if (Array.isArray(data)) {
    observation.rowCount = data.length;
    if (shape?.firstRowKind === 'object') {
      observation.firstRowFields = shape.columns
        .filter((column): boolean => Boolean(column.first))
        .map((column): string => column.id);
    }
  }
}

export function observePreflightFailure(
  observe: (fact: QueryObservation) => void,
  id: string,
  code: QueryError['code'],
): void {
  deliver(observe, {
    sourceIds: [id],
    origin: 'local',
    startedAt: Date.now(),
    dispatch: 'not_sent',
    stage: code === 'DQE_FILTER_BINDING_ERROR' ? 'binding' : 'config',
    errorCode: code,
  });
}

export function observeLocalIntersection(
  observe: (fact: QueryObservation) => void,
  id: string,
): void {
  deliver(observe, { sourceIds: [id], origin: 'intersection', startedAt: Date.now() });
}

function deliver(observe: (fact: QueryObservation) => void, fact: QueryObservation): void {
  try {
    void Promise.resolve(observe(fact)).catch(() => undefined);
  } catch {
    // An observer has no control over the result of a read.
  }
}

type Observer = ((fact: QueryObservation) => void) & {
  captureFailure?: (fact: QueryObservation, request: string, response: unknown) => void;
};
const captures = new WeakMap<QueryObservation, NonNullable<Observer['captureFailure']>>();

export function captureFailure(fact: QueryObservation, request: string, response: unknown): void {
  if (request) {
    try {
      captures.get(fact)?.(fact, request, response);
    } catch {
      // A private observer cannot change the original failure.
    }
  }
}

function applySnapshotFact(fact: QueryObservation, snapshot: DataSnapshot): void {
  if (snapshot.status === 'error') {
    fact.errorCode = snapshot.error.code;
    return;
  }
  if (snapshot.status !== 'loading') {
    fact.rowCount ??= snapshot.status === 'ready' ? snapshot.rows.length : 0;
  }
}

export function observedRunner(runner: QueryRunner, observe?: Observer): QueryRunner {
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
      if (observe.captureFailure) {
        captures.set(fact, observe.captureFailure);
      }
      const carrier: Carrier = { ...context, [inspection]: token };
      const snapshot = await runner.run(query, carrier, scope, signal, background);
      captures.delete(fact);
      applySnapshotFact(fact, snapshot);
      fact.elapsedMs = Date.now() - fact.startedAt;
      deliver(observe, fact);
      return snapshot;
    },
  };
}

export function recordFieldWarnings(
  mappings: object,
  context?: QueryDiagnosticContext,
  warnings?: readonly QueryRowNormalizationWarning[],
): void {
  const observation = observationOf(context);
  if (!observation || !Array.isArray(warnings) || !warnings.length) {
    return;
  }
  const allowed = new Set([
    'MISSING_NUMERIC_QUERY_FIELD',
    'INVALID_NUMERIC_VALUE',
    'NUMERIC_NULL_NOT_ALLOWED',
    'SCALAR_TYPE_MISMATCH',
    'SCALAR_NULL_NOT_ALLOWED',
  ]);
  const fields = warnings
    .slice(0, 32)
    .filter(Boolean)
    .filter(
      ({ fieldId, code, count }): boolean =>
        Object.hasOwn(mappings, fieldId) &&
        allowed.has(code) &&
        Number.isSafeInteger(count) &&
        count > 0,
    )
    .map(({ fieldId, count, code }) => ({ fieldId, count, code }));
  const combined = [...fields, ...(observation.fields ?? [])];
  observation.omittedFields =
    (observation.omittedFields ?? 0) +
    Math.max(0, combined.length - 32) +
    Math.max(0, warnings.length - 32);
  observation.fields = combined.slice(0, 32);
}

export function shareObservation(
  context: QueryDiagnosticContext,
  cached: boolean,
  active?: QueryDiagnosticContext,
): void {
  const target = observationOf(context);
  if (!target) {
    return;
  }
  if (cached) {
    target.origin = 'cache';
    return;
  }
  if (active) {
    const original = observationOf(active);
    Object.assign(target, original, { sourceIds: target.sourceIds, shared: true });
  }
}
