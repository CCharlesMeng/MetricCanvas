/**
 * 声明式有序集合钻取骨架的纯辅助逻辑（ADR-0134）。
 * 统一约束首末边界、分组边界（如顶栏筛选区与内容区）、最小保留项数与移动后的选中项追踪。
 */
export interface CollectionItemSummary {
  key: string;
  title: string;
  meta?: string;
  badge?: string;
  canReorder?: boolean;
  groupStart?: number;
  groupEnd?: number;
}

function isValidIndex(index: number, total: number): boolean {
  return index >= 0 && index < total;
}

function clampIndex(index: number, total: number): number {
  return Math.max(0, Math.min(total - 1, index));
}

function shiftSelectedIndex(selectedIndex: number, fromIndex: number, toIndex: number): number {
  if (selectedIndex === fromIndex) {
    return toIndex;
  }
  if (selectedIndex > fromIndex && selectedIndex <= toIndex) {
    return selectedIndex - 1;
  }
  if (selectedIndex >= toIndex && selectedIndex < fromIndex) {
    return selectedIndex + 1;
  }
  return selectedIndex;
}

export function canMoveCollectionItem(
  item: CollectionItemSummary,
  index: number,
  total: number,
  delta: -1 | 1,
): boolean {
  if (item.canReorder === false || total <= 1 || !isValidIndex(index, total)) {
    return false;
  }
  const start = item.groupStart === undefined ? 0 : Math.max(0, item.groupStart);
  const end = item.groupEnd === undefined ? total : Math.min(total, item.groupEnd);
  if (index < start || index >= end) {
    return false;
  }
  const target = index + delta;
  return target >= start && target < end;
}

export function canDeleteCollectionItem(total: number, minItems = 0): boolean {
  const floor = Math.max(0, minItems);
  return total > floor;
}

export function clampSelectionAfterMove(
  selectedIndex: number | null,
  fromIndex: number,
  toIndex: number,
  total: number,
): number | null {
  if (selectedIndex === null || total <= 0) {
    return null;
  }
  if (!isValidIndex(fromIndex, total) || !isValidIndex(toIndex, total) || fromIndex === toIndex) {
    return clampIndex(selectedIndex, total);
  }
  const shifted = shiftSelectedIndex(selectedIndex, fromIndex, toIndex);
  return clampIndex(shifted, total);
}

export function findCollectionItemIndex(
  items: readonly CollectionItemSummary[],
  activeKey: string | null | undefined,
): number {
  if (!activeKey) {
    return -1;
  }
  return items.findIndex((item): boolean => item.key === activeKey);
}
