import type {
  CandidateResult,
  DataSource,
  DraftPage,
  OperationOutcome,
  Records,
  ResultRecord,
  Section,
} from './model';
import type { Operation, ResultEdit, SectionEdit } from './edit-types';
import { addQueryTablePagination } from './component-selection';
import { blockComponent, composeCandidate, incompleteInitial } from './compose';
import { EDIT_RESULT_SCHEMA, MULTISLOT_EDIT, SECTION_TYPES } from './contracts';
import { applyPageOperation } from './interaction-editing';
import { addMultislotTable, extendMultislotTable } from './multislot-table';
import { dataLocations, refreshScopeAnnotations, sourceContract } from './scope-annotations';
import {
  clone,
  deepEqual,
  isList,
  isPlainObject,
  ownValue,
  writeEntry,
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
  sections: Section[],
  target: Section,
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
    sections[position].components.some((c): boolean => c.type === 'reportHeader')
  ) {
    throw new StructureError('SECTION_HEADER_PROTECTED');
  }
  sections.splice(position, 0, target);
}

function buildAddedSection(
  candidate: DraftPage,
  op: Extract<SectionEdit, { type: 'add_section' }>,
): Section {
  const sections: Section[] = candidate.sections;
  const target: Section = {
    id: op.sectionId,
    title: op.title,
    container: op.container ?? 'panel',
    components: [],
  };
  const occupied = new Set(
    sections.flatMap((sec): string[] => sec.components.map((c): string => c.id)),
  );
  for (const block of op.blocks) {
    if (occupied.has(block.id)) {
      throw new StructureError('COMPONENT_ID_CONFLICT');
    }
    occupied.add(block.id);
    target.components.push(blockComponent(block, candidate.dataSources));
  }
  return target;
}

function resolveEditSectionTarget(
  candidate: DraftPage,
  existing: Section | null,
  op: SectionEdit,
): Section {
  if (op.type === 'add_section') {
    if (existing !== null) {
      throw new StructureError('SECTION_ID_CONFLICT');
    }
    return buildAddedSection(candidate, op);
  }
  if (!existing) {
    throw new StructureError('SECTION_NOT_FOUND');
  }
  return existing;
}

export function editSection(
  document: DraftPage,
  op: SectionEdit,
  options: { relations?: readonly JsonRecord[]; evidence?: ResultRecord | null } = {},
): DraftPage {
  const candidate = clone(document);
  const sections: Section[] = candidate.sections;
  const kind = op.type;
  const target = resolveEditSectionTarget(
    candidate,
    sections.find((sec): boolean => sec.id === op.sectionId) ?? null,
    op,
  );
  if (
    (kind === 'move_section' || kind === 'remove_section') &&
    target.components.some((c): boolean => c.type === 'reportHeader')
  ) {
    throw new StructureError('SECTION_HEADER_PROTECTED');
  }
  if (kind === 'add_section' || kind === 'move_section') {
    insertOrMoveSection(sections, target, kind, op.beforeId);
  } else if (kind === 'set_section') {
    Object.assign(target, clone(op.changes));
  } else if (kind === 'remove_section') {
    const requested = new Set<string>(op.componentIds);
    const actual = new Set<string>(target.components.map((c): string => c.id));
    if (requested.size !== actual.size || [...requested].some((id): boolean => !actual.has(id))) {
      throw new StructureError('SECTION_COMPONENTS_CHANGED');
    }
    sections.splice(sections.indexOf(target), 1);
  } else {
    const block = op.block;
    if (sections.some((sec): boolean => sec.components.some((c): boolean => c.id === block.id))) {
      throw new StructureError('COMPONENT_ID_CONFLICT');
    }
    target.components.push(blockComponent(block, candidate.dataSources, 'custom', options));
  }
  return candidate;
}

