import { applyPresentation, componentSpan, fieldId } from './component-building';
import { sourceContract } from './scope-annotations';
import {
  bindingKeys,
  clone,
  deepEqual,
  isPlainObject,
  publicIssue,
  StructureError,
  walkAllPageComponents,
  type JsonRecord,
} from './shared';

export function tableSources(block: JsonRecord): Record<string, string> {
  const result: Record<string, string> = { main: block.source };
  for (const [slot, value] of Object.entries(block.tableSlots as Record<string, JsonRecord>)) {
    result[slot] = value.source;
  }
  return result;
}

function keyContract(source: JsonRecord, key: string, expectedType: string | null): JsonRecord {
  const field = source.fields?.[key];
  if (
    !field ||
    field.role !== 'dimension' ||
    (field.type !== 'string' && field.type !== 'number')
  ) {
    throw new StructureError('TABLE_SLOT_KEY_INVALID', '/rowKey');
  }
  if (expectedType !== null && field.type !== expectedType) {
    throw new StructureError('TABLE_SLOT_KEY_INVALID', '/rowKey');
  }
  return field;
}

function extractSlotKeys(
  source: JsonRecord,
  record: JsonRecord,
  key: string,
): Set<string | number> {
  const field = source.fields[key];
  const queryKey: string = field.queryField ?? key;
  const seen = new Set<string | number>();
  for (const row of record.rows as JsonRecord[]) {
    const value = row[queryKey];
    const valid =
      field.type === 'string'
        ? typeof value === 'string' && value.trim().length > 0
        : typeof value === 'number' && Number.isFinite(value);
    if (!valid) {
      throw new StructureError('TABLE_SLOT_KEY_INVALID', '/rowKey');
    }
    if (seen.has(value)) {
      throw new StructureError('TABLE_SLOT_KEY_DUPLICATE', '/rowKey');
    }
    seen.add(value);
  }
  return seen;
}

function slotRecord(
  sourceId: string,
  sources: Record<string, JsonRecord>,
  records: Record<string, JsonRecord | null | undefined>,
): JsonRecord {
  if (!(sourceId in sources)) {
    throw new StructureError('STRUCTURE_SOURCE_NOT_FOUND', '/tableSlots');
  }
  const record = records[sourceId];
  const status = record?.status ?? 'ready';
  if (!record || (status !== 'ready' && status !== 'empty')) {
    throw new StructureError('TABLE_SLOT_EVIDENCE_REQUIRED', '/tableSlots');
  }
  return record;
}

function checkPeriodIssues(
  block: JsonRecord,
  records: Record<string, JsonRecord | null | undefined>,
): void {
  const slots = tableSources(block);
  const periodKeys = Object.keys(block.periods ?? {});
  const slotKeys = Object.keys(slots);
  if (periodKeys.length !== slotKeys.length || slotKeys.some((key): boolean => !(key in block.periods))) {
    throw new StructureError('TABLE_SLOT_PERIOD_MISMATCH', '/periods');
  }
  for (const [slot, sourceId] of Object.entries(slots)) {
    const declared = block.periods[slot];
    const actual = records[sourceId]?.request?.time;
    if (
      !isPlainObject(actual) ||
      actual.start !== declared.start ||
      actual.end !== declared.end ||
      actual.granularity !== declared.granularity
    ) {
      throw new StructureError('TABLE_SLOT_PERIOD_MISMATCH', `/periods/${slot}`);
    }
  }
}

