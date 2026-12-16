import type { TemporalEvaluation } from '../page/evaluation-context';
import { addQueryTablePagination } from './component-selection';
import { blockComponent, composeCandidate, incompleteInitial } from './compose';
import { EDIT_RESULT_SCHEMA, MULTISLOT_EDIT, SECTION_TYPES } from './contracts';
import { applyPageOperation } from './interaction-editing';
import { addMultislotTable, extendMultislotTable } from './multislot-table';
import { dataLocations, refreshScopeAnnotations, sourceContract } from './scope-annotations';
import {
  clone,
  deepEqual,
  isPlainObject,
  issueDetails,
  normalizePageDocument,
  publicIssue,
  schemaIssues,
  StructureError,
  validatePageDocument,
  walkAllPageComponents,
  type JsonRecord,
} from './shared';

export { composeCandidate };

function insertOrMoveSection(
  sections: JsonRecord[],
  target: JsonRecord,
  kind: string,
  before?: string,
): void {
  if (before === target.id) {
    return;
  }
  if (before !== undefined && !sections.some((sec): boolean => sec.id === before)) {
    throw new StructureError('SECTION_NOT_FOUND', '/beforeId');
  }
  if (kind === 'move_section') {
    const idx = sections.indexOf(target);
    if (idx >= 0) {
      sections.splice(idx, 1);
    }
  }
  const position =
    before === undefined
      ? sections.length
      : sections.findIndex((sec): boolean => sec.id === before);
  if (
    before !== undefined &&
    (sections[position].components as JsonRecord[]).some((c): boolean => c.type === 'reportHeader')
  ) {
    throw new StructureError('SECTION_HEADER_PROTECTED');
  }
  sections.splice(position, 0, target);
}

function buildAddedSection(candidate: JsonRecord, op: JsonRecord): JsonRecord {
  const sections: JsonRecord[] = candidate.sections;
  const target: JsonRecord = {
    id: op.sectionId,
    title: op.title,
    container: op.container ?? 'panel',
    components: [],
  };
  const occupied = new Set(
    sections.flatMap((sec): string[] =>
      (sec.components as JsonRecord[]).map((c): string => c.id as string),
    ),
  );
  for (const block of op.blocks as JsonRecord[]) {
    if (occupied.has(block.id)) {
      throw new StructureError('COMPONENT_ID_CONFLICT');
    }
    occupied.add(block.id);
    target.components.push(blockComponent(block, candidate.dataSources));
  }
  return target;
}

export function editSection(
  document: JsonRecord,
  op: JsonRecord,
  options: { relations?: readonly JsonRecord[]; evidence?: JsonRecord | null } = {},
): JsonRecord {
  const candidate = clone(document);
  const sections: JsonRecord[] = candidate.sections;
  let target = sections.find((sec): boolean => sec.id === op.sectionId);
  const kind: string = op.type;
  if (kind === 'add_section') {
    if (target) {
      throw new StructureError('SECTION_ID_CONFLICT');
    }
    target = buildAddedSection(candidate, op);
  } else if (!target) {
    throw new StructureError('SECTION_NOT_FOUND');
  }
  if (
    (kind === 'move_section' || kind === 'remove_section') &&
    (target.components as JsonRecord[]).some((c): boolean => c.type === 'reportHeader')
  ) {
    throw new StructureError('SECTION_HEADER_PROTECTED');
  }
  if (kind === 'add_section' || kind === 'move_section') {
    insertOrMoveSection(sections, target, kind, op.beforeId);
  } else if (kind === 'set_section') {
    Object.assign(target, clone(op.changes));
  } else if (kind === 'remove_section') {
    const requested = new Set<string>(op.componentIds);
    const actual = new Set<string>(
      (target.components as JsonRecord[]).map((c): string => c.id as string),
    );
    if (requested.size !== actual.size || [...requested].some((id): boolean => !actual.has(id))) {
      throw new StructureError('SECTION_COMPONENTS_CHANGED');
    }
    sections.splice(sections.indexOf(target), 1);
  } else {
    const block: JsonRecord = op.block;
    if (
      sections.some((sec): boolean =>
        (sec.components as JsonRecord[]).some((c): boolean => c.id === block.id),
      )
    ) {
      throw new StructureError('COMPONENT_ID_CONFLICT');
    }
    target.components.push(blockComponent(block, candidate.dataSources, 'custom', options));
  }
  return candidate;
}

