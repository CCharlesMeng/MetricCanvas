import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createScrollStabilizer,
  findScrollTargetElement,
} from '../../src/surface/scroll-stabilizer';

interface MockResizeObserverInstance {
  observed: Set<unknown>;
  trigger: () => void;
}

class FakeElement {
  readonly nodeType = 1;
  dataset: Record<string, string> = {};
  tabIndex = 0;
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  attrs = new Map<string, string>();
  style = { overflowY: 'visible', position: 'static', top: 'auto' };
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  focus = vi.fn();
  scrollIntoView = vi.fn();
  private listeners = new Map<string, Set<EventListener>>();
  private rectFn: () => { top: number; bottom: number; height: number } = (): {
    top: number;
    bottom: number;
    height: number;
  } => ({
    top: 0,
    bottom: 0,
    height: 0,
  });

  constructor(public textContent = '') {}

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  setRect(fn: () => { top: number; bottom: number; height: number }): void {
    this.rectFn = fn;
  }

  getBoundingClientRect(): DOMRect {
    const { top, bottom, height } = this.rectFn();
    return {
      top,
      bottom,
      height,
      left: 0,
      right: 800,
      width: 800,
      x: 0,
      y: top,
      toJSON: (): {} => ({}),
    } as DOMRect;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  closest(selector: string): FakeElement | null {
    if (selector !== '[hidden]') {
      return null;
    }
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.attrs.has('hidden')) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  getRootNode(): unknown {
    return this;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const parts = selector.split(',').map((s): string => s.trim());
    const matches = (el: FakeElement): boolean =>
      parts.some((part): boolean => {
        if (part === '[data-component-id]') {
          return el.dataset.componentId !== undefined;
        }
        if (part === '[data-component]') {
          return el.dataset.component !== undefined;
        }
        if (part === '[data-section-id]') {
          return el.dataset.sectionId !== undefined;
        }
        if (part === '[aria-busy="true"]') {
          return el.getAttribute('aria-busy') === 'true';
        }
        if (part === '[data-leading-header-section]') {
          return el.attrs.has('data-leading-header-section');
        }
        if (part === '[data-component-type="iocHeader"]') {
          return el.dataset.componentType === 'iocHeader';
        }
        return false;
      });
    const walk = (node: FakeElement): void => {
      for (const child of node.children) {
        if (matches(child)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  addEventListener(type: string, handler: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(handler);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, handler: EventListener): void {
    this.listeners.get(type)?.delete(handler);
  }

  dispatchEvent(event: Event): boolean {
    for (const handler of this.listeners.get(event.type) ?? []) {
      handler(event);
    }
    return true;
  }
}

function makeScrollContainer(options: { clientHeight: number; scrollHeight: number }): {
  scroller: FakeElement;
  calls: Array<{ top: number; behavior: ScrollBehavior | undefined }>;
} {
  const scroller = new FakeElement();
  scroller.style.overflowY = 'auto';
  scroller.clientHeight = options.clientHeight;
  scroller.scrollHeight = options.scrollHeight;
  scroller.setRect((): { top: number; bottom: number; height: number } => ({
    top: 0,
    bottom: options.clientHeight,
    height: options.clientHeight,
  }));
  const calls: Array<{ top: number; behavior: ScrollBehavior | undefined }> = [];
  (scroller as unknown as { scrollTo: (arg: ScrollToOptions) => void }).scrollTo = (arg): void => {
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTop = Math.min(maxScroll, Math.max(0, arg.top ?? 0));
    calls.push({ top: scroller.scrollTop, behavior: arg.behavior });
  };
  return { scroller, calls };
}

describe('surface/scroll-stabilizer', (): void => {
  const resizeInstances: MockResizeObserverInstance[] = [];
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalGetComputedStyle = globalThis.getComputedStyle;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;

  beforeEach((): void => {
    vi.useFakeTimers();
    resizeInstances.length = 0;

    class MockResizeObserver {
      readonly observed = new Set<unknown>();
      constructor(callback: ResizeObserverCallback) {
        resizeInstances.push({
          observed: this.observed,
          trigger: (): void => callback([], this as unknown as ResizeObserver),
        });
      }
      observe(el: unknown): void {
        this.observed.add(el);
      }
      unobserve(el: unknown): void {
        this.observed.delete(el);
      }
      disconnect(): void {
        this.observed.clear();
      }
    }

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    globalThis.getComputedStyle = ((el: unknown): CSSStyleDeclaration =>
      (el as FakeElement).style as CSSStyleDeclaration) as typeof getComputedStyle;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback): number =>
      setTimeout(
        (): void => cb(Date.now()),
        0,
      ) as unknown as number) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number): void =>
      clearTimeout(id as unknown as ReturnType<typeof setTimeout>)) as typeof cancelAnimationFrame;
  });

  afterEach((): void => {
    vi.useRealTimers();
    globalThis.ResizeObserver = originalResizeObserver;
    globalThis.getComputedStyle = originalGetComputedStyle;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
  });

  it('finds exact nested component inside active tab panel instead of outer tabContainer', (): void => {
    const root = new FakeElement();
    const section = new FakeElement();
    section.dataset.sectionId = 'detail-sec';
    const tabsHost = new FakeElement('tabs-host');
    tabsHost.dataset.component = 'detail-sec/detail-tabs';
    tabsHost.dataset.componentId = 'detail-tabs';

    const hiddenPanel = new FakeElement();
    hiddenPanel.setAttribute('hidden', '');
    const hiddenDup = new FakeElement('hidden-duplicate');
    hiddenDup.dataset.componentId = 'table-2';
    hiddenPanel.append(hiddenDup);

    const activePanel = new FakeElement();
    const table1 = new FakeElement('first-table');
    table1.dataset.componentId = 'table-1';
    const table2 = new FakeElement('second-table');
    table2.dataset.componentId = 'table-2';
    activePanel.append(table1, table2);

    tabsHost.append(hiddenPanel, activePanel);
    section.append(tabsHost);
    root.append(section);

    const resolved = findScrollTargetElement(root as unknown as HTMLElement, {
      kind: 'component',
      sectionId: 'detail-sec',
      hostComponentId: 'detail-tabs',
      componentId: 'table-2',
      tabTarget: { componentId: 'detail-tabs', tabId: 'tab-2' },
      ambiguous: false,
    });
    expect(resolved?.textContent).toBe('second-table');
    expect(resolved?.dataset.componentId).toBe('table-2');
  });

  it('re-aligns to second table when sibling table grows and unlocks maxScroll during async render', (): void => {
    const { scroller, calls } = makeScrollContainer({ scrollHeight: 1100, clientHeight: 600 });
    const root = new FakeElement();
    const panel = new FakeElement();
    const table1 = new FakeElement('table-1');
    table1.setAttribute('aria-busy', 'true');
    const table2 = new FakeElement('table-2');
    table2.dataset.componentId = 'table-2';
    table2.setAttribute('aria-busy', 'true');

    let table2DocTop = 620;
    table2.setRect((): { top: number; bottom: number; height: number } => ({
      top: table2DocTop - scroller.scrollTop,
      bottom: table2DocTop - scroller.scrollTop + 300,
      height: 300,
    }));

    panel.append(table1, table2);
    root.append(panel);
    scroller.append(root);

    const stabilizer = createScrollStabilizer({ settleMs: 300, maxDurationMs: 3000 });
    stabilizer.scrollTo(
      (): HTMLElement => table2 as unknown as HTMLElement,
      root as unknown as HTMLElement,
      {
        smooth: true,
      },
    );

    // 1. Initial scroll is clamped to maxScroll = 500 (1100 - 600).
    expect(calls).toEqual([{ top: 500, behavior: 'smooth' }]);
    // Ancestor chain (table2 -> panel -> root) is observed by ResizeObserver.
    expect(resizeInstances[0]?.observed.has(panel)).toBe(true);
    expect(resizeInstances[0]?.observed.has(table2)).toBe(true);

    // 2. Sibling table-1 renders 500px taller, pushing table-2 down to 1120 and expanding scrollHeight.
    vi.advanceTimersByTime(150);
    table2DocTop = 1120;
    scroller.scrollHeight = 2000;
    table1.setAttribute('aria-busy', 'false');
    resizeInstances[0]?.trigger();
    vi.advanceTimersByTime(16);

    expect(scroller.scrollTop).toBe(1120);
    expect(calls.at(-1)).toEqual({ top: 1120, behavior: 'auto' });

    // 3. Even past one settleMs, table-2 is still aria-busy="true", so stabilizer keeps tracking.
    vi.advanceTimersByTime(350);
    table2DocTop = 1280;
    table2.setAttribute('aria-busy', 'false');
    resizeInstances[0]?.trigger();
    vi.advanceTimersByTime(16);

    expect(scroller.scrollTop).toBe(1280);

    // 4. After busy clears and layout remains quiet for settleMs, stabilizer stops cleanly.
    vi.advanceTimersByTime(350);
    const countAfterSettle = calls.length;
    table2DocTop = 1500;
    resizeInstances[0]?.trigger();
    vi.advanceTimersByTime(50);
    expect(calls.length).toBe(countAfterSettle);
    stabilizer.cancel();
  });

  it('cancels stabilization immediately when user scrolls manually via wheel or keyboard', (): void => {
    const { scroller } = makeScrollContainer({ scrollHeight: 2400, clientHeight: 600 });
    const root = new FakeElement();
    const target = new FakeElement('table-2');
    target.dataset.componentId = 'table-2';
    let targetDocTop = 700;
    target.setRect((): { top: number; bottom: number; height: number } => ({
      top: targetDocTop - scroller.scrollTop,
      bottom: targetDocTop - scroller.scrollTop + 300,
      height: 300,
    }));
    root.append(target);
    scroller.append(root);

    const stabilizer = createScrollStabilizer({ settleMs: 400, maxDurationMs: 3000 });
    stabilizer.scrollTo(
      (): HTMLElement => target as unknown as HTMLElement,
      root as unknown as HTMLElement,
      {
        smooth: true,
      },
    );
    expect(scroller.scrollTop).toBe(700);

    scroller.dispatchEvent(new Event('wheel'));
    scroller.scrollTop = 200;

    targetDocTop = 1200;
    resizeInstances[0]?.trigger();
    vi.advanceTimersByTime(500);
    expect(scroller.scrollTop).toBe(200);
    stabilizer.cancel();
  });

  it('offsets scroll stop position below a sticky iocHeader so target heading is not obscured', (): void => {
    const { scroller } = makeScrollContainer({ scrollHeight: 2400, clientHeight: 600 });
    const root = new FakeElement();
    const stickyHeader = new FakeElement();
    stickyHeader.dataset.componentType = 'iocHeader';
    stickyHeader.style.position = 'sticky';
    stickyHeader.style.top = '0px';
    // Even before pinning (rect.top = 120 > 0), predicts pinned offset 64 + 8 = 72 on first scroll.
    stickyHeader.setRect((): { top: number; bottom: number; height: number } => ({
      top: 120,
      bottom: 184,
      height: 64,
    }));

    const target = new FakeElement('table-2');
    target.dataset.componentId = 'table-2';
    target.setRect((): { top: number; bottom: number; height: number } => ({
      top: 900 - scroller.scrollTop,
      bottom: 1200 - scroller.scrollTop,
      height: 300,
    }));

    root.append(stickyHeader, target);
    scroller.append(root);

    const stabilizer = createScrollStabilizer({ settleMs: 200, maxDurationMs: 1000 });
    stabilizer.scrollTo(
      (): HTMLElement => target as unknown as HTMLElement,
      root as unknown as HTMLElement,
      {
        smooth: false,
      },
    );

    // Sticky header height 64 + 8px breathing gap => target stops at 900 - 72 = 828.
    expect(scroller.scrollTop).toBe(828);
    stabilizer.cancel();
  });
});