function checkQueryWindow(
  block: JsonRecord,
  sources: Record<string, JsonRecord>,
  record: JsonRecord,
  complete: boolean,
): void {
  const source = sources[block.source];
  const raw = source.source;
  if (raw.type !== 'query' || raw.resultScope === 'complete') {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
  const item = raw.query.body.dsl_list[0];
  const queryKey = source.fields[block.rowKey].queryField ?? block.rowKey;
  if (!deepEqual(item.output_dims, [queryKey])) {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/rowKey');
  }
  const order = item.order ?? {};
  const limit = order.limit;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit <= 0 ||
    (order.offset ?? 0) !== 0
  ) {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
  if (record.rows.length > limit || (!complete && record.rows.length !== limit)) {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
}

function checkPaginationEvidence(
  block: JsonRecord,
  sources: Record<string, JsonRecord>,
  records: Record<string, JsonRecord | null | undefined>,
): void {
  const record = slotRecord(block.source, sources, records);
  const complete = record.totalCount !== null && record.totalCount === record.rows.length;
  const mode = block.pagination?.mode;
  if (mode === 'local' && !complete) {
    throw new StructureError('TABLE_SLOT_INCOMPLETE', '/pagination');
  }
  if (!complete && mode !== 'query') {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
  if (mode === 'query') {
    checkQueryWindow(block, sources, record, complete);
  }
}

function validatedSlots(
  block: JsonRecord,
  sources: Record<string, JsonRecord>,
  records: Record<string, JsonRecord | null | undefined>,
): { slots: Record<string, string>; keys: Record<string, Set<string | number>> } {
  const slots = tableSources(block);
  const keys: Record<string, Set<string | number>> = {};
  let expectedType: string | null = null;
  for (const [slot, sourceId] of Object.entries(slots)) {
    const record = slotRecord(sourceId, sources, records);
    const source = sources[sourceId];
    const field = keyContract(source, block.rowKey, expectedType);
    expectedType = field.type;
    keys[slot] = extractSlotKeys(source, record, block.rowKey);
    const complete = record.totalCount !== null && record.rows.length === record.totalCount;
    if (slot !== 'main' && (!complete || source.source?.resultScope !== 'complete')) {
      throw new StructureError('TABLE_SLOT_INCOMPLETE', `/tableSlots/${slot}`);
    }
  }
  checkPeriodIssues(block, records);
  checkPaginationEvidence(block, sources, records);
  return { slots, keys };
}

function alignAuxiliarySlotColumns(
  component: JsonRecord,
  sources: Record<string, JsonRecord>,
): void {
  for (const column of component.props.columns as JsonRecord[]) {
    const binding = column.field as JsonRecord;
    if (binding.data !== 'main') {
      const field = sources[component.data[binding.data]].fields[binding.field];
      column.align = field.role === 'measure' ? 'right' : 'left';
    }
  }
}

export function buildMultislotTable(
  block: JsonRecord,
  sources: Record<string, JsonRecord>,
  records: Record<string, JsonRecord | null | undefined>,
  pattern = 'custom',
): JsonRecord {
  if (
    block.component !== 'table' ||
    !isPlainObject(block.tableSlots) ||
    Object.keys(block.tableSlots).length === 0 ||
    'main' in block.tableSlots
  ) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/tableSlots');
  }
  if (block.match) {
    throw new StructureError('STRUCTURE_MATCH_UNSUPPORTED', '/match');
  }
  const { slots } = validatedSlots(block, sources, records);
  const columns: JsonRecord[] = [];
  for (const [slot, sourceId] of Object.entries(slots)) {
    const fields = sources[sourceId].fields;
    const slotRefs: string[] = slot === 'main' ? block.fields : block.tableSlots[slot].fields;
    for (const ref of slotRefs) {
      const key = fieldId(fields, ref);
      columns.push({ field: { data: slot, field: key }, title: fields[key].label ?? key });
    }
  }
  const props: JsonRecord = { title: block.title, rowKey: block.rowKey, columns };
  if ('pagination' in block) {
    props.pagination = clone(block.pagination);
  }
  const component: JsonRecord = {
    id: block.id,
    type: 'table',
    layout: { span: componentSpan(block, pattern, 'table') },
    data: slots,
    props,
  };
  applyPresentation(block, sources[block.source], component);
  if (block.presentation) {
    alignAuxiliarySlotColumns(component, sources);
  }
  return component;
}

interface SlotCoverage {
  slot: string;
  source: string;
  returnedCount: unknown;
  totalCount: unknown;
  missingKeys: number;
  extraKeys: number;
  keyScope: string;
  complete: boolean;
}

export function slotCoverage(
  block: JsonRecord,
  sources: Record<string, JsonRecord>,
  records: Record<string, JsonRecord | null | undefined>,
): JsonRecord[] {
  const { slots, keys } = validatedSlots(block, sources, records);
  const mainKeys = keys.main;
  return Object.entries(slots).map(([slot, sourceId]): SlotCoverage => {
    const slotKeys = keys[slot];
    const record = slotRecord(sourceId, sources, records);
    let missingKeys = 0;
    for (const key of mainKeys) {
      if (!slotKeys.has(key)) {
        missingKeys++;
      }
    }
    let extraKeys = 0;
    for (const key of slotKeys) {
      if (!mainKeys.has(key)) {
        extraKeys++;
      }
    }
    return {
      slot,
      source: sourceId,
      returnedCount: record.rows.length,
      totalCount: record.totalCount,
      missingKeys,
      extraKeys,
      keyScope: 'returned-main-keys',
      complete: record.totalCount !== null && record.rows.length === record.totalCount,
    };
  });
}

function mergeMultislotSources(
  candidate: JsonRecord,
  operation: JsonRecord,
  records: Record<string, JsonRecord | null | undefined>,
): Record<string, JsonRecord> {
  const evidence: Record<string, JsonRecord> = {};
  const slots = tableSources(operation.block);
  const refKeys = Object.keys(operation.resultRefs ?? {});
  const slotKeys = Object.keys(slots);
  if (
    refKeys.length !== slotKeys.length ||
    slotKeys.some((key): boolean => !(key in operation.resultRefs))
  ) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/resultRefs');
  }
  for (const [slot, sourceId] of Object.entries(slots)) {
    const record = records[operation.resultRefs[slot]];
    if (!record) {
      throw new StructureError('TABLE_SLOT_EVIDENCE_REQUIRED', `/resultRefs/${slot}`);
    }
    const source = record.source;
    const existing = candidate.dataSources[sourceId];
    if (existing && !deepEqual(sourceContract(existing), sourceContract(source))) {
      throw new StructureError('DATA_SOURCE_CONFLICT', `/resultRefs/${slot}`);
    }
    if (!(sourceId in candidate.dataSources)) {
      candidate.dataSources[sourceId] = clone(source);
    }
    evidence[sourceId] = record;
  }
  return evidence;
}

export function addMultislotTable(
  document: JsonRecord,
  operation: JsonRecord,
  records: Record<string, JsonRecord | null | undefined>,
): { candidate: JsonRecord | null; issues: JsonRecord[]; adjustments: unknown[] } {
  try {
    const candidate = clone(document);
    const target = (candidate.sections as JsonRecord[]).find(
      (sec): boolean => sec.id === operation.sectionId,
    );
    if (!target) {
      throw new StructureError('SECTION_NOT_FOUND', '/sectionId');
    }
    if (
      (candidate.sections as JsonRecord[]).some((sec): boolean =>
        (sec.components as JsonRecord[]).some((comp): boolean => comp.id === operation.block.id),
      )
    ) {
      throw new StructureError('COMPONENT_ID_CONFLICT', '/block/id');
    }
    const evidence = mergeMultislotSources(candidate, operation, records);
    target.components.push(buildMultislotTable(operation.block, candidate.dataSources, evidence));
    return {
      candidate,
      issues: [],
      adjustments: [
        {
          code: 'TABLE_SLOT_ALIGNMENT_COVERAGE',
          slots: slotCoverage(operation.block, candidate.dataSources, evidence),
        },
      ],
    };
  } catch (error) {
    if (error instanceof StructureError) {
      return { candidate: null, issues: [publicIssue(error)], adjustments: [] };
    }
    throw error;
  }
}

function collectColumnBindings(columns: JsonRecord[], out = new Set<string>()): Set<string> {
  for (const column of columns) {
    if (column.kind === 'group') {
      collectColumnBindings(column.children, out);
    } else {
      for (const [slot, field] of bindingKeys(column.field)) {
        out.add(`${slot}\u0000${field}`);
      }
    }
  }
  return out;
}

function checkPreservedSlots(actual: JsonRecord, block: JsonRecord): void {
  if (block.presentation || block.title !== (actual.props.title ?? actual.id)) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/title');
  }
  const requested = tableSources(block);
  for (const [slot, source] of Object.entries(actual.data as Record<string, string>)) {
    if (requested[slot] !== source) {
      throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/tableSlots');
    }
  }
  if ((actual.props.rowKey ?? block.rowKey) !== block.rowKey || actual.props.pinnedTop) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/rowKey');
  }
}

