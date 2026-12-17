import { canonicalizeJson } from '../../../packages/page/src/canonical-json';
import {
  issue,
  recordOf,
  isList,
  isRecord,
  type SourceDeclaration,
  type BoundRecord,
  type AttributedScope,
  type Json,
  type AnalysisIssue,
} from './analysis-types';

interface DeclaredScope {
  groupBy: string[];
  time: Json | null;
}

interface QueryScope extends DeclaredScope {
  aggregate: unknown;
  fixedFilters: unknown;
  fixedMetrics: unknown;
}

function mappedDimensions(dimensions: unknown, fields: Record<string, Json>): string[] | undefined {
  if (!isList(dimensions)) {
    return undefined;
  }
  const result: string[] = [];
  for (const name of dimensions) {
    const matches = Object.entries(fields).filter(
      ([id, field]): boolean => (field.queryField ?? id) === name && field.role === 'dimension',
    );
    if (matches.length !== 1) {
      return undefined;
    }
    result.push(matches[0][0]);
  }
  return result.sort();
}

function normalizedTime(time?: Json | null): Json | null {
  if (!time) {
    return null;
  }
  return {
    granularity: time.granularity === 'M' ? 'month' : time.granularity,
    start: time.start,
    end: time.end,
  };
}

function isValidTimeFilter(time: unknown): time is Json {
  return isRecord(time) && typeof time.start === 'string' && typeof time.end === 'string';
}

function queryScope(source: SourceDeclaration): QueryScope | undefined {
  const query = recordOf(source.source.query);
  const leaves = recordOf(query.body).dsl_list;
  if (query?.language !== 'dqe' || !isList(leaves) || leaves.length !== 1) {
    return undefined;
  }
  const leaf = recordOf(leaves[0]);
  const groupBy = mappedDimensions(leaf.output_dims, source.fields);
  if (!groupBy) {
    return undefined;
  }
  const filter = recordOf(leaf.filter);
  const time = filter.time;
  if (time != null && !isValidTimeFilter(time)) {
    return undefined;
  }
  return {
    groupBy,
    time: time ? normalizedTime({ ...time, granularity: time.period }) : null,
    aggregate: time?.is_aggregate ?? null,
    fixedFilters: filter.dims ?? [],
    fixedMetrics: filter.metrics ?? [],
  };
}

function declaredScope(record: BoundRecord, fieldMap: Record<string, string>): DeclaredScope | undefined {
  const scope = record.request;
  if (!scope || !Array.isArray(scope.groupBy)) {
    return undefined;
  }
  if (!Array.isArray(scope.filters) || !Object.hasOwn(scope, 'time')) {
    return undefined;
  }
  const output = mappedDimensions(scope.groupBy, record.source.fields);
  if (!output) {
    return undefined;
  }
  const inverse = new Map(
    Object.entries(fieldMap).map(([before, after]): [string, string] => [after, before]),
  );
  const groupBy = output.flatMap((id): string[] => {
    const original = inverse.get(id);
    return original === undefined ? [] : [original];
  });
  if (groupBy.length !== output.length) {
    return undefined;
  }
  return { groupBy: groupBy.sort(), time: normalizedTime(scope.time) };
}

function resolveAttributedBaselineScope(
  baselineScope: AttributedScope | null,
  documentSha256: string,
  sourceId: string,
): { groupBy: string[]; time: ReturnType<typeof normalizedTime> } | undefined {
  if (!baselineScope) {
    return undefined;
  }
  const origin = baselineScope.provenance;
  if (origin?.documentSha256 !== documentSha256 || origin?.sourceId !== sourceId) {
    return undefined;
  }
  if (typeof origin.reference !== 'string' || !origin.reference.trim()) {
    return undefined;
  }
  return { groupBy: [...baselineScope.groupBy].sort(), time: normalizedTime(baselineScope.time) };
}

