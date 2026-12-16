export interface ExpandedTableRow {
  cell: HTMLElement;
  peers: HTMLElement[];
}

export function tableExpandCell(
  grid: HTMLElement | null,
  anchor: HTMLElement,
): HTMLElement | undefined {
  const cell = anchor.closest<HTMLElement>('[data-component-type="table"]');
  return grid != null && cell?.parentElement === grid ? cell : undefined;
}

function findGridComponentCell(grid: HTMLElement, componentKey: string): HTMLElement | undefined {
  return Array.from(grid.children).find(
    (item): item is HTMLElement =>
      item instanceof HTMLElement && item.dataset.component === componentKey,
  );
}

export function resolveExpandedTableKey(
  currentKey: string,
  expandableKeys: ReadonlySet<string>,
  previousExpandableKeys: ReadonlySet<string>,
): string | undefined {
  if (expandableKeys.has(currentKey)) {
    return currentKey;
  }
  const replacementKeys = [...expandableKeys].filter((key): boolean => !previousExpandableKeys.has(key));
  return replacementKeys.length === 1 ? replacementKeys[0] : undefined;
}

export function resolveExpandedTableCell(
  grid: HTMLElement,
  currentCell: HTMLElement,
  expandableKeys: ReadonlySet<string>,
  previousExpandableKeys: ReadonlySet<string>,
): HTMLElement | undefined {
  const currentKey = currentCell.dataset.component ?? '';
  const targetKey = resolveExpandedTableKey(currentKey, expandableKeys, previousExpandableKeys);
  if (!targetKey) {
    return undefined;
  }
  return targetKey === currentKey && currentCell.parentElement === grid
    ? currentCell
    : findGridComponentCell(grid, targetKey);
}

export function expandTableRow(cell: HTMLElement): ExpandedTableRow {
  const top = cell.getBoundingClientRect().top;
  const peers = Array.from(cell.parentElement?.children ?? []).filter(
    (item): item is HTMLElement =>
      item instanceof HTMLElement &&
      item !== cell &&
      !item.classList.contains('backdrop-cell') &&
      item.getClientRects().length > 0 &&
      Math.abs(item.getBoundingClientRect().top - top) <= 2,
  );
  cell.setAttribute('data-table-expanded', '');
  for (const peer of peers) {
    peer.setAttribute('data-table-expansion-peer', '');
  }
  return { cell, peers };
}

export function restoreTableRow({ cell, peers }: ExpandedTableRow): void {
  cell.removeAttribute('data-table-expanded');
  for (const peer of peers) {
    peer.removeAttribute('data-table-expansion-peer');
  }
}
