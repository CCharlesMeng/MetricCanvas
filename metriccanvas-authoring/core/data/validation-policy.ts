import { normalizeTime, TimeRangeError } from './time-range';
import { isRecord } from './types';

export const POLICY_VERSION = 'query-validation/2';
export const OPTIONAL_GOVERNANCE = ['additivity', 'isRatio', 'timeAggregation'] as const;
export const SUPPORTED_PERIODS = ['year', 'month', 'day'] as const;

const OPTIONAL_GOVERNANCE_SET = new Set<string>(OPTIONAL_GOVERNANCE);
const TIME_KEYS = ['granularity', 'start', 'end'] as const;

export interface QueryValidationPolicy {
  readonly strict: boolean;
  readonly mode: 'strict' | 'relaxed';
  readonly identity: { version: string; strict: boolean };
}

export function createValidationPolicy(strict = false): QueryValidationPolicy {
  return {
    strict,
    mode: strict ? 'strict' : 'relaxed',
    identity: { version: POLICY_VERSION, strict },
  };
}

export interface RequestNormalizationChange {
  path: string;
  from: unknown;
  to: unknown;
}

function hasRequiredTimeKeys(time: Record<string, unknown>): boolean {
  return 'granularity' in time && 'start' in time && 'end' in time;
}

function normalizeUnitTime(
  item: Record<string, unknown>,
  listKey: string,
  index: number,
  changes: RequestNormalizationChange[],
): void {
  const time = item.time;
  if (!isRecord(time) || !hasRequiredTimeKeys(time)) {
    return;
  }
  let normalized: Record<string, unknown>;
  try {
    normalized = normalizeTime(time);
  } catch (error) {
    if (error instanceof TimeRangeError) {
      return;
    }
    throw error;
  }
  for (const key of TIME_KEYS) {
    if (time[key] !== normalized[key]) {
      changes.push({
        path: `/${listKey}/${index}/time/${key}`,
        from: time[key],
        to: normalized[key],
      });
    }
  }
  item.time = normalized;
}

export function normalizeRequest<T>(request: T): {
  value: T;
  changes: RequestNormalizationChange[];
} {
  const value = structuredClone(request);
  const changes: RequestNormalizationChange[] = [];
  if (!isRecord(value)) {
    return { value, changes };
  }
  const listKey = 'requests' in value ? 'requests' : 'units';
  const items = value[listKey];
  if (!Array.isArray(items)) {
    return { value, changes };
  }
  for (let index = 0; index < items.length; index++) {
    const item: unknown = items[index];
    if (isRecord(item)) {
      normalizeUnitTime(item, listKey, index, changes);
    }
  }
  return { value, changes };
}

function isDimensionTimeEnum(value: unknown): boolean {
  return (
    Array.isArray(value) && value.length === 2 && value[0] === 'dimension' && value[1] === 'time'
  );
}

function widenRoleHints(props: Record<string, unknown>): void {
  const roleHints = props.roleHints;
  if (!isRecord(roleHints)) {
    return;
  }
  const items = roleHints.items;
  if (!isRecord(items)) {
    return;
  }
  if (isDimensionTimeEnum(items.enum)) {
    items.enum = ['dimension', 'time', 'measure'];
  }
}

function relaxOptionalGovernance(
  node: Record<string, unknown>,
  props: Record<string, unknown>,
  strict: boolean,
): void {
  if (strict) {
    return;
  }
  const hasAll = OPTIONAL_GOVERNANCE.every((key): boolean => key in props);
  if (!hasAll || !Array.isArray(node.required)) {
    return;
  }
  node.required = (node.required as unknown[]).filter(
    (key): boolean => typeof key !== 'string' || !OPTIONAL_GOVERNANCE_SET.has(key),
  );
}

function visitSchemaNode(node: unknown, strict: boolean): void {
  if (Array.isArray(node)) {
    const children: unknown[] = node;
    for (const child of children) {
      visitSchemaNode(child, strict);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }
  if (isRecord(node.properties)) {
    widenRoleHints(node.properties);
    relaxOptionalGovernance(node, node.properties, strict);
  }
  for (const child of Object.values(node)) {
    visitSchemaNode(child, strict);
  }
}

export function querySnapshotSchema(
  schema: Record<string, unknown>,
  policy: QueryValidationPolicy,
): Record<string, unknown> {
  const result = structuredClone(schema);
  const props = (result.properties ?? {}) as Record<string, unknown>;
  result.properties = props;
  props.queryValidationView = { const: '1' };
  props.metadataCoverage = {
    type: 'object',
    additionalProperties: false,
    required: ['complete', 'failedDatasets'],
    properties: {
      complete: { const: false },
      failedDatasets: { type: 'integer', minimum: 1 },
    },
  };
  visitSchemaNode(result, policy.strict);
  return result;
}

function collectMetricGovernanceWarnings(
  schemaName: string,
  metric: Record<string, unknown>,
  warnings: Array<Record<string, unknown>>,
): void {
  for (const key of OPTIONAL_GOVERNANCE) {
    if (!(key in metric) && warnings.length < 50) {
      warnings.push({
        code: 'DATA_CONTEXT_GOVERNANCE_UNKNOWN',
        businessDomain: schemaName,
        name: metric.name,
        property: key,
      });
    }
  }
}

export function governanceWarnings(
  snapshot: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const warnings: Array<Record<string, unknown>> = [];
  if (isRecord(snapshot.metadataCoverage)) {
    warnings.push({ code: 'DATA_CONTEXT_PARTIAL', ...structuredClone(snapshot.metadataCoverage) });
  }
  const environments: unknown[] = Array.isArray(snapshot.executionEnvironments)
    ? snapshot.executionEnvironments
    : [];
  for (const env of environments) {
    const schemas: unknown[] = isRecord(env) && Array.isArray(env.schemas) ? env.schemas : [];
    for (const schema of schemas) {
      if (!isRecord(schema) || !Array.isArray(schema.metrics)) {
        continue;
      }
      const metrics: unknown[] = schema.metrics;
      for (const metric of metrics) {
        if (isRecord(metric)) {
          collectMetricGovernanceWarnings(String(schema.name), metric, warnings);
        }
      }
    }
  }
  return warnings;
}