function compatibleSource(
  document: DraftPage,
  sourceId: string,
  source: DataSource,
  paginated: boolean,
): void {
  const existing = ownValue(document.dataSources, sourceId);
  if (!existing) {
    return;
  }
  const existingContract = sourceContract(existing);
  const requestedContract = sourceContract(source);
  if (
    paginated &&
    existingContract.source.type === 'query' &&
    requestedContract.source.type === 'query'
  ) {
    const existingOrder = existingContract.source.query.body?.dsl_list?.[0]?.order ?? {};
    const requestedOrder = requestedContract.source.query.body?.dsl_list?.[0]?.order ?? {};
    if (!isPlainObject(existingOrder) || !isPlainObject(requestedOrder)) {
      throw new StructureError('DATA_SOURCE_CONFLICT');
    }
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
  document: DraftPage,
  op: ResultEdit,
  record?: ResultRecord | null,
): { candidate: DraftPage; issues: JsonRecord[]; adjustments: unknown[] } {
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
  const operation: SectionEdit = {
    type: 'add_source_component',
    sectionId: op.sectionId,
    block: clone(op.block),
  };
  const adjustments: JsonRecord[] = [];
  if (paginated) {
    const base = `${sourceId.slice(0, 48)}-${String(op.block.id).slice(0, 48)}`;
    sourceId = base;
    let suffix = 1;
    while (Object.hasOwn(document.dataSources, sourceId)) {
      sourceId = `${base}-${suffix}`;
      suffix++;
    }
    operation.block.source = sourceId;
    adjustments.push({
      code: 'SOURCE_ISOLATED_FOR_QUERY_PAGINATION',
      path: `/dataSources/${sourceId}`,
    });
  }
  if (!Object.hasOwn(document.dataSources, sourceId)) {
    writeEntry<DataSource>(document.dataSources, sourceId, source);
  }
  const candidate = editSection(document, operation, {
    relations: record.relations ?? [],
    evidence: record,
  });
  if (
    (op.block.component === 'pieChart' || op.block.match !== undefined) &&
    incompleteInitial(source, record)
  ) {
    const raw = candidate.dataSources[sourceId].source;
    if (raw.type === 'query') {
      delete raw.initial;
    }
  }
  return { candidate, issues: [], adjustments };
}

function isSectionEdit(op: Operation): op is Operation & SectionEdit {
  return SECTION_TYPES.has(op.type);
}

function dispatchEditOperation(
  document: DraftPage,
  op: Operation,
  records: Records,
  summaryEnabled: boolean,
): { candidate: DraftPage | null; issues: JsonRecord[]; adjustments: unknown[] } {
  if (op.type === 'extend_multislot_table') {
    return extendMultislotTable(document, op, records);
  }
  if (op.type === 'add_multislot_table') {
    return addMultislotTable(document, op, records);
  }
  if (op.type !== 'add_result_component' && !isSectionEdit(op)) {
    return applyPageOperation(document, op, summaryEnabled);
  }
  try {
    if (op.type === 'add_result_component') {
      return applyResultOperation(document, op, ownValue(records, op.resultRef));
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

type PendingOperation = JsonRecord & { id: string };

function hasOperationId(op: unknown): op is PendingOperation {
  if (!isPlainObject(op) || typeof op.id !== 'string') {
    return false;
  }
  return op.id.length > 0 && op.id.length <= 128;
}

function invalidEditBatch(): { invalid: CandidateResult } {
  return {
    invalid: {
      status: 'invalid_request',
      document: null,
      documentChanged: false,
      operations: [],
      issues: [{ code: 'EDIT_REQUEST_INVALID', path: '' }],
    },
  };
}

function parseBatch(
  request: unknown,
): { operations: PendingOperation[] } | { invalid: CandidateResult } {
  if (!isPlainObject(request) || Object.keys(request).length !== 1 || !('operations' in request)) {
    return invalidEditBatch();
  }
  if (
    !isList(request.operations) ||
    request.operations.length < 1 ||
    request.operations.length > 50
  ) {
    return invalidEditBatch();
  }
  if (
    !request.operations.every(hasOperationId) ||
    new Set(request.operations.map((op): string => op.id)).size !== request.operations.length
  ) {
    return {
      invalid: {
        status: 'invalid_request',
        document: null,
        documentChanged: false,
        operations: [],
        issues: [{ code: 'OPERATION_IDS_INVALID', path: '/operations' }],
      },
    };
  }
  return { operations: request.operations };
}

function attachOperationIssueLocations(
  result: OperationOutcome,
  operationId: string,
  index: number,
): void {
  for (const issue of result.issues) {
    issue.operationId = operationId;
    if (issue.pathScope !== 'document') {
      issue.path = `/operations/${index}${issue.path ?? ''}`;
      issue.pathScope = 'input';
    }
  }
}

function attachComponentState(
  result: OperationOutcome,
  document: DraftPage,
  operation: JsonRecord,
): void {
  const target =
    operation.componentId ?? (isPlainObject(operation.block) ? operation.block.id : undefined);
  if (!target) {
    return;
  }
  const found = walkAllPageComponents(document).find((comp): boolean => comp.id === target);
  result.component = {
    id: target,
    exists: found !== undefined,
    type: found?.type ?? null,
  };
}

function validOperation(
  schema: JsonRecord,
  value: unknown,
  issues: JsonRecord[],
): value is Operation {
  issues.push(...schemaIssues(schema, value, 'OPERATION_INVALID'));
  return issues.length === 0;
}

function executeSingleBatchOperation(
  original: DraftPage,
  op: PendingOperation,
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
    records: Records;
    summaryEnabled: boolean;
    evaluation?: unknown;
  },
): { document: DraftPage; result: OperationOutcome } {
  let document = original;
  const result: OperationOutcome = { id: op.id, status: 'failed', issues: [], adjustments: [] };
  if (!validOperation(operationSchema, op, result.issues)) {
    result.status = 'failed';
  } else if (
    (op.dependsOn ?? []).some(
      (dep): boolean => states.get(dep) !== 'applied' && states.get(dep) !== 'unchanged',
    )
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
        walkAllPageComponents(document).map((c): [string, string] => [c.id, c.type]),
      );
      const newTables = new Set(
        walkAllPageComponents(candidate)
          .filter((c): boolean => c.type === 'table' && priorTypes.get(c.id) !== 'table')
          .map((c): string => c.id),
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
  baseline: DraftPage,
  document: DraftPage,
  scopeAnnotations?: JsonRecord,
): boolean {
  const changed =
    !deepEqual(dataLocations(baseline), dataLocations(document)) ||
    !deepEqual(baseline.dataSources, document.dataSources);
  if (!changed) {
    return false;
  }
  const tracked = scopeAnnotations ?? {};
  return baseline.sections.some((section): boolean =>
    section.components.some((comp): boolean => {
      const id = String(comp.id);
      return (
        (id.startsWith('structure-scope-') ||
          id.startsWith('result-scope-') ||
          id.startsWith('scope-')) &&
        !Object.hasOwn(tracked, id)
      );
    }),
  );
}

function finishEdit(
  value: CandidateResult,
  baseline: DraftPage,
  scopeAnnotations?: JsonRecord,
  evaluation?: unknown,
): CandidateResult {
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
      documentChanged: false,
      operations: value.operations,
      issues: [{ code: 'EDIT_RESULT_INVALID', path: '' }],
    };
  }
  return value;
}

export function editCandidate(
  baseline: unknown,
  request: unknown,
  records: Records,
  options: {
    summaryEnabled?: boolean;
    scopeAnnotations?: JsonRecord;
    evaluation?: unknown;
    multislot?: boolean;
  } = {},
): CandidateResult {
  const normalized = normalizePageDocument(baseline, options.evaluation);
  if (!normalized.ok) {
    return {
      status: 'invalid_baseline',
      document: null,
      documentChanged: false,
      operations: [],
      issues: normalized.errors.map((e): { code: string; path: string } => ({
        code: 'BASELINE_INVALID',
        path: e.path,
      })),
    };
  }
  const batch = parseBatch(request);
  if ('invalid' in batch) {
    return batch.invalid;
  }
  const operationSchema =
    options.multislot === true
      ? MULTISLOT_EDIT.properties.operations.items
      : EDIT_RESULT_SCHEMA.properties.operations.items;
  const original = normalized.document;
  let document = clone(original);
  const results: OperationOutcome[] = [];
  const states = new Map<string, string>();
  const { operations } = batch;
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
  let status: CandidateResult['status'];
  if (allFailed) {
    status = 'failed';
  } else if (anyFailed) {
    status = 'partial';
  } else if (changed) {
    status = 'changed';
  } else {
    status = 'unchanged';
  }
  if (validatePageDocument(document, options.evaluation).length > 0) {
    return {
      status: 'failed',
      document: null,
      documentChanged: false,
      operations: [],
      issues: [{ code: 'EDIT_RESULT_INVALID', path: '' }],
    };
  }
  const batchValue: CandidateResult = {
    status,
    document: changed ? document : null,
    documentChanged: changed,
    operations: results,
    issues: [],
  };
  return finishEdit(batchValue, original, options.scopeAnnotations, options.evaluation);
}