function compatibleSource(
  document: JsonRecord,
  sourceId: string,
  source: JsonRecord,
  paginated: boolean,
): void {
  const existing = document.dataSources[sourceId];
  if (!existing) {
    return;
  }
  const existingContract = sourceContract(existing);
  const requestedContract = sourceContract(source);
  if (paginated && source.source.type === 'query') {
    const existingOrder = existingContract.source.query.body.dsl_list[0].order ?? {};
    const requestedOrder = requestedContract.source.query.body.dsl_list[0].order ?? {};
    for (const key of ['offset', 'limit'] as const) {
      if (!(key in requestedOrder)) {
        delete existingOrder[key];
      }
    }
  }
  if (!deepEqual(existingContract, requestedContract)) {
    throw new StructureError('DATA_SOURCE_CONFLICT');
  }
}

function applyResultOperation(
  document: JsonRecord,
  op: JsonRecord,
  record: JsonRecord | null | undefined,
): { candidate: JsonRecord; issues: JsonRecord[]; adjustments: unknown[] } {
  if (!record) {
    throw new StructureError('RESULT_EVIDENCE_MISSING', '/resultRef');
  }
  let sourceId: string = op.block.source;
  const source = clone(record.source);
  const paginated = walkAllPageComponents(document).some(
    (comp): boolean =>
      comp.type === 'table' &&
      comp.data?.main === sourceId &&
      comp.props?.pagination?.mode === 'query',
  );
  compatibleSource(document, sourceId, source, paginated);
  const { resultRef: _ignored, ...rest } = op;
  const operation = clone(rest);
  const adjustments: JsonRecord[] = [];
  if (paginated) {
    const base = `${sourceId.slice(0, 48)}-${String(op.block.id).slice(0, 48)}`;
    sourceId = base;
    let suffix = 1;
    while (sourceId in document.dataSources) {
      sourceId = `${base}-${suffix}`;
      suffix++;
    }
    operation.block.source = sourceId;
    adjustments.push({
      code: 'SOURCE_ISOLATED_FOR_QUERY_PAGINATION',
      path: `/dataSources/${sourceId}`,
    });
  }
  if (!(sourceId in document.dataSources)) {
    document.dataSources[sourceId] = source;
  }
  operation.type = 'add_source_component';
  const candidate = editSection(document, operation, {
    relations: record.relations ?? [],
    evidence: record,
  });
  if ((op.block.component === 'pieChart' || op.block.match) && incompleteInitial(source, record)) {
    delete candidate.dataSources[sourceId].source.initial;
  }
  return { candidate, issues: [], adjustments };
}

function dispatchEditOperation(
  document: JsonRecord,
  op: JsonRecord,
  records: Record<string, JsonRecord | null | undefined>,
  summaryEnabled: boolean,
): { candidate: JsonRecord | null; issues: JsonRecord[]; adjustments: unknown[] } {
  if (op.type === 'extend_multislot_table') {
    return extendMultislotTable(document, op, records);
  }
  if (op.type === 'add_multislot_table') {
    return addMultislotTable(document, op, records);
  }
  if (op.type !== 'add_result_component' && !SECTION_TYPES.has(op.type)) {
    return applyPageOperation(document, op, summaryEnabled);
  }
  try {
    if (op.type === 'add_result_component') {
      return applyResultOperation(document, op, records[op.resultRef]);
    }
    return { candidate: editSection(document, op), issues: [], adjustments: [] };
  } catch (error) {
    if (error instanceof StructureError) {
      const issue = SECTION_TYPES.has(op.type) ? error.issue() : publicIssue(error);
      return { candidate: null, issues: [issue], adjustments: [] };
    }
    throw error;
  }
}

