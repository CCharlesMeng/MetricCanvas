import type { DataInspector, DataIssue, SourceInspection } from '@metriccanvas/engine';
import type { PlatformJsonValue, RepairEvidence, RepairIssue } from '../../integration/contract';

type Fact = NonNullable<SourceInspection['fact']>;
type Shape = NonNullable<Fact['shape']>;
export interface RepairTarget {
  token: object;
  issue: DataIssue;
  fact?: Fact;
  consumers: number;
}

const messages = {
  DQE_FIELD_MAPPING_ERROR: 'Missing mapped field',
  DQE_QUERY_REJECTED: 'Query rejected',
  DQE_CONFIG_ERROR: 'Invalid query configuration',
  DQE_FILTER_BINDING_ERROR: 'Invalid filter binding',
};

function eligible(issue: DataIssue, source: SourceInspection): boolean {
  const isCleanErrorSource =
    source.status === 'error' && !source.recoveredFrom && !source.blockedBy?.length;
  const matchesSupportedIssue =
    !source.failedMembers?.length &&
    source.error?.code === issue.code &&
    Object.hasOwn(messages, issue.code);
  if (!isCleanErrorSource || !matchesSupportedIssue) {
    return false;
  }
  const code = source.fact?.upstreamCode;
  if (issue.code === 'DQE_QUERY_REJECTED') {
    return code === 'NO_MATCH' || code === 'FILTER_NO_MATCH';
  }
  return !code || code === 'SUCCESS';
}

export function repairTargets(reader: DataInspector, pageId: string): Map<string, RepairTarget> {
  const inspection = reader.read();
  const targets = new Map<string, RepairTarget>();
  if (inspection?.pageId !== pageId) {
    return targets;
  }
  for (const issue of reader.currentIssues() ?? []) {
    const id = issue.dataSourceId;
    const token = reader.issueToken?.(id);
    const source = inspection.sources.find((item): boolean => item.id === id);
    if (token && source && eligible(issue, source)) {
      const fact = source.fact?.errorCode === issue.code ? source.fact : undefined;
      const consumers = inspection.components.filter(
        (item): boolean => Object.values(item.slots).includes(id) || item.upstream.includes(id),
      ).length;
      targets.set(id, { token, issue, fact, consumers });
    }
  }
  return targets;
}

function responseSummary(shape: Shape, fact: Fact, count: number): RepairEvidence['response'] {
  const missing = (sample: { types: object }): boolean =>
    !!fact.fieldId &&
    shape.columns.some((column): boolean => column.id === fact.fieldId) &&
    !Object.hasOwn(sample.types, fact.fieldId);
  const samples = [...(shape.samples ?? [])]
    .sort((a, b): number => Number(missing(b)) - Number(missing(a)))
    .slice(0, count);
  const failures = samples.filter(missing).length;
  const failureSelection = failures === samples.length ? 'failure' : 'failure_and_control';
  const selection = failures === 0 ? 'representative' : failureSelection;
  const item: Record<string, PlatformJsonValue> = {};
  if (fact.upstreamCode) {
    item.code = fact.upstreamCode;
  }
  if (shape.total !== undefined) {
    item.total_count = shape.total;
  }
  if (shape.rows !== undefined) {
    item.data = samples.map(({ types }) =>
      Object.fromEntries(Object.entries(types).map(([id, kind]) => [id, `<${kind}>`])),
    );
  }
  return {
    state: 'partial',
    reason: 'sampled_and_redacted_by_field_id',
    httpStatus: fact.httpStatus,
    sample: {
      returnedRows: shape.rows,
      checkedRows: shape.checked,
      selection,
      rowNumbers: samples.map(({ row }): number => row),
      omittedRows: shape.rows === undefined ? undefined : shape.rows - samples.length,
    },
    body: { retCode: 'CBC.0000', results: [item] },
  };
}

function failureOf(target: RepairTarget): RepairEvidence['failure'] {
  const fact = target.fact;
  const column = fact?.shape?.columns.find((item): boolean => item.id === fact.fieldId);
  if (target.issue.code === 'DQE_FIELD_MAPPING_ERROR') {
    const sample = fact?.shape?.samples?.[0];
    const missingRows = column?.missing ?? 0;
    return {
      rule: 'missing_field',
      fieldId: fact?.fieldId,
      expected: column?.expected,
      observed: sample ? Object.keys(sample.types) : fact?.firstRowFields,
      missingRows: missingRows !== 0 ? missingRows : undefined,
    };
  }
  return { rule: target.issue.code, binding: fact?.path };
}

function summary(target: RepairTarget, count: number): RepairEvidence {
  const fact = target.fact;
  const stage = fact?.stage ?? 'unknown';
  const dispatch = fact?.dispatch ?? 'unknown';
  const unavailable = { state: 'unavailable', reason: 'not_observed' } as const;
  const failure = failureOf(target);
  if (dispatch === 'not_sent') {
    return {
      stage,
      dispatch,
      failure,
      request: { state: 'not_built' },
      response: { state: 'not_received' },
    };
  }
  const req = fact?.request;
  const request: RepairEvidence['request'] = req
    ? {
        state: 'redacted',
        reason: 'declared_field_ids_only',
        body: {
          dsl_list: [
            {
              output_dims: req.dimensions,
              output_metrics: req.metrics,
              filteredFields: req.filteredFields,
              timeFilter: req.time,
              omitted: req.omitted,
              ...(req.limit === undefined ? {} : { limit: req.limit }),
            },
          ],
        },
      }
    : unavailable;
  const response =
    fact?.shape && dispatch === 'responded'
      ? responseSummary(fact.shape, fact, count)
      : unavailable;
  return { stage, dispatch, itemIndex: fact?.shape?.resultIndex, failure, request, response };
}

export function issueOf(target: RepairTarget, samples?: number): RepairIssue {
  const { dataSourceId, code } = target.issue;
  const message = messages[code as keyof typeof messages];
  const issue: RepairIssue = { dataSourceId, code, message, detail: target.issue.detail };
  return samples === undefined ? issue : { ...issue, evidence: summary(target, samples) };
}

export function bytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export function concise(targets: RepairTarget[], evidence: boolean): RepairIssue[] {
  for (const count of [5, 4, 3, 2, 1, 0]) {
    const issues = targets.map((target): RepairIssue =>
      issueOf(target, evidence ? count : undefined),
    );
    if (bytes(issues) <= 16384) {
      return issues;
    }
  }
  throw Error('精简信息超过 16 KiB，请减少所选数据源。');
}
