import {
  ownEntry,
  restoreCellFallbacks,
  staticFieldBinding,
  resolveField,
  type ResolvedField,
  type DataSnapshot,
  type FieldBinding,
  type ResolvedFieldDefinition,
  type Row,
  type ValueFormat,
  type FieldValue,
} from '@metriccanvas/page/internal';

import type { DisplayDictionaries } from './formatting/display-dictionary';

export type ReadyDataSnapshot = Extract<DataSnapshot, { status: 'ready' }>;

/** 统一运行时已解析的数据槽：数据快照与其数据源字段契约保持同槽交付。 */
export interface ComponentDataSlot {
  /** Screen-only incomplete columns; never supplied to computation or export. */
  progress?: { pendingFields: readonly string[] };
  /** Original source state, preserved before the rendering projection erases empty/error. */
  sourceStatus?: DataSnapshot['status'];
  diagnostics?: { componentId?: string; sourceId?: string; snapshot: DataSnapshot };
  snapshot: ReadyDataSnapshot;
  fields: Record<string, ResolvedFieldDefinition>;
  /** Host-supplied named display dictionaries for `{ type: "dictionary", id }` formats. */
  displayDictionaries?: DisplayDictionaries;
}

export type MainDataSlots = { main: ComponentDataSlot };
export type MetricDataSlots = MainDataSlots & {
  compare?: ComponentDataSlot;
  target?: ComponentDataSlot;
};
export type NamedDataSlots = Record<string, ComponentDataSlot | undefined>;

export interface SemanticHtmlFieldPresentation {
  source: string;
  format: ValueFormat | undefined;
  visual: 'signed' | undefined;
}

/**
 * 把显式支持 semanticHtml/detail 的组件字段收敛成安全渲染组件入参。
 * 本函数不解析内容，也不格式化数值；两项职责仍由 SemanticHtml Module 持有。
 */
export function semanticHtmlFieldPresentation(
  resolved: ResolvedField,
  value: FieldValue | undefined,
  visual?: 'signed',
): SemanticHtmlFieldPresentation | undefined {
  if (
    resolved.definition?.type !== 'semanticHtml' ||
    resolved.definition.role !== 'detail' ||
    typeof value !== 'string'
  ) {
    return undefined;
  }
  return {
    source: value,
    format: resolved.format,
    visual,
  };
}

export function fieldValue(
  binding: FieldBinding,
  data: NamedDataSlots,
  rowIndex = 0,
): FieldValue | undefined {
  const resolved = resolveField(binding, data);
  return ownEntry(resolvedRow(binding, data, rowIndex), resolved.field);
}

/** 返回数据槽行集并确保标量降级原文（cellFallbacks）已绑定到行对象。 */
export function slotRows(slot: ComponentDataSlot | undefined): Row[] {
  if (!slot) {
    return [];
  }
  restoreCellFallbacks(slot.snapshot.rows, slot.snapshot.cellFallbacks);
  return slot.snapshot.rows;
}

function resolvedRow(
  binding: FieldBinding,
  data: NamedDataSlots,
  rowIndex: number,
): Row | undefined {
  binding = staticFieldBinding(binding);
  const resolved = resolveField(binding, data);
  const rows = slotRows(ownEntry(data, resolved.data));
  const match = typeof binding === 'string' ? undefined : binding.match;
  const selectedIndex =
    match !== undefined
      ? rows.findIndex((row): boolean => ownEntry(row, match.field) === match.equals)
      : rowIndex;
  return selectedIndex < 0 ? undefined : rows[selectedIndex];
}

/** 返回字段绑定实际命中的数据行，供值级交互携带行上下文。 */
export function fieldRow(
  binding: FieldBinding,
  data: NamedDataSlots,
  rowIndex = 0,
): Row | undefined {
  binding = staticFieldBinding(binding);
  return resolvedRow(binding, data, rowIndex);
}

export function fieldLabel(binding: FieldBinding, data: NamedDataSlots): string {
  const resolved = resolveField(binding, data);
  return resolved.definition?.label ?? resolved.field;
}

export { resolveField, type ResolvedField } from '@metriccanvas/page/internal';
