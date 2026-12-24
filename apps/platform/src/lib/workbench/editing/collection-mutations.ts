import {
  findComponent,
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './document-edit';

export interface KeyValueItemPatch {
  label?: string;
  field?: string;
  unit?: string;
}

export interface CategoryBreakdownColumnPatch {
  label?: string;
  field?: string;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cloneDocument(draft: CanvasAuthoringDraft): Record<string, unknown> {
  return JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
}

function isValidIndex(index: number, length: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < length;
}

function isValidMove(fromIndex: number, toIndex: number, length: number): boolean {
  return isValidIndex(fromIndex, length) && isValidIndex(toIndex, length) && fromIndex !== toIndex;
}

function reorderInPlace(list: unknown[], fromIndex: number, toIndex: number): void {
  const [moved] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
}

function applyFieldBindingPatch(target: Record<string, unknown>, field: string): string | null {
  const trimmed = field.trim();
  if (!trimmed) {
    return '绑定字段不能为空，未修改页面。';
  }
  const existing = asObject(target.field);
  target.field = existing ? { ...existing, field: trimmed } : trimmed;
  return null;
}

function resolveArrayProps(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  allowedTypes: readonly string[],
  arrayKey: string,
  mismatchMessage: string,
):
  | { ok: true; next: Record<string, unknown>; list: unknown[] }
  | { ok: false; message: string } {
  const next = cloneDocument(draft);
  const component = findComponent(next, locator);
  const props = asObject(component?.props);
  const list = props?.[arrayKey];
  if (!component || !allowedTypes.includes(component.type) || !Array.isArray(list)) {
    return { ok: false, message: mismatchMessage };
  }
  return { ok: true, next, list };
}

function moveCollectionItem(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  allowedTypes: readonly string[],
  arrayKey: string,
  fromIndex: number,
  toIndex: number,
  mismatchMessage: string,
): DocumentEditResult {
  const resolved = resolveArrayProps(draft, locator, allowedTypes, arrayKey, mismatchMessage);
  if (!resolved.ok) {
    return resolved;
  }
  if (!isValidMove(fromIndex, toIndex, resolved.list.length)) {
    return { ok: true, draft };
  }
  reorderInPlace(resolved.list, fromIndex, toIndex);
  return projectCanvasDraft(resolved.next);
}

/** 调整柱状图或折线图的数据系列顺序，不扰动数据源与其他属性。 */
export function moveChartSeries(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  fromIndex: number,
  toIndex: number,
): DocumentEditResult {
  return moveCollectionItem(
    draft,
    locator,
    ['barChart', 'lineChart'],
    'series',
    fromIndex,
    toIndex,
    '目标不是有效柱状图或折线图，未调整系列顺序。',
  );
}

/** 删除柱状图或折线图中的单个系列，严格守住协议 `.min(1)` 约束。 */
export function deleteChartSeries(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  index: number,
): DocumentEditResult {
  const resolved = resolveArrayProps(
    draft,
    locator,
    ['barChart', 'lineChart'],
    'series',
    '目标不是有效柱状图或折线图，未删除系列。',
  );
  if (!resolved.ok) {
    return resolved;
  }
  if (!isValidIndex(index, resolved.list.length)) {
    return { ok: false, message: '未找到指定图表系列，未修改页面。' };
  }
  if (resolved.list.length <= 1) {
    return { ok: false, message: '图表至少保留一个数据系列，无法删除最后一项。' };
  }
  resolved.list.splice(index, 1);
  return projectCanvasDraft(resolved.next);
}

/** 调整指标卡主指标行或次指标行顺序。 */
export function moveMetricRow(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  rowsKey: 'rows' | 'secondaryRows',
  fromIndex: number,
  toIndex: number,
): DocumentEditResult {
  if (rowsKey !== 'rows' && rowsKey !== 'secondaryRows') {
    return { ok: false, message: '不支持的指标行分组，未调整顺序。' };
  }
  return moveCollectionItem(
    draft,
    locator,
    ['metricCard'],
    rowsKey,
    fromIndex,
    toIndex,
    '目标不是有效指标卡或缺少对应指标行，未调整顺序。',
  );
}

/** 调整键值对面板（信息面板）条目顺序。 */
export function moveKeyValueItem(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  fromIndex: number,
  toIndex: number,
): DocumentEditResult {
  return moveCollectionItem(
    draft,
    locator,
    ['keyValuePanel'],
    'items',
    fromIndex,
    toIndex,
    '目标不是有效信息面板，未调整条目顺序。',
  );
}

/** 原子编辑键值对面板单个条目的标签、绑定字段与单位，保留图标及对象级格式属性。 */
export function editKeyValueItem(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  index: number,
  patch: KeyValueItemPatch,
): DocumentEditResult {
  const resolved = resolveArrayProps(
    draft,
    locator,
    ['keyValuePanel'],
    'items',
    '目标不是有效信息面板，未修改条目。',
  );
  if (!resolved.ok) {
    return resolved;
  }
  const item = isValidIndex(index, resolved.list.length) ? asObject(resolved.list[index]) : null;
  if (!item) {
    return { ok: false, message: '未找到指定信息面板条目，未修改页面。' };
  }
  if (patch.label !== undefined) {
    const trimmed = patch.label.trim();
    if (!trimmed) {
      return { ok: false, message: '条目标题不能为空，未修改页面。' };
    }
    item.label = trimmed;
  }
  if (patch.field !== undefined) {
    const fieldError = applyFieldBindingPatch(item, patch.field);
    if (fieldError) {
      return { ok: false, message: fieldError };
    }
  }
  if (patch.unit !== undefined) {
    const trimmedUnit = patch.unit.trim();
    if (!trimmedUnit) {
      delete item.unit;
    } else {
      item.unit = trimmedUnit;
    }
  }
  return projectCanvasDraft(resolved.next);
}

/** 调整分类明细卡度量列顺序。 */
export function moveCategoryBreakdownColumn(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  fromIndex: number,
  toIndex: number,
): DocumentEditResult {
  return moveCollectionItem(
    draft,
    locator,
    ['categoryBreakdown'],
    'columns',
    fromIndex,
    toIndex,
    '目标不是有效分类明细卡，未调整列顺序。',
  );
}

/** 原子编辑分类明细卡单个度量列的列头与绑定字段，保留对象级格式属性。 */
export function editCategoryBreakdownColumn(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  index: number,
  patch: CategoryBreakdownColumnPatch,
): DocumentEditResult {
  const resolved = resolveArrayProps(
    draft,
    locator,
    ['categoryBreakdown'],
    'columns',
    '目标不是有效分类明细卡，未修改列配置。',
  );
  if (!resolved.ok) {
    return resolved;
  }
  const col = isValidIndex(index, resolved.list.length) ? asObject(resolved.list[index]) : null;
  if (!col) {
    return { ok: false, message: '未找到指定分类明细列，未修改页面。' };
  }
  if (patch.label !== undefined) {
    const trimmed = patch.label.trim();
    if (!trimmed) {
      return { ok: false, message: '列标题不能为空，未修改页面。' };
    }
    col.label = trimmed;
  }
  if (patch.field !== undefined) {
    const fieldError = applyFieldBindingPatch(col, patch.field);
    if (fieldError) {
      return { ok: false, message: fieldError };
    }
  }
  return projectCanvasDraft(resolved.next);
}
