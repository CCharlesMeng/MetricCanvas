import { measureTableViewport, reconcileResizeTargets } from './table-viewport';

function measureTableGeometry(
  root: HTMLElement,
  table: HTMLTableElement,
  scroll: HTMLElement,
  resize: ResizeObserver,
  observed: Set<Element>,
): void {
  root.style.setProperty('--table-viewport-width', `${scroll.clientWidth}px`);
  let top = 0;
  const rows = table.querySelectorAll<HTMLTableRowElement>(':scope > thead > tr');
  for (const row of rows) {
    row.style.setProperty('--table-header-top', `${top}px`);
    top += row.getBoundingClientRect().height;
  }
  const widths = Array.from(
    table.querySelectorAll(':scope > colgroup > col'),
    (col): number => col.getBoundingClientRect().width,
  );
  const headers = Array.from(table.querySelectorAll<HTMLElement>(':scope > thead > tr > th.fixed'));
  const offsets = new Map<number, { side: 'left' | 'right'; offset: number; boundary: boolean }>();
  for (const side of ['left', 'right'] as const) {
    const indexes = headers
      .filter((cell): boolean => cell.style[side] !== '')
      .map((cell): number => Number(cell.dataset.columnIndex))
      .sort((a, b): number => a - b);
    if (side === 'right') {
      indexes.reverse();
    }
    let offset = 0;
    for (const [position, index] of indexes.entries()) {
      offsets.set(index, { side, offset, boundary: position === indexes.length - 1 });
      offset += widths[index] ?? 0;
    }
  }
  for (const cell of table.querySelectorAll<HTMLElement>(
    ':scope > :is(thead,tbody) > tr > .fixed[data-column-index]',
  )) {
    const fixed = offsets.get(Number(cell.dataset.columnIndex));
    if (!fixed) {
      continue;
    }
    cell.style.setProperty(`--table-sticky-${fixed.side}`, `${fixed.offset}px`);
    cell.classList.toggle('fixed-left-boundary', fixed.side === 'left' && fixed.boundary);
    cell.classList.toggle('fixed-right-boundary', fixed.side === 'right' && fixed.boundary);
  }
  // A narrow viewport cannot contain both pinned banks. Keep every column
  // reachable with ordinary inner scrolling until there is room to pin them.
  const pinnedWidth = [...offsets.keys()].reduce(
    (total, index): number => total + (widths[index] ?? 0),
    0,
  );
  root.classList.toggle('fixed-overflow', pinnedWidth >= scroll.clientWidth && pinnedWidth > 0);
  root.classList.toggle('scrolled-left', scroll.scrollLeft > 1);
  root.classList.toggle(
    'scrolled-right',
    scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 1,
  );
  const bodyRows = measureTableViewport(root, table, scroll);
  const targets = new Set<Element>([
    root,
    table,
    ...rows,
    ...bodyRows,
    ...table.querySelectorAll(':scope > thead > tr > th'),
  ]);
  reconcileResizeTargets(resize, observed, targets);
}

function clearTableGeometry(root: HTMLElement, table: HTMLTableElement): void {
  root.classList.remove('scrolled-left', 'scrolled-right', 'fixed-overflow');
  root.style.removeProperty('--table-viewport-width');
  root.style.removeProperty('--table-viewport-max-height');
  for (const cell of table.querySelectorAll<HTMLElement>(
    ':scope > :is(thead,tbody) > tr > .fixed[data-column-index]',
  )) {
    cell.style.removeProperty('--table-sticky-left');
    cell.style.removeProperty('--table-sticky-right');
    cell.classList.remove('fixed-left-boundary', 'fixed-right-boundary');
  }
  for (const row of rowsOf(table)) {
    row.style.removeProperty('--table-header-top');
  }
}

/** Presentation-only geometry. Query/view state remains owned by the runtime. */
export function tableGeometry(
  root: HTMLElement,
  enabled: boolean,
): { update: (enabled: boolean) => void; destroy: () => void } {
  let dispose: (() => void) | undefined;

  function start(active: boolean): void {
    dispose?.();
    dispose = undefined;
    if (!active) {
      return;
    }
    const targetTable = root.querySelector('table');
    const targetScroll = root.querySelector<HTMLElement>('.scroll');
    if (!targetTable || !targetScroll) {
      return;
    }
    const table = targetTable;
    const scroll = targetScroll;
    const view = root.ownerDocument.defaultView;
    if (!view) {
      throw new TypeError('Table geometry requires a document window.');
    }
    const win = view;
    let frame: number | undefined;
    const observed = new Set<Element>();
    const resize = new ResizeObserver(schedule);

    function measure(): void {
      frame = undefined;
      measureTableGeometry(root, table, scroll, resize, observed);
    }
    function schedule(): void {
      if (frame === undefined) {
        frame = win.requestAnimationFrame(measure);
      }
    }
    const mutation = new MutationObserver(schedule);
    mutation.observe(table, { childList: true, characterData: true, subtree: true });
    scroll.addEventListener('scroll', schedule, { passive: true });
    schedule();
    dispose = (): void => {
      resize.disconnect();
      mutation.disconnect();
      scroll.removeEventListener('scroll', schedule);
      if (frame !== undefined) {
        win.cancelAnimationFrame(frame);
      }
      clearTableGeometry(root, table);
    };
  }
  start(enabled);
  return { update: start, destroy: (): void => dispose?.() };
}

function rowsOf(table: Element): NodeListOf<HTMLElement> {
  return table.querySelectorAll<HTMLElement>(':scope > thead > tr');
}