function batchRequestIssue(request: unknown): JsonRecord | null {
  if (
    !isPlainObject(request) ||
    Object.keys(request).length !== 1 ||
    !('operations' in request) ||
    !Array.isArray(request.operations) ||
    request.operations.length < 1 ||
    request.operations.length > 50
  ) {
    return {
      status: 'invalid_request',
      document: null,
      operations: [],
      issues: [{ code: 'EDIT_REQUEST_INVALID', path: '' }],
    };
  }
  const ids = request.operations.map((op): unknown => (isPlainObject(op) ? op.id : null));
  if (
    ids.some((id): boolean => typeof id !== 'string' || id.length === 0 || id.length > 128) ||
    new Set(ids).size !== ids.length
  ) {
    return {
      status: 'invalid_request',
      document: null,
      operations: [],
      issues: [{ code: 'OPERATION_IDS_INVALID', path: '/operations' }],
    };
  }
  return null;
}

function attachOperationIssueLocations(
  result: JsonRecord,
  operationId: string,
  index: number,
): void {
  for (const issue of result.issues as JsonRecord[]) {
    issue.operationId = operationId;
    if (issue.pathScope !== 'document') {
      issue.path = `/operations/${index}${issue.path ?? ''}`;
      issue.pathScope = 'input';
    }
  }
}

function attachComponentState(
  result: JsonRecord,
  document: JsonRecord,
  operation: JsonRecord,
): void {
  const target: string | undefined = operation.componentId ?? operation.block?.id;
  if (!target) {
    return;
  }
  const found = walkAllPageComponents(document).find((comp): boolean => comp.id === target);
  result.component = {
    id: target,
    exists: found !== undefined,
    type: found ? found.type : null,
  };
}

function executeSingleBatchOperation(
  original: JsonRecord,
  op: JsonRecord,
  {
    index,
    operationSchema,
    states,
    records,
    summaryEnabled,
    evaluation,
  }: {
    index: number;
    operationSchema: JsonRecord;
    states: ReadonlyMap<string, string>;
    records: Record<string, JsonRecord | null | undefined>;
    summaryEnabled: boolean;
    evaluation?: TemporalEvaluation;
  },
): { document: JsonRecord; result: JsonRecord } {
  let document = original;
  const result: JsonRecord = { id: op.id, status: 'failed', issues: [], adjustments: [] };
  const invalid = schemaIssues(operationSchema, op, 'OPERATION_INVALID');
  const deps = (op.dependsOn ?? []) as string[];
  if (invalid.length > 0) {
    result.issues = invalid;
  } else if (
    deps.some((dep): boolean => states.get(dep) !== 'applied' && states.get(dep) !== 'unchanged')
  ) {
    result.status = 'skipped';
    result.issues = [{ code: 'DEPENDENCY_NOT_SUCCEEDED', path: '/dependsOn' }];
  } else {
    const { candidate, issues, adjustments } = dispatchEditOperation(
      clone(document),
      clone(op),
      records,
      summaryEnabled,
    );
    result.issues = issues;
    if (candidate !== null && issues.length === 0) {
      const priorTypes = new Map(
        walkAllPageComponents(document).map((c): [string, string] => [
          c.id as string,
          c.type as string,
        ]),
      );
      const newTables = new Set(
        walkAllPageComponents(candidate)
          .filter((c): boolean => c.type === 'table' && priorTypes.get(c.id) !== 'table')
          .map((c): string => c.id as string),
      );
      addQueryTablePagination(candidate, newTables);
      const errors = validatePageDocument(candidate, evaluation);
      if (errors.length > 0) {
        result.issues = errors.map((e): { pathScope: string } => ({
          ...issueDetails(e.type, e.path),
          pathScope: 'document',
        }));
      } else {
        result.status = deepEqual(candidate, document) ? 'unchanged' : 'applied';
        result.adjustments = result.status === 'applied' ? adjustments : [];
        document = candidate;
      }
    }
  }
  attachOperationIssueLocations(result, op.id, index);
  attachComponentState(result, document, op);
  return { document, result };
}

