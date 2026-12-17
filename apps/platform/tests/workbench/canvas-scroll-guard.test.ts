import { describe, expect, it, vi } from 'vitest';
import {
  findHorizontalScroller,
  installCanvasScrollGuard,
  isPointOnScrollbar,
} from '../../src/lib/workbench/canvas-scroll-guard';

function createMockElement(opts: {
  clientWidth: number;
  scrollWidth: number;
  clientHeight?: number;
  offsetHeight?: number;
  offsetWidth?: number;
  overflowX?: string;
  classes?: string[];
  parent?: HTMLElement | null;
  rect?: { left: number; top: number; right: number; bottom: number };
}): {
  el: HTMLElement & { dispatch: (type: string, event: Record<string, unknown>) => void };
  setChild: (c: unknown) => void;
} {
  const listeners = new Map<string, Array<{ fn: EventListener; capture: boolean }>>();
  const classSet = new Set(opts.classes ?? []);
  const el = {
    clientWidth: opts.clientWidth,
    scrollWidth: opts.scrollWidth,
    clientHeight: opts.clientHeight ?? 200,
    offsetHeight: opts.offsetHeight ?? opts.clientHeight ?? 200,
    offsetWidth: opts.offsetWidth ?? opts.clientWidth,
    scrollLeft: 0,
    parentElement: opts.parent ?? null,
    classList: { contains: (cls: string): boolean => classSet.has(cls) },
    ownerDocument: {
      defaultView: {
        getComputedStyle: (): { overflowX: string } => ({ overflowX: opts.overflowX ?? 'auto' }),
      },
    },
    getBoundingClientRect: (): { left: number; top: number; right: number; bottom: number } =>
      opts.rect ?? {
        left: 0,
        top: 0,
        right: opts.offsetWidth ?? opts.clientWidth,
        bottom: opts.offsetHeight ?? 200,
      },
    contains: (node: unknown): boolean => node === el || node === childRef.current,
    querySelector: (): unknown => childRef.current,
    addEventListener: (
      type: string,
      fn: EventListener,
      options?: boolean | AddEventListenerOptions,
    ): void => {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      const list = listeners.get(type) ?? [];
      list.push({ fn, capture });
      listeners.set(type, list);
    },
    removeEventListener: (
      type: string,
      fn: EventListener,
      options?: boolean | AddEventListenerOptions,
    ): void => {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((item): boolean => item.fn !== fn || item.capture !== capture),
      );
    },
    dispatch: (type: string, event: Record<string, unknown>): void => {
      for (const item of listeners.get(type) ?? []) {
        item.fn(event as unknown as Event);
      }
    },
  };
  const childRef: { current: unknown } = { current: null };
  return {
    el: el as unknown as HTMLElement & {
      dispatch: (type: string, event: Record<string, unknown>) => void;
    },
    setChild: (c: unknown): void => {
      childRef.current = c;
    },
  };
}

