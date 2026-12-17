import type { TableEdit } from './edit-types';
import type {
  Component,
  DataSource,
  DraftPage,
  Records,
  ResultRecord,
  Sources,
  TableBlock,
  TableColumn,
} from './model';
import { applyPresentation, componentSpan, fieldId } from './component-building';
import { sourceContract } from './scope-annotations';
import {
  bindingKeys,
  clone,
  deepEqual,
  isPlainObject,
  ownValue,
  publicIssue,
  queryField,
  StructureError,
  walkAllPageComponents,
  writeEntry,
  type JsonRecord,
} from './shared';

export function tableSources(block: TableBlock): Record<string, string> {
  const result = new Map([['main', block.source]]);
  for (const [slot, value] of Object.entries(block.tableSlots)) {
    result.set(slot, value.source);
  }
  return Object.fromEntries(result);
}

function keyContract(source: DataSource, key: string, expectedType: string | null): string {
  const field = ownValue(source.fields, key);
  if (!field || field.role !== 'dimension') {
    throw new StructureError('TABLE_SLOT_KEY_INVALID', '/rowKey');
  }
  if (field.type !== 'string' && field.type !== 'number') {
    throw new StructureError('TABLE_SLOT_KEY_INVALID', '/rowKey');
  }
  if (expectedType !== null && field.type !== expectedType) {
    throw new StructureError('TABLE_SLOT_KEY_INVALID', '/rowKey');
  }
  return field.type;
}

function extractSlotKeys(
  source: DataSource,
  record: ResultRecord,
  key: string,
): Set<string | number> {
  const field = source.fields[key];
  const queryKey = queryField(field, key);
  const seen = new Set<string | number>();
  for (const row of record.rows) {
    const value = ownValue(row, queryKey);
    const valid =
      field.type === 'string'
        ? typeof value === 'string' && value.trim().length > 0
        : typeof value === 'number' && Number.isFinite(value);
    if (!valid || (typeof value !== 'string' && typeof value !== 'number')) {
      throw new StructureError('TABLE_SLOT_KEY_INVALID', '/rowKey');
    }
    if (seen.has(value)) {
      throw new StructureError('TABLE_SLOT_KEY_DUPLICATE', '/rowKey');
    }
    seen.add(value);
  }
  return seen;
}

function slotRecord(sourceId: string, sources: Sources, records: Records): ResultRecord {
  if (!Object.hasOwn(sources, sourceId)) {
    throw new StructureError('STRUCTURE_SOURCE_NOT_FOUND', '/tableSlots');
  }
  const record = ownValue(records, sourceId);
  const status = record?.status ?? 'ready';
  if (!record || (status !== 'ready' && status !== 'empty')) {
    throw new StructureError('TABLE_SLOT_EVIDENCE_REQUIRED', '/tableSlots');
  }
  return record;
}

function matchesDeclaredPeriod(
  actual: unknown,
  declared: { start?: unknown; end?: unknown; granularity?: unknown },
): boolean {
  if (!isPlainObject(actual)) {
    return false;
  }
  return (
    actual.start === declared.start &&
    actual.end === declared.end &&
    actual.granularity === declared.granularity
  );
}

function checkPeriodIssues(block: TableBlock, records: Records): void {
  const slots = tableSources(block);
  const periodKeys = Object.keys(block.periods ?? {});
  const slotKeys = Object.keys(slots);
  if (
    periodKeys.length !== slotKeys.length ||
    slotKeys.some((key): boolean => !Object.hasOwn(block.periods, key))
  ) {
    throw new StructureError('TABLE_SLOT_PERIOD_MISMATCH', '/periods');
  }
  for (const [slot, sourceId] of Object.entries(slots)) {
    const declared = block.periods[slot];
    const request = ownValue(records, sourceId)?.request;
    const actual = isPlainObject(request) ? request.time : undefined;
    if (!matchesDeclaredPeriod(actual, declared)) {
      throw new StructureError('TABLE_SLOT_PERIOD_MISMATCH', `/periods/${slot}`);
    }
  }
}

