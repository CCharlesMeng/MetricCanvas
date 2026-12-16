import { versionPolicy } from '@metriccanvas/page';
import { projectCanvasDraft, type DocumentEditResult } from './document-edit';
import type { PropertyControl } from './property-edit';

interface PinnedMemberEntry {
  slot: string;
  source: string;
}

type PinnedSetting =
  | {
      kind: 'data';
      slot: string;
      source: string;
      additionalData?: Record<string, string>;
      followFilters?: boolean;
      cells: unknown[];
    }
  | {
      kind: 'byMember';
      byMember: Record<string, PinnedMemberEntry>;
      followFilters?: boolean;
      cells: unknown[];
    };

interface PreparedPinnedEdit {
  setting: PinnedSetting;
  cells: Array<{ column: Record<string, unknown>; binding: Record<string, unknown> }>;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isNonMainSlot(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value !== 'main';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function columnPaths(
  columns: unknown,
  prefix: number[] = [],
): Array<{ path: number[]; column: Record<string, unknown> }> {
  if (!Array.isArray(columns)) {
    return [];
  }
  return columns.flatMap(
    (value: unknown, index): Array<{ path: number[]; column: Record<string, unknown> }> => {
      const column = object(value);
      const path = [...prefix, index];
      if (!column) {
        return [];
      }
      return column.kind === 'group' ? columnPaths(column.children, path) : [{ path, column }];
    },
  );
}

function readPinnedCells(columns: unknown): Record<string, unknown>[] {
  return columnPaths(columns)
    .filter(({ column }): Record<string, unknown> | undefined => object(column.pinnedTop))
    .map(({ path, column }): { path: number[] } => ({ path, ...object(column.pinnedTop) }));
}

function readAdditionalData(
  rawSlots: unknown,
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!Array.isArray(rawSlots) || rawSlots.length === 0) {
    return undefined;
  }
  const entries = rawSlots
    .filter((slot: unknown): slot is string => typeof slot === 'string')
    .map((slot): readonly [string, unknown] => [slot, data?.[slot]] as const);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function readByMember(
  rawMembers: Record<string, unknown>,
  data: Record<string, unknown> | undefined,
): Record<string, { slot: string; source: unknown }> {
  const entries = Object.entries(rawMembers)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(
      ([member, slot]): readonly [string, { readonly slot: string; readonly source: unknown }] =>
        [member, { slot, source: data?.[slot] }] as const,
    );
  return Object.fromEntries(entries);
}

function readPinnedValue(
  props: Record<string, unknown> | undefined,
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const pinned = object(props?.pinnedTop);
  if (!pinned) {
    return undefined;
  }
  const follow = typeof pinned.followFilters === 'boolean' ? { followFilters: pinned.followFilters } : {};
  const cells = readPinnedCells(props?.columns);
  const rawByMember = object(pinned.byMember);
  if (rawByMember) {
    return { byMember: readByMember(rawByMember, data), ...follow, cells };
  }
  if (typeof pinned.data !== 'string') {
    return undefined;
  }
  const additionalData = readAdditionalData(pinned.additionalData, data);
  return {
    slot: pinned.data,
    source: data?.[pinned.data],
    ...(additionalData ? { additionalData } : {}),
    ...follow,
    cells,
  };
}

/** One atomic edit keeps source selection and all column bindings valid together. */
export function pinnedTableControl(component: Record<string, unknown> | null): PropertyControl {
  const props = object(component?.props);
  const data = object(component?.data);
  return {
    id: 'table-pinned',
    label: '置顶行数据源与列绑定',
    kind: 'json',
    target: { kind: 'table-pinned' },
    value: readPinnedValue(props, data),
  };
}

const invalid = (): DocumentEditResult => ({
  ok: false,
  message: '置顶行需要有效的 slot/byMember、已有 source 和 cells 列绑定；未修改页面。',
});

function previousPinnedSlots(rawPinned: unknown): string[] {
  const pinned = object(rawPinned);
  if (!pinned) {
    return [];
  }
  const rawByMember = object(pinned.byMember);
  if (rawByMember) {
    return Object.values(rawByMember).filter((slot): slot is string => typeof slot === 'string');
  }
  const slots: string[] = [];
  if (typeof pinned.data === 'string') {
    slots.push(pinned.data);
  }
  if (Array.isArray(pinned.additionalData)) {
    for (const slot of pinned.additionalData as readonly unknown[]) {
      if (typeof slot === 'string') {
        slots.push(slot);
      }
    }
  }
  return slots;
}

function parseAdditionalData(raw: unknown): Record<string, string> | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const obj = object(raw);
  if (!obj) {
    return null;
  }
  const result = new Map<string, string>();
  for (const [slot, source] of Object.entries(obj)) {
    if (!isNonMainSlot(slot) || !isNonEmptyString(source)) {
      return null;
    }
    result.set(slot, source);
  }
  return result.size > 0 ? Object.fromEntries(result) : undefined;
}

function parseByMember(raw: unknown): Record<string, PinnedMemberEntry> | undefined {
  const obj = object(raw);
  if (!obj) {
    return undefined;
  }
  const entries = Object.entries(obj);
  if (entries.length < 2) {
    return undefined;
  }
  const result = new Map<string, PinnedMemberEntry>();
  for (const [member, rawEntry] of entries) {
    const entry = object(rawEntry);
    if (!member || !entry || !isNonMainSlot(entry.slot) || !isNonEmptyString(entry.source)) {
      return undefined;
    }
    result.set(member, { slot: entry.slot, source: entry.source });
  }
  return Object.fromEntries(result);
}

function parseDataSetting(
  setting: Record<string, unknown>,
  followFilters: boolean | undefined,
  cells: unknown[],
): PinnedSetting | undefined {
  if (!isNonMainSlot(setting.slot) || !isNonEmptyString(setting.source)) {
    return undefined;
  }
  const additionalData = parseAdditionalData(setting.additionalData);
  if (additionalData === null) {
    return undefined;
  }
  return {
    kind: 'data',
    slot: setting.slot,
    source: setting.source,
    additionalData,
    followFilters,
    cells,
  };
}

function pinnedSetting(value: unknown): PinnedSetting | undefined {
  const setting = object(value);
  if (!setting || !Array.isArray(setting.cells)) {
    return undefined;
  }
  if (setting.followFilters !== undefined && typeof setting.followFilters !== 'boolean') {
    return undefined;
  }
  const followFilters = setting.followFilters;
  if (setting.byMember !== undefined) {
    if (
      setting.slot !== undefined ||
      setting.source !== undefined ||
      setting.additionalData !== undefined
    ) {
      return undefined;
    }
    const byMember = parseByMember(setting.byMember);
    return byMember ? { kind: 'byMember', byMember, followFilters, cells: setting.cells } : undefined;
  }
  return parseDataSetting(setting, followFilters, setting.cells);
}

function slotBindings(setting: PinnedSetting): Array<[string, string]> {
  if (setting.kind === 'byMember') {
    return Object.values(setting.byMember).map(({ slot, source }): [string, string] => [slot, source]);
  }
  return [[setting.slot, setting.source], ...Object.entries(setting.additionalData ?? {})];
}

function validateSlots(
  bindings: Array<[string, string]>,
  data: Record<string, unknown>,
  reusableSlots: Set<string>,
  dataSources: Record<string, unknown>,
): boolean {
  const seen = new Set<string>();
  for (const [slot, source] of bindings) {
    const occupied = slot in data && !reusableSlots.has(slot);
    if (seen.has(slot) || occupied || !Object.hasOwn(dataSources, source)) {
      return false;
    }
    seen.add(slot);
  }
  return true;
}

function resolveCells(
  cells: unknown[],
  columns: ReturnType<typeof columnPaths>,
): Array<{ column: Record<string, unknown>; binding: Record<string, unknown> }> | undefined {
  const resolved: Array<{ column: Record<string, unknown>; binding: Record<string, unknown> }> = [];
  for (const value of cells) {
    const cell = object(value);
    if (!cell || !Array.isArray(cell.path)) {
      return undefined;
    }
    const target = columns.find(
      (column): boolean => JSON.stringify(column.path) === JSON.stringify(cell.path),
    );
    if (!target) {
      return undefined;
    }
    const { path: _path, ...binding } = cell;
    resolved.push({ column: target.column, binding });
  }
  return resolved;
}

function prepareSetting(
  value: unknown,
  columns: ReturnType<typeof columnPaths>,
  data: Record<string, unknown>,
  prevSlots: string[],
  document: Record<string, unknown>,
): PreparedPinnedEdit | undefined {
  const setting = pinnedSetting(value);
  if (!setting) {
    return undefined;
  }
  const dataSources = object(document.dataSources) ?? {};
  if (!validateSlots(slotBindings(setting), data, new Set(prevSlots), dataSources)) {
    return undefined;
  }
  const cells = resolveCells(setting.cells, columns);
  return cells ? { setting, cells } : undefined;
}

function writePinnedSetting(
  setting: PinnedSetting,
  props: Record<string, unknown>,
  data: Record<string, unknown>,
): void {
  const follow = setting.followFilters !== undefined ? { followFilters: setting.followFilters } : {};
  if (setting.kind === 'byMember') {
    const byMember = new Map<string, string>();
    for (const [member, { slot, source }] of Object.entries(setting.byMember)) {
      data[slot] = source;
      byMember.set(member, slot);
    }
    props.pinnedTop = { byMember: Object.fromEntries(byMember), ...follow };
    return;
  }
  data[setting.slot] = setting.source;
  const extraEntries = Object.entries(setting.additionalData ?? {});
  for (const [extraSlot, extraSource] of extraEntries) {
    data[extraSlot] = extraSource;
  }
  const extraSlots = extraEntries.map(([slot]): string => slot);
  props.pinnedTop = {
    data: setting.slot,
    ...(extraSlots.length > 0 ? { additionalData: extraSlots } : {}),
    ...follow,
  };
}

export function editPinnedTable(
  document: Record<string, unknown>,
  component: Record<string, unknown> | null,
  value: unknown,
): DocumentEditResult {
  if (component?.type !== 'table') {
    return invalid();
  }
  const props = object(component.props);
  const data = object(component.data);
  if (!props || !data) {
    return invalid();
  }
  const columns = columnPaths(props.columns);
  const prevSlots = previousPinnedSlots(props.pinnedTop);
  const prepared =
    value === undefined ? undefined : prepareSetting(value, columns, data, prevSlots, document);
  if (value !== undefined && !prepared) {
    return invalid();
  }
  for (const { column } of columns) {
    delete column.pinnedTop;
  }
  for (const slot of prevSlots) {
    if (slot !== 'main') {
      delete data[slot];
    }
  }
  delete props.pinnedTop;
  if (prepared) {
    for (const { column, binding } of prepared.cells) {
      column.pinnedTop = JSON.parse(JSON.stringify(binding)) as Record<string, unknown>;
    }
    writePinnedSetting(prepared.setting, props, data);
  }
  document.schemaVersion = versionPolicy.current;
  return projectCanvasDraft(document);
}
