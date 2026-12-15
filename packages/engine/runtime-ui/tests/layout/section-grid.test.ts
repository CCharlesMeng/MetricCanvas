import { afterEach, describe, expect, it, vi } from 'vitest';
import { sectionGridColumnCount, sectionGridTemplate } from '../../src/section-layout/section-grid';
import { publishRowAlignment } from '../../../widgets/src';
import { alignRowTracks, installRowAlignment } from '../../src/section-layout/row-alignment';
import {
  expandTableRow,
  restoreTableRow,
  resolveExpandedTableCell,
  tableExpandCell,
  resolveExpandedTableKey,
} from '../../src/section-layout/table-expand-layout';

describe('内容分区列轨', (): void => {
  it('缺省保持 12 条等权列', (): void => {
    expect(sectionGridColumnCount()).toBe(12);
    expect(sectionGridTemplate()).toBe('repeat(12, minmax(0, 1fr))');
  });

  it('把受控整数权重编译成运行时列轨', (): void => {
    expect(sectionGridColumnCount([29, 29, 22])).toBe(3);
    expect(sectionGridTemplate([29, 29, 22])).toBe(
      'minmax(0, 29fr) minmax(0, 29fr) minmax(0, 22fr)',
    );
  });
});

describe('表格同行放大状态保持', (): void => {
  it('原表格仍可见时保持原组件标识', (): void => {
    const expandable = new Set(['overview/office-table']);

    expect(resolveExpandedTableKey('overview/office-table', expandable, expandable)).toBe(
      'overview/office-table',
    );
  });

  it('原表格被唯一新出现的条件表格替换时承接放大状态', (): void => {
    expect(
      resolveExpandedTableKey(
        'overview/global-table',
        new Set(['overview/china-table']),
        new Set(['overview/global-table']),
      ),
    ).toBe('overview/china-table');
  });

  it('原表格消失后不会把原本已存在的其他表格错误放大', (): void => {
    expect(
      resolveExpandedTableKey(
        'overview/table-a',
        new Set(['overview/table-b']),
        new Set(['overview/table-a', 'overview/table-b']),
      ),
    ).toBeUndefined();
  });
});

class Cell {
  readonly attributes = new Set<string>();
  readonly anchor = {} as HTMLElement;
  readonly apply = vi.fn();
  readonly classList = {
    contains: (value: string): boolean => value === 'backdrop-cell' && this.backdrop,
  };
  readonly dataset = {
    componentType: 'metricCard',
    componentVariant: 'compact',
    component: 'first',
  };
  parentElement?: Grid;
  backdrop = false;
  hidden = false;
  constructor(
    public left: number,
    public top: number,
  ) {}
  getClientRects(): object[] {
    return this.hidden ? [] : [{}];
  }
  getBoundingClientRect(): Partial<DOMRect> {
    return { left: this.left, top: this.top };
  }
  contains(node: HTMLElement): boolean {
    return node === this.anchor;
  }
  setAttribute(key: string): void {
    this.attributes.add(key);
  }
  removeAttribute(key: string): void {
    this.attributes.delete(key);
  }
  element(): HTMLElement {
    return this as unknown as HTMLElement;
  }
  publish(heights: number[]): void {
    const handle = publishRowAlignment({
      anchor: this.anchor,
      measure: (): number[] => heights,
      apply: this.apply,
    });
    afterRelease.push(handle.release);
  }
}

class Grid {
  constructor(readonly children: Cell[]) {
    for (const child of children) {
      child.parentElement = this;
    }
  }
  querySelectorAll(): Cell[] {
    return this.children;
  }
  contains(node: HTMLElement): boolean {
    return this.children.some((child): boolean => child.contains(node));
  }
  getBoundingClientRect(): Partial<DOMRect> {
    return { width: 400 };
  }
  element(): HTMLElement {
    return this as unknown as HTMLElement;
  }
}

const afterRelease: Array<() => void> = [];
afterEach((): void => {
  for (const release of afterRelease.splice(0)) {
    release();
  }
  vi.unstubAllGlobals();
});