function checkQueryWindow(
  block: TableBlock,
  sources: Sources,
  record: ResultRecord,
  complete: boolean,
): void {
  const source = sources[block.source];
  const raw = source.source;
  if (raw.type !== 'query' || raw.resultScope === 'complete') {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
  const item = raw.query.body?.dsl_list?.[0];
  const queryKey = queryField(source.fields[block.rowKey], block.rowKey);
  if (item === undefined || !deepEqual(item.output_dims, [queryKey])) {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/rowKey');
  }
  const order = isPlainObject(item.order) ? item.order : {};
  const limit = order.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit)) {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
  if (limit <= 0 || (order.offset ?? 0) !== 0) {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
  if (record.rows.length > limit || (!complete && record.rows.length !== limit)) {
    throw new StructureError('TABLE_SLOT_PAGINATION_UNVERIFIED', '/pagination');
  }
}

function checkPaginationEvidence(block: TableBlock, sources: Sources, records: Records): void {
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

function isIncompleteAuxiliarySlot(source: DataSource, complete: boolean): boolean {
  if (!complete) {
    return true;
  }
  return source.source.type !== 'query' || source.source.resultScope !== 'complete';
}

function validatedSlots(
  block: TableBlock,
  sources: Sources,
  records: Records,
): { slots: Record<string, string>; keys: Record<string, Set<string | number>> } {
  const slots = tableSources(block);
  const keys = new Map<string, Set<string | number>>();
  let expectedType: string | null = null;
  for (const [slot, sourceId] of Object.entries(slots)) {
    const record = slotRecord(sourceId, sources, records);
    const source = sources[sourceId];
    expectedType = keyContract(source, block.rowKey, expectedType);
    keys.set(slot, extractSlotKeys(source, record, block.rowKey));
    const complete = record.totalCount !== null && record.rows.length === record.totalCount;
    if (slot !== 'main' && isIncompleteAuxiliarySlot(source, complete)) {
      throw new StructureError('TABLE_SLOT_INCOMPLETE', `/tableSlots/${slot}`);
    }
  }
  checkPeriodIssues(block, records);
  checkPaginationEvidence(block, sources, records);
  return { slots, keys: Object.fromEntries(keys) };
}

interface SlotColumn extends TableColumn {
  field: { data: string; field: string };
}

function alignAuxiliarySlotColumns(
  columns: SlotColumn[],
  slots: Record<string, string>,
  sources: Sources,
): void {
  for (const column of columns) {
    const binding = column.field;
    if (binding.data !== 'main') {
      const field = sources[slots[binding.data]].fields[binding.field];
      column.align = field.role === 'measure' ? 'right' : 'left';
    }
  }
}

function hasValidMultislotBlock(block: TableBlock): boolean {
  if (block.component !== 'table' || !isPlainObject(block.tableSlots)) {
    return false;
  }
  return Object.keys(block.tableSlots).length > 0 && !('main' in block.tableSlots);
}

export function buildMultislotTable(
  block: TableBlock,
  sources: Sources,
  records: Records,
  pattern = 'custom',
): Component {
  if (!hasValidMultislotBlock(block)) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/tableSlots');
  }
  if (block.match !== undefined) {
    throw new StructureError('STRUCTURE_MATCH_UNSUPPORTED', '/match');
  }
  const { slots } = validatedSlots(block, sources, records);
  const columns: SlotColumn[] = [];
  for (const [slot, sourceId] of Object.entries(slots)) {
    const fields = sources[sourceId].fields;
    const slotRefs: string[] = slot === 'main' ? block.fields : block.tableSlots[slot].fields;
    for (const ref of slotRefs) {
      const key = fieldId(fields, ref);
      columns.push({ field: { data: slot, field: key }, title: fields[key].label ?? key });
    }
  }
  const props: Component['props'] = { title: block.title, rowKey: block.rowKey, columns };
  if ('pagination' in block) {
    props.pagination = clone(block.pagination);
  }
  const component: Component = {
    id: block.id,
    type: 'table',
    layout: { span: componentSpan(block, pattern, 'table') },
    data: slots,
    props,
  };
  applyPresentation(block, sources[block.source], component);
  if (block.presentation !== undefined) {
    alignAuxiliarySlotColumns(columns, slots, sources);
  }
  return component;
}

interface SlotCoverage {
  slot: string;
  source: string;
  returnedCount: number;
  totalCount: number | null;
  missingKeys: number;
  extraKeys: number;
  keyScope: string;
  complete: boolean;
}

export function slotCoverage(
  block: TableBlock,
  sources: Sources,
  records: Records,
): SlotCoverage[] {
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
  candidate: DraftPage,
  operation: TableEdit,
  records: Records,
): Records {
  const evidence = new Map<string, { ref: string; record: ResultRecord }>();
  const slots = tableSources(operation.block);
  const refKeys = Object.keys(operation.resultRefs ?? {});
  const slotKeys = Object.keys(slots);
  if (
    refKeys.length !== slotKeys.length ||
    slotKeys.some((key): boolean => !Object.hasOwn(operation.resultRefs, key))
  ) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/resultRefs');
  }
  for (const [slot, sourceId] of Object.entries(slots)) {
    const ref = operation.resultRefs[slot];
    // Evidence is indexed by source below. Two slots cannot attest different results for it.
    const previous = evidence.get(sourceId);
    if (previous !== undefined && previous.ref !== ref) {
      throw new StructureError('DATA_SOURCE_CONFLICT', `/resultRefs/${slot}`);
    }
    const record = ownValue(records, ref);
    if (!record) {
      throw new StructureError('TABLE_SLOT_EVIDENCE_REQUIRED', `/resultRefs/${slot}`);
    }
    const source = record.source;
    const existing = ownValue(candidate.dataSources, sourceId);
    if (existing !== undefined && !deepEqual(sourceContract(existing), sourceContract(source))) {
      throw new StructureError('DATA_SOURCE_CONFLICT', `/resultRefs/${slot}`);
    }
    if (existing === undefined) {
      writeEntry<DataSource>(candidate.dataSources, sourceId, clone(source));
    }
    evidence.set(sourceId, { ref, record });
  }
  return Object.fromEntries(
    Array.from(evidence, ([id, { record }]): [string, ResultRecord] => [id, record]),
  );
}

