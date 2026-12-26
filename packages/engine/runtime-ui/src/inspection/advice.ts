import type { DataInspection, SourceInspection } from '../../../runtime/src';
import type { inspectionMessages } from '../../../runtime/src/internal';

type Ui = ReturnType<typeof inspectionMessages>;
type Fact = NonNullable<SourceInspection['fact']>;
type Execution = DataInspection['history'][number];
export type Tone = 'pass' | 'fail' | 'pendingCheck' | 'attention';
export interface Advice {
  shape?: Fact['shape'];
  columnNames: string[];
  tone: Tone;
  finding: string;
  action?: string;
  copyLabel: string;
  query: Array<[string, string]>;
  details: Array<[string, string]>;
}

interface Input {
  source?: SourceInspection;
  fact?: Fact;
  execution?: Execution;
  data: DataInspection;
  ui: Ui;
  editing: boolean;
}

function fieldName(input: Input, id: string): string {
  const labels = input.data.fieldLabels;
  const ids = input.fact?.sourceIds ?? [input.source?.id ?? ''];
  for (const key of ids) {
    const name = labels[key]?.[id];
    if (typeof name === 'string') {
      return name;
    }
  }
  return id;
}

function requestDetails(input: Input): Advice['details'] {
  const { ui, fact } = input;
  const request = fact?.request;
  const result: Advice['details'] = [];
  if (!request) {
    return result;
  }
  const fields = (ids: string[]): string =>
    ids.map((id): string => fieldName(input, id)).join(', ');
  if (request.metrics.length) {
    result.push([ui.metrics, fields(request.metrics)]);
  }
  if (request.dimensions.length) {
    result.push([ui.groups, fields(request.dimensions)]);
  }
  const filters = fields(request.filteredFields);
  if (filters || request.time) {
    result.push([ui.filters, [filters, request.time && ui.timeFilter].filter(Boolean).join(', ')]);
  }
  if (request.limit !== undefined) {
    result.push([ui.pageSize, String(request.limit)]);
  }
  if (request.omitted) {
    result.push([ui.omittedKeys, String(request.omitted)]);
  }
  if (fact.rowCount !== undefined && fact.upstreamCode === 'SUCCESS') {
    result.push([ui.readRows, `${fact.rowCount} ${ui.rows}`]);
  }
  if (fact.firstRowFields?.length) {
    result.push([ui.sample, fields(fact.firstRowFields)]);
  }
  return result;
}

function details(input: Input): Advice['details'] {
  const { source, fact, ui } = input;
  const result: Advice['details'] = [];
  const code = source?.error?.code ?? fact?.errorCode;
  if (fact?.fieldId) {
    result.push([ui.expected, `${fieldName(input, fact.fieldId)} (${fact.fieldId})`]);
  }
  if (fact?.path) {
    result.push([ui.fieldPath, fact.path]);
  }
  if (fact?.stage) {
    result.push([ui.stage, ui[fact.stage]]);
  }
  if (fact?.upstreamCode) {
    result.push([ui.code, fact.upstreamCode]);
  }
  if (code) {
    result.push([ui.errorCode, code]);
  }
  if (fact?.executionId) {
    result.push([ui.reference, [fact.executionId, fact.batchId].filter(Boolean).join(' · ')]);
  }
  if (fact?.startedAt) {
    result.push([ui.when, new Date(fact.startedAt).toLocaleString()]);
  }
  return result;
}

type Decision = [Tone, string, string?, string?];

function missingField(input: Input): Decision {
  const { fact, ui } = input;
  const finding = fact?.fieldId
    ? ui.missingField.replace('{field}', fieldName(input, fact.fieldId))
    : ui.DQE_FIELD_MAPPING_ERROR;
  return ['fail', finding, input.editing ? ui.review : ui.mappingIssue, ui.contact];
}

function errorDecision(input: Input, code: string): Decision {
  const { ui, fact, editing } = input;
  const check = editing ? ui.review : ui.askOwner;
  if (input.source?.blockedBy?.length) {
    return [
      'fail',
      `${ui.upstream} · ${input.source.blockedBy.join(', ')}`,
      ui.blocked,
      ui.contact,
    ];
  }
  if (fact?.dispatch === 'not_sent' || fact?.stage === 'encode') {
    return ['fail', ui.notLaunched, check, ui.contact];
  }
  if (fact?.upstreamCode === 'NO_PERMISSION' || code === 'DQE_FORBIDDEN') {
    return ['fail', ui.DQE_FORBIDDEN, ui.access, ui.sendAdmin];
  }
  switch (code) {
    case 'DQE_AUTH_REQUIRED':
      return ['fail', ui.DQE_AUTH_REQUIRED, ui.login, ui.sendAdmin];
    case 'DQE_TIMEOUT':
    case 'DQE_TRANSPORT_ERROR':
    case 'DQE_ITEM_ERROR':
    case 'DQE_ENVELOPE_ERROR':
      return ['fail', ui[code], ui.retry, ui.support];
    case 'DQE_QUERY_REJECTED':
      return ['fail', ui.refused, check, ui.contact];
    case 'DQE_FIELD_MAPPING_ERROR':
      return missingField(input);
    default:
      return ['fail', ui[code as keyof Ui] ?? ui.cannotTell, check, ui.contact];
  }
}