describe('canvas-scroll-guard', (): void => {
  it('detects scrollbar track hit coordinates accurately', (): void => {
    const { el } = createMockElement({
      clientWidth: 400,
      scrollWidth: 1000,
      clientHeight: 200,
      offsetHeight: 214,
      offsetWidth: 400,
      rect: { left: 100, top: 50, right: 500, bottom: 264 },
    });
    expect(isPointOnScrollbar(el, 220, 258)).toBe(true);
    expect(isPointOnScrollbar(el, 220, 150)).toBe(false);
  });

  interface HorizontalScrollFixture {
    boundary: ReturnType<typeof createMockElement>;
    cell: ReturnType<typeof createMockElement>;
    tableScroll: ReturnType<typeof createMockElement>;
    restore: () => void;
  }

  function setupHorizontalScrollFixture(): HorizontalScrollFixture {
    const FakeElement = function (): void {} as unknown as typeof Element;
    const prevElement = globalThis.Element;
    const prevHTMLElement = globalThis.HTMLElement;
    (globalThis as unknown as { Element: unknown }).Element = FakeElement;
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeElement;
    const boundary = createMockElement({
      clientWidth: 600,
      scrollWidth: 600,
      overflowX: 'hidden',
    });
    const cell = createMockElement({
      clientWidth: 560,
      scrollWidth: 560,
      overflowX: 'visible',
      classes: ['authoring-cell'],
      parent: boundary.el,
    });
    const tableScroll = createMockElement({
      clientWidth: 520,
      scrollWidth: 1400,
      clientHeight: 300,
      offsetHeight: 314,
      overflowX: 'auto',
      parent: cell.el,
      rect: { left: 20, top: 40, right: 540, bottom: 354 },
    });
    Object.setPrototypeOf(boundary.el, FakeElement.prototype);
    Object.setPrototypeOf(cell.el, FakeElement.prototype);
    Object.setPrototypeOf(tableScroll.el, FakeElement.prototype);
    boundary.setChild(tableScroll.el);
    cell.setChild(tableScroll.el);
    return {
      boundary,
      cell,
      tableScroll,
      restore: (): void => {
        (globalThis as unknown as { Element: unknown }).Element = prevElement;
        (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevHTMLElement;
      },
    };
  }

  it('routes Shift+Wheel to horizontal scroll, blocks boundary overscroll, and guards scrollbar clicks', (): void => {
    const { boundary, cell, tableScroll, restore } = setupHorizontalScrollFixture();
    try {
      expect(findHorizontalScroller(tableScroll.el, boundary.el)).toBe(tableScroll.el);

      const dispose = installCanvasScrollGuard(boundary.el);

      // 1. Shift+Wheel converts vertical deltaY into table horizontal scrollLeft
      const shiftPrevent = vi.fn();
      boundary.el.dispatch('wheel', {
        target: tableScroll.el,
        shiftKey: true,
        deltaX: 0,
        deltaY: 120,
        preventDefault: shiftPrevent,
      });
      expect(tableScroll.el.scrollLeft).toBe(120);
      expect(shiftPrevent).toHaveBeenCalledTimes(1);

      // 2. Horizontal wheel at left edge prevents overscroll chaining
      tableScroll.el.scrollLeft = 0;
      const edgePrevent = vi.fn();
      boundary.el.dispatch('wheel', {
        target: tableScroll.el,
        shiftKey: false,
        deltaX: -40,
        deltaY: 0,
        preventDefault: edgePrevent,
      });
      expect(edgePrevent).toHaveBeenCalledTimes(1);

      // 3. Horizontal wheel inside scroll range lets browser scroll natively
      tableScroll.el.scrollLeft = 100;
      const midPrevent = vi.fn();
      boundary.el.dispatch('wheel', {
        target: tableScroll.el,
        shiftKey: false,
        deltaX: 40,
        deltaY: 0,
        preventDefault: midPrevent,
      });
      expect(midPrevent).not.toHaveBeenCalled();

      // 4. Click on scrollbar gutter stops propagation before authoring selection
      const stopProp = vi.fn();
      boundary.el.dispatch('click', {
        target: tableScroll.el,
        clientX: 200,
        clientY: 348,
        stopPropagation: stopProp,
      });
      expect(stopProp).toHaveBeenCalledTimes(1);

      // 5. Focused authoring-cell ArrowRight scrolls inner table
      const keyPrevent = vi.fn();
      boundary.setChild(cell.el);
      boundary.el.dispatch('keydown', {
        target: cell.el,
        key: 'ArrowRight',
        preventDefault: keyPrevent,
      });
      expect(tableScroll.el.scrollLeft).toBe(196);
      expect(keyPrevent).toHaveBeenCalledTimes(1);

      dispose();
    } finally {
      restore();
    }
  });
});

describe('画布中的表格滚动边界', (): void => {
  it('纵向滚动条只命中视口内的轨道', (): void => {
    const { el } = createMockElement({ clientWidth: 400, scrollWidth: 800, offsetWidth: 416 });
    expect(isPointOnScrollbar(el, 408, 50)).toBe(true);
    expect(isPointOnScrollbar(el, 408, -1)).toBe(false);
    expect(isPointOnScrollbar(el, 408, 201)).toBe(false);
    expect(isPointOnScrollbar(el, 417, 50)).toBe(false);
    expect(isPointOnScrollbar(el, 399, 50)).toBe(false);
  });

  it('只拦截表格横向越界和当前组件的左右键，保留普通点选及垂直滚动', (): void => {
    class FakeElement {}
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLElement', FakeElement);
    const root = createMockElement({ clientWidth: 400, scrollWidth: 400 });
    const cell = createMockElement({
      clientWidth: 400,
      scrollWidth: 400,
      parent: root.el,
      classes: ['authoring-cell'],
    });
    const table = createMockElement({
      clientWidth: 400,
      scrollWidth: 800,
      parent: cell.el,
      overflowX: 'scroll',
    });
    const inner = createMockElement({
      clientWidth: 350,
      scrollWidth: 700,
      parent: table.el,
      overflowX: 'hidden',
    });
    for (const { el } of [root, cell, table, inner]) {
      Object.setPrototypeOf(el, FakeElement.prototype);
    }
    const dispose = installCanvasScrollGuard(root.el);
    try {
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      expect(findHorizontalScroller(null, root.el)).toBeNull();
      expect(findHorizontalScroller(inner.el, root.el)).toBe(table.el);
      table.el.scrollLeft = 400;
      root.el.dispatch('wheel', { target: cell.el, deltaX: 40, deltaY: 0, preventDefault });
      root.el.dispatch('wheel', { target: inner.el, deltaX: 10, deltaY: 40, preventDefault });
      expect(preventDefault).not.toHaveBeenCalled();
      root.el.dispatch('wheel', { target: inner.el, deltaX: 40, deltaY: 0, preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();

      for (const target of [null, root.el, cell.el, table.el]) {
        root.setChild(target);
        root.el.dispatch('click', { target, clientX: 100, clientY: 100, stopPropagation });
      }
      expect(stopPropagation).not.toHaveBeenCalled();

      const left = { key: 'ArrowLeft', preventDefault };
      for (const target of [null, table.el, cell.el]) {
        root.el.dispatch('keydown', { ...left, target });
      }
      root.setChild(cell.el);
      root.el.dispatch('keydown', { ...left, target: cell.el });
      cell.setChild(inner.el);
      root.el.dispatch('keydown', { ...left, target: cell.el });
      cell.setChild(table.el);
      root.el.dispatch('keydown', { target: cell.el, key: 'ArrowDown', preventDefault });
      expect(table.el.scrollLeft).toBe(400);
      expect(preventDefault).toHaveBeenCalledOnce();
      root.el.dispatch('keydown', { ...left, target: cell.el });
      expect(table.el.scrollLeft).toBe(304);
      expect(preventDefault).toHaveBeenCalledTimes(2);
    } finally {
      dispose();
      vi.unstubAllGlobals();
    }
  });
});