it('aligns natural track maxima only for peers in the same grid, row and variant and resets when stacked', (): void => {
  const left = new Cell(0, 10);
  const right = new Cell(200, 12);
  const next = new Cell(200, 80);
  const other = new Cell(300, 10);
  const outside = new Cell(400, 10);
  other.dataset.componentVariant = 'wide';
  const grid = new Grid([right, left, next, other]).element();
  right.publish([30, 10, 40]);
  left.publish([20, 35]);
  next.publish([80]);
  other.publish([90]);
  outside.publish([100]);
  alignRowTracks(grid);
  expect(left.apply.mock.calls).toEqual([[[]], [[30, 35]]]);
  expect(right.apply.mock.calls).toEqual([[[]], [[30, 35, 40]]]);
  expect(next.apply).toHaveBeenCalledExactlyOnceWith([]);
  expect(other.apply).toHaveBeenCalledExactlyOnceWith([]);
  expect(outside.apply).not.toHaveBeenCalled();
  right.left = 0;
  alignRowTracks(grid);
  expect(left.apply).toHaveBeenLastCalledWith([]);
  expect(right.apply).toHaveBeenLastCalledWith([]);
});

it('cancels queued alignment on detach and ignores late font readiness and resize signals', async (): Promise<void> => {
  const cell = new Cell(0, 0);
  cell.publish([30]);
  const grid = new Grid([cell]).element();
  const view = new EventTarget();
  const request = vi.fn().mockReturnValue(7);
  const cancel = vi.fn();
  const disconnect = vi.fn();
  class Observer {
    observe = vi.fn();
    disconnect = disconnect;
  }
  vi.stubGlobal('window', view);
  vi.stubGlobal('document', { fonts: { ready: Promise.resolve() } });
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('MutationObserver', Observer);
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const release = installRowAlignment(grid);
  view.dispatchEvent(new Event('resize'));
  expect(request).toHaveBeenCalledTimes(2);
  expect(cancel).toHaveBeenCalledWith(7);
  release();
  view.dispatchEvent(new Event('resize'));
  await Promise.resolve();
  expect(request).toHaveBeenCalledTimes(2);
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(cell.apply).toHaveBeenCalledExactlyOnceWith([]);
});

it('expands only visible same-row peers, restores all markers and resolves a replacement in this grid', (): void => {
  vi.stubGlobal('HTMLElement', Cell);
  const table = new Cell(0, 20);
  const peer = new Cell(100, 22);
  const backdrop = new Cell(0, 20);
  const below = new Cell(0, 70);
  const hidden = new Cell(200, 20);
  hidden.hidden = true;
  backdrop.backdrop = true;
  peer.dataset.component = 'replacement';
  const grid = new Grid([table, peer, below, hidden, backdrop]).element();
  const anchor = { closest: (): Cell => table } as unknown as HTMLElement;
  expect(tableExpandCell(grid, anchor)).toBe(table);
  expect(tableExpandCell(new Grid([]).element(), anchor)).toBeUndefined();
  const expanded = expandTableRow(table.element());
  expect(expanded.peers).toEqual([peer]);
  expect(table.attributes.has('data-table-expanded')).toBe(true);
  expect(peer.attributes.has('data-table-expansion-peer')).toBe(true);
  restoreTableRow(expanded);
  expect(table.attributes.size + peer.attributes.size).toBe(0);
  const previous = new Set(['first']);
  expect(resolveExpandedTableCell(grid, table.element(), previous, previous)).toBe(table);
  expect(resolveExpandedTableCell(grid, table.element(), new Set(['replacement']), previous)).toBe(
    peer,
  );
  expect(resolveExpandedTableCell(grid, table.element(), new Set(), previous)).toBeUndefined();
});

it('restores an expanded cell even if its grid detached before the click', (): void => {
  const table = new Cell(0, 20);
  const expanded = expandTableRow(table.element());
  expect(expanded.peers).toEqual([]);
  expect(table.attributes.has('data-table-expanded')).toBe(true);
  restoreTableRow(expanded);
  expect(table.attributes.size).toBe(0);
});