export function addMultislotTable(
  document: DraftPage,
  operation: Extract<TableEdit, { type: 'add_multislot_table' }>,
  records: Records,
): { candidate: DraftPage | null; issues: JsonRecord[]; adjustments: unknown[] } {
  try {
    const candidate = clone(document);
    const target = candidate.sections.find((sec): boolean => sec.id === operation.sectionId);
    if (!target) {
      throw new StructureError('SECTION_NOT_FOUND', '/sectionId');
    }
    if (
      candidate.sections.some((sec): boolean =>
        sec.components.some((comp): boolean => comp.id === operation.block.id),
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

function collectColumnBindings(columns: TableColumn[], out = new Set<string>()): Set<string> {
  for (const column of columns) {
    if (column.kind === 'group') {
      collectColumnBindings(column.children ?? [], out);
    } else {
      for (const [slot, field] of bindingKeys(column.field)) {
        out.add(`${slot}\u0000${field}`);
      }
    }
  }
  return out;
}

function checkPreservedSlots(actual: Component, block: TableBlock): void {
  if (block.presentation !== undefined || block.title !== (actual.props.title ?? actual.id)) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/title');
  }
  const requested = tableSources(block);
  for (const [slot, source] of Object.entries(actual.data ?? {})) {
    if (requested[slot] !== source) {
      throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/tableSlots');
    }
  }
  if ((actual.props.rowKey ?? block.rowKey) !== block.rowKey || actual.props.pinnedTop) {
    throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/rowKey');
  }
}

export function extendMultislotTable(
  document: DraftPage,
  operation: Extract<TableEdit, { type: 'extend_multislot_table' }>,
  records: Records,
): { candidate: DraftPage | null; issues: JsonRecord[]; adjustments: unknown[] } {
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
    const oldColumns = collectColumnBindings(actual.props.columns ?? []);
    const newColumns = collectColumnBindings(proposed.props.columns ?? []);
    if ([...oldColumns].some((token): boolean => !newColumns.has(token))) {
      throw new StructureError('TABLE_SLOT_CONFIGURATION_INVALID', '/block/fields');
    }
    actual.data = proposed.data;
    actual.props.rowKey = proposed.props.rowKey;
    for (const column of proposed.props.columns ?? []) {
      const firstToken = [...collectColumnBindings([column])][0];
      if (!oldColumns.has(firstToken)) {
        actual.props.columns ??= [];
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