export function extendMultislotTable(
  document: JsonRecord,
  operation: JsonRecord,
  records: Record<string, JsonRecord | null | undefined>,
): { candidate: JsonRecord | null; issues: JsonRecord[]; adjustments: unknown[] } {
  try {
    const candidate = clone(document);
    const actual = walkAllPageComponents(candidate).find(
      (comp): boolean => comp.id === operation.componentId,
    );
    if (!actual || actual.type !== 'table' || actual.id !== operation.block.id) {
      throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/componentId');
    }
    checkPreservedSlots(actual, operation.block);
    const evidence = mergeMultislotSources(candidate, operation, records);
    const proposed = buildMultislotTable(operation.block, candidate.dataSources, evidence);
    const oldColumns = collectColumnBindings(actual.props.columns);
    const newColumns = collectColumnBindings(proposed.props.columns);
    if ([...oldColumns].some((token): boolean => !newColumns.has(token))) {
      throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/fields');
    }
    actual.data = proposed.data;
    actual.props.rowKey = proposed.props.rowKey;
    for (const column of proposed.props.columns as JsonRecord[]) {
      const firstToken = [...collectColumnBindings([column])][0];
      if (!oldColumns.has(firstToken)) {
        actual.props.columns.push(column);
      }
    }
    return {
      candidate,
      issues: [],
      adjustments: [
        {
          code: 'TABLE_SLOT_ALIGNMENT_COVERAGE',
          slots: slotCoverage(operation.block, candidate.dataSources, evidence),
        },
      ],
    };
  } catch (error) {
    if (error instanceof StructureError) {
      return { candidate: null, issues: [publicIssue(error)], adjustments: [] };
    }
    throw error;
  }
}