function untrackedScopeChanged(
  baseline: JsonRecord,
  document: JsonRecord,
  scopeAnnotations?: Record<string, JsonRecord>,
): boolean {
  const changed =
    !deepEqual(dataLocations(baseline), dataLocations(document)) ||
    !deepEqual(baseline.dataSources, document.dataSources);
  if (!changed) {
    return false;
  }
  const tracked = scopeAnnotations ?? {};
  return (baseline.sections as JsonRecord[]).some((section): boolean =>
    (section.components as JsonRecord[]).some((comp): boolean => {
      const id = String(comp.id);
      return (
        (id.startsWith('structure-scope-') ||
          id.startsWith('result-scope-') ||
          id.startsWith('scope-')) &&
        !(id in tracked)
      );
    }),
  );
}

function finishEdit(
  value: JsonRecord,
  baseline: JsonRecord,
  scopeAnnotations: Record<string, JsonRecord> | undefined,
  evaluation?: TemporalEvaluation,
): JsonRecord {
  if (value.document === null) {
    return value;
  }
  const { retained: notes, adjustments } = refreshScopeAnnotations(
    value.document,
    clone(scopeAnnotations ?? {}),
  );
  if (untrackedScopeChanged(baseline, value.document, scopeAnnotations)) {
    adjustments.push({ code: 'SCOPE_NOTE_REVIEW_REQUIRED', path: '/sections' });
  }
  value.adjustments = adjustments;
  value.scopeAnnotations = notes;
  if (validatePageDocument(value.document, evaluation).length > 0) {
    return {
      status: 'failed',
      document: null,
      operations: value.operations,
      issues: [{ code: 'EDIT_RESULT_INVALID', path: '' }],
    };
  }
  return value;
}

export function editCandidate(
  baseline: unknown,
  request: unknown,
  records: Record<string, JsonRecord | null | undefined>,
  options: {
    summaryEnabled?: boolean;
    scopeAnnotations?: Record<string, JsonRecord>;
    evaluation?: TemporalEvaluation;
    multislot?: boolean;
  } = {},
): JsonRecord {
  const normalized = normalizePageDocument(baseline, options.evaluation);
  if (!normalized.ok) {
    return {
      status: 'invalid_baseline',
      document: null,
      operations: [],
      issues: normalized.errors.map((e): { code: string; path: string } => ({
        code: 'BASELINE_INVALID',
        path: e.path,
      })),
    };
  }
  const invalid = batchRequestIssue(request);
  if (invalid) {
    return invalid;
  }
  const operationSchema = options.multislot
    ? MULTISLOT_EDIT.properties.operations.items
    : EDIT_RESULT_SCHEMA.properties.operations.items;
  const original = normalized.document;
  let document = clone(original);
  const results: JsonRecord[] = [];
  const states = new Map<string, string>();
  const operations = (request as JsonRecord).operations as JsonRecord[];
  for (let index = 0; index < operations.length; index++) {
    const step = executeSingleBatchOperation(document, operations[index], {
      index,
      operationSchema,
      states,
      records,
      summaryEnabled: options.summaryEnabled ?? false,
      evaluation: options.evaluation,
    });
    document = step.document;
    results.push(step.result);
    states.set(operations[index].id, step.result.status);
  }
  const changed = !deepEqual(document, original);
  const anyFailed = results.some((r): boolean => r.status === 'failed' || r.status === 'skipped');
  const allFailed = results.every((r): boolean => r.status === 'failed' || r.status === 'skipped');
  let status;
  if (changed) {
    if (anyFailed) {
      status = 'partial';
    } else {
      status = 'changed';
    }
  } else if (allFailed) {
    status = 'failed';
  } else {
    status = 'unchanged';
  }
  if (validatePageDocument(document, options.evaluation).length > 0) {
    return {
      status: 'failed',
      document: null,
      operations: [],
      issues: [{ code: 'EDIT_RESULT_INVALID', path: '' }],
    };
  }
  const batchValue: JsonRecord = {
    status,
    document: changed ? document : null,
    operations: results,
    issues: [],
  };
  return finishEdit(
    batchValue,
    baseline as JsonRecord,
    options.scopeAnnotations,
    options.evaluation,
  );
}