/** Inline scope must be an attributed fact; observable query scope can never be overridden. */
export function rebindScopeIssues(
  before: SourceDeclaration,
  record: BoundRecord,
  {
    fieldMap,
    baselineScope,
    documentSha256,
    sourceId,
  }: {
    fieldMap: Record<string, string>;
    baselineScope?: AttributedScope;
    documentSha256: string;
    sourceId: string;
  },
): AnalysisIssue[] {
  const observed = queryScope(before);
  const after = declaredScope(record, fieldMap);
  const supplied = resolveAttributedBaselineScope(baselineScope ?? null, documentSha256, sourceId);
  if (!after || (!observed && !supplied)) {
    return [
      issue(
        'REBIND_SCOPE_UNPROVEN',
        '/baselineScope',
        'Grain and period require observable query scope or an explicit attributed baseline fact',
      ),
    ];
  }
  const expected = observed ? { groupBy: observed.groupBy, time: observed.time } : supplied;
  const issues: AnalysisIssue[] = [];
  if (observed && supplied && canonicalizeJson(expected) !== canonicalizeJson(supplied)) {
    issues.push(
      issue(
        'REBIND_SCOPE_MISMATCH',
        '/baselineScope',
        'An attributed fact cannot override the existing observable scope',
      ),
    );
  }
  if (canonicalizeJson(expected) !== canonicalizeJson(after)) {
    issues.push(
      issue(
        'REBIND_SCOPE_MISMATCH',
        '/resultRef',
        'Replacement grain or time window differs from the preserved source scope',
      ),
    );
  }
  const newQuery = queryScope(record.source);
  if (!newQuery) {
    issues.push(
      issue(
        'REBIND_SCOPE_UNPROVEN',
        '/resultRef',
        'The replacement query scope is unsupported or not fully observable',
      ),
    );
  } else {
    issues.push(...replacementScopeIssues(newQuery, after, record, fieldMap, observed));
  }
  return issues;
}

function replacementScopeIssues(
  query: QueryScope,
  declared: DeclaredScope,
  record: BoundRecord,
  fieldMap: Record<string, string>,
  before?: QueryScope,
): AnalysisIssue[] {
  const inverse = new Map(
    Object.entries(fieldMap).map(([oldId, newId]): [string, string] => [newId, oldId]),
  );
  const actual = {
    groupBy: query.groupBy.map((id: string): string | undefined => inverse.get(id)).sort(),
    time: query.time,
  };
  const issues = fixedFilterIssues(query, before);
  if (canonicalizeJson(actual) !== canonicalizeJson(declared)) {
    issues.push(
      issue(
        'REBIND_SCOPE_MISMATCH',
        '/resultRef',
        'The supplied record request and its actual query do not describe the same grain or period',
      ),
    );
  }
  if (before && before.aggregate !== query.aggregate) {
    issues.push(
      issue(
        'REBIND_SCOPE_MISMATCH',
        '/resultRef',
        'Replacement changes the original time aggregation',
      ),
    );
  }
  const filters = record.request.filters.map(
    (filter: Json): { dim_name: unknown; dim_value_list: unknown } => ({
      dim_name: filter.dimension,
      dim_value_list: filter.values,
    }),
  );
  if (canonicalizeJson(filters) !== canonicalizeJson(query.fixedFilters)) {
    issues.push(
      issue(
        'REBIND_SCOPE_MISMATCH',
        '/resultRef',
        'The replacement query filters do not match its explicit request evidence',
      ),
    );
  }
  return issues;
}

function fixedFilterIssues(after: QueryScope, before?: QueryScope): AnalysisIssue[] {
  if (!before) {
    return [];
  }
  return (['fixedFilters', 'fixedMetrics'] as const)
    .filter((key): boolean => canonicalizeJson(before[key]) !== canonicalizeJson(after[key]))
    .map(
      (key): AnalysisIssue =>
        issue('REBIND_SCOPE_MISMATCH', '/resultRef', `Replacement changes preserved ${key}`),
    );
}