function fieldDecision(input: Input): Decision | undefined {
  const { ui, source, fact } = input;
  const fields = fact?.fields ?? source?.initialFields ?? [];
  const problem = fields.find((item): boolean => item.code !== 'NULL_VALUE') ?? fields[0];
  if (!problem) {
    return undefined;
  }
  const total = fact?.rowCount ?? source?.rows;
  const name = fieldName(input, problem.fieldId);
  const text = (template: string): string =>
    template
      .replace('{total}', String(total ?? problem.count))
      .replace('{count}', String(problem.count))
      .replace('{field}', name);
  if (problem.code === 'NULL_VALUE') {
    return ['pass', text(ui.blank), ui.nullOk];
  }
  const summary =
    problem.code === 'MISSING_NUMERIC_QUERY_FIELD'
      ? text(ui.missingNumber)
      : `${name} · ${ui[problem.code]} · ${problem.count} ${ui.rows}`;
  return ['fail', summary, input.editing ? ui.review : ui.mappingIssue, ui.contact];
}

function outcome(input: Input): Decision {
  const { ui, source, fact } = input;
  const origin = source?.origin ?? fact?.origin;
  const rows = source?.rows ?? fact?.rowCount;
  const field = fieldDecision(input);
  if (field) {
    return field;
  }
  if (origin === 'intersection') {
    return ['pendingCheck', ui.localEmpty, ui.adjust];
  }
  if (rows === 0 && source?.totalCount) {
    return ['pass', ui.thisPage, ui.checkPage];
  }
  if (rows === 0) {
    const empty = origin === 'gateway' ? ui.gatewayEmpty : ui.sourceEmpty;
    return ['pass', `${ui.noRows} · ${origin === 'dqe' ? ui.validEmpty : empty}`, ui.firstCheck];
  }
  if (rows === undefined) {
    return ['pendingCheck', ui.cannotTell];
  }
  return ['pass', `${ui.readCount} ${rows} ${ui.rows}`, ui.noChange];
}

function waiting(input: Input): Decision | undefined {
  const { ui, source, fact, execution } = input;
  const code = source?.error?.code ?? fact?.errorCode;
  if (execution?.disposition === 'expired' || execution?.disposition === 'pending') {
    return ['pendingCheck', ui[execution.disposition]];
  }
  if (code === 'DQE_CANCELLED' || source?.status === 'cancelled') {
    return ['pendingCheck', ui.cancelled];
  }
  if (source?.status === 'inactive' || source?.status === 'waiting') {
    return [
      'pendingCheck',
      ui[source.status],
      source.status === 'waiting' ? ui.waitFilter : ui.waitTab,
    ];
  }
  if (source?.status === 'loading' || fact?.unavailable) {
    return ['pendingCheck', fact?.unavailable ? ui.candidateMissing : ui.loading];
  }
  return undefined;
}

function decide(input: Input): Decision {
  const { ui, source, fact } = input;
  const pending = waiting(input);
  if (pending) {
    return pending;
  }
  const code = source ? source.error?.code : fact?.errorCode;
  if (code) {
    return errorDecision(input, code);
  }
  if (source?.recoveredFrom || source?.warnings.length) {
    return [
      'attention',
      source.warnings.includes('COMPUTE_MISSING_KEY_ROWS') ? ui.missingKeys : ui.recovered,
      ui.fixed,
      ui.contact,
    ];
  }
  if (fact?.upstreamCode && fact.upstreamCode !== 'SUCCESS') {
    return ['attention', ui.compatibility, ui.fixed, ui.contact];
  }
  return outcome(input);
}

export function advice(input: Input): Advice {
  const [tone, finding, action, copyLabel] = decide(input);
  const shape = input.fact?.shape ?? input.source?.snapshotShape;
  return {
    shape,
    columnNames: shape?.columns.map((column): string => fieldName(input, column.id)) ?? [],
    tone,
    finding,
    action,
    copyLabel: copyLabel ?? input.ui.copy,
    query: requestDetails(input),
    details: details(input),
  };
}
