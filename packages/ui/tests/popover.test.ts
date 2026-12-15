import { afterEach, expect, it, vi } from 'vitest';
import { detailsPopover } from '../src/shared/details-popover';
import { movePopoverFocus, observePopover, popoverPosition } from '../src/shared/popover';
import { createSearchInput } from '../src/shared/search-input';

afterEach((): void => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('rejects a missing details panel before observing or listening', (): void => {
  const listen = vi.fn();
  const observe = vi.fn();
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe = observe;
    },
  );
  const details = {
    ownerDocument: { defaultView: { HTMLElement: class {} } },
    querySelector: (): { nextElementSibling: null } => ({ nextElementSibling: null }),
    addEventListener: listen,
  } as unknown as HTMLDetailsElement;
  expect((): ReturnType<typeof detailsPopover> => detailsPopover(details)).toThrow(TypeError);
  expect(listen).not.toHaveBeenCalled();
  expect(observe).not.toHaveBeenCalled();
});

it('limits a menu to the available side, preserving the scroll position while measuring it', (): void => {
  const style = { maxHeight: '', removeProperty: vi.fn() };
  const panel = {
    scrollTop: 42,
    style,
    getBoundingClientRect(): Partial<DOMRect> {
      this.scrollTop = 0;
      return { width: 200, height: Number.parseFloat(style.maxHeight) || 300 };
    },
  };
  const anchor = {
    ownerDocument: { defaultView: { innerWidth: 400, innerHeight: 300 } },
    getBoundingClientRect: (): Partial<DOMRect> => ({
      top: 220,
      bottom: 250,
      left: 330,
      right: 370,
      width: 40,
    }),
  };
  const result = popoverPosition(anchor as unknown as HTMLElement, panel as unknown as HTMLElement);
  expect(result).toEqual({ left: 192, top: 8, width: 40, visible: true });
  expect(style.maxHeight).toBe('208px');
  expect(panel.scrollTop).toBe(42);
});

it.each([
  [45, 105, true],
  [-80, 105, false],
  [400, 105, false],
  [45, 20, false],
  [45, 500, false],
] as const)(
  'respects a shifted visual viewport for anchor (%i, %i)',
  (left, top, visible): void => {
    const visualViewport = { width: 300, height: 360, offsetLeft: 40, offsetTop: 90 };
    const anchor = {
      ownerDocument: { defaultView: { visualViewport } },
      getBoundingClientRect: (): Partial<DOMRect> => ({
        left,
        right: left + 50,
        width: 50,
        top,
        bottom: top + 20,
      }),
    };
    const panel = {
      style: { removeProperty: vi.fn() },
      getBoundingClientRect: (): Partial<DOMRect> => ({ width: 0, height: 40 }),
    };
    const result = popoverPosition(
      anchor as unknown as HTMLElement,
      panel as unknown as HTMLElement,
    );
    expect(result.visible).toBe(visible);
    if (visible) {
      expect(result).toMatchObject({ left: 48, top: 129, width: 50 });
    }
  },
);

it('rejects an owner without a window before installing a document listener', (): void => {
  const addEventListener = vi.fn();
  const anchor = {
    ownerDocument: { defaultView: null, addEventListener },
  } as unknown as HTMLElement;
  expect((): (() => void) => observePopover(anchor, vi.fn())).toThrow(TypeError);
  expect(addEventListener).not.toHaveBeenCalled();
});

it('releases partial observations when the panel cannot be observed', (): void => {
  const view = new EventTarget();
  const doc = Object.assign(new EventTarget(), { defaultView: view });
  const anchor = { ownerDocument: doc } as unknown as HTMLElement;
  const panel = { ownerDocument: doc } as unknown as HTMLElement;
  const disconnect = vi.fn();
  const place = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect = disconnect;
      observe(node: HTMLElement): void {
        if (node === panel) {
          throw new Error('panel observation rejected');
        }
      }
    },
  );
  expect((): (() => void) => observePopover(anchor, place, panel)).toThrow(
    'panel observation rejected',
  );
  view.dispatchEvent(new Event('resize'));
  expect(place).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalledOnce();
});

it('repositions for outer scrolling and viewport changes, then releases every listener', (): void => {
  const visualViewport = new EventTarget();
  const view = Object.assign(new EventTarget(), { visualViewport });
  // Node ignores the boolean capture flag on removal. Model the document's
  // capture phase so nested scroll targets and listener identity stay testable.
  const captured = new Set<(event: Pick<Event, 'target'>) => void>();
  const doc = {
    defaultView: view,
    addEventListener(
      type: string,
      listener: (event: Pick<Event, 'target'>) => void,
      capture: boolean,
    ): void {
      if (type === 'scroll' && capture) {
        captured.add(listener);
      }
    },
    removeEventListener(
      type: string,
      listener: (event: Pick<Event, 'target'>) => void,
      capture: boolean,
    ): void {
      if (type === 'scroll' && capture) {
        captured.delete(listener);
      }
    },
  };
  const anchor = { ownerDocument: doc } as unknown as HTMLElement;
  const child = new EventTarget();
  const panel = {
    contains: (node: EventTarget): boolean => node === child,
  } as unknown as HTMLElement;
  const place = vi.fn();
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal('Node', EventTarget);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = observe;
      disconnect = disconnect;
    },
  );
  const stop = observePopover(anchor, place, panel);
  expect(observe.mock.calls).toEqual([[anchor], [panel]]);
  for (const listener of captured) {
    listener({ target: child });
  }
  expect(place).not.toHaveBeenCalled();
  function notify(): void {
    for (const listener of captured) {
      listener({ target: view });
    }
    view.dispatchEvent(new Event('resize'));
    visualViewport.dispatchEvent(new Event('resize'));
    visualViewport.dispatchEvent(new Event('scroll'));
  }
  notify();
  expect(place).toHaveBeenCalledTimes(4);
  stop();
  notify();
  expect(place).toHaveBeenCalledTimes(4);
  expect(disconnect).toHaveBeenCalledOnce();
});

it.each([
  ['Home', 1, 0],
  ['End', 0, 1],
  ['ArrowDown', 1, 0],
  ['ArrowUp', 0, 1],
] as const)(
  'moves %s focus among enabled buttons and wraps at the edges',
  (key, current, next): void => {
    const buttons = [{ focus: vi.fn() }, { focus: vi.fn() }];
    const disabled = { focus: vi.fn() };
    const querySelectorAll = (selector: string): typeof buttons =>
      selector.includes(':disabled') ? buttons : [buttons[0], disabled, buttons[1]];
    const event = { key, target: buttons[current], preventDefault: vi.fn() };
    expect(
      movePopoverFocus(
        event as unknown as KeyboardEvent,
        { querySelectorAll } as unknown as HTMLElement,
      ),
    ).toBe(true);
    expect(disabled.focus).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(buttons[next].focus).toHaveBeenCalledOnce();
    expect(buttons[current].focus).not.toHaveBeenCalled();
  },
);

it('leaves ordinary keys to the host but consumes movement in an empty menu', (): void => {
  const panel = { querySelectorAll: (): never[] => [] } as unknown as HTMLElement;
  const event = { key: 'Tab', preventDefault: vi.fn() };
  expect(movePopoverFocus(event as unknown as KeyboardEvent, panel)).toBe(false);
  expect(event.preventDefault).not.toHaveBeenCalled();
  event.key = 'ArrowDown';
  expect(movePopoverFocus(event as unknown as KeyboardEvent, panel)).toBe(true);
  expect(event.preventDefault).toHaveBeenCalledOnce();
});

it('commits only the latest complete composition and restores the applied search when closing', (): void => {
  vi.useFakeTimers();
  const popup = new EventTarget();
  const input = Object.assign(new EventTarget(), { value: 'a', closest: (): EventTarget => popup });
  const draft = vi.fn();
  const commit = vi.fn();
  const search = createSearchInput(commit, draft, (): string => '已应用');
  const binding = search.attach(input as unknown as HTMLInputElement);
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('compositionstart'));
  input.value = 'zh';
  input.dispatchEvent(new Event('input'));
  vi.advanceTimersByTime(300);
  expect(commit).not.toHaveBeenCalled();
  input.value = '中';
  input.dispatchEvent(new Event('compositionend'));
  input.value = '中国';
  input.dispatchEvent(new Event('input'));
  vi.advanceTimersByTime(299);
  expect(commit).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(commit).toHaveBeenCalledExactlyOnceWith('中国');
  expect(draft.mock.calls).toEqual([['a'], ['中'], ['中国']]);
  input.value = '撤销';
  popup.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'open' }));
  expect(input.value).toBe('撤销');
  input.dispatchEvent(new Event('input'));
  popup.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'closed' }));
  expect(input.value).toBe('已应用');
  vi.runAllTimers();
  expect(commit).toHaveBeenCalledTimes(1);
  binding.destroy();
  input.value = 'detached';
  popup.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'closed' }));
  expect(input.value).toBe('detached');
});

it('cancels pending searches when disabled or detached and ignores composing input', (): void => {
  vi.useFakeTimers();
  const input = Object.assign(new EventTarget(), { value: 'term', closest: (): null => null });
  const commit = vi.fn();
  const binding = createSearchInput(commit).attach(input as unknown as HTMLInputElement);
  input.dispatchEvent(Object.assign(new Event('input'), { isComposing: true }));
  expect(vi.getTimerCount()).toBe(0);
  input.dispatchEvent(new Event('input'));
  expect(vi.getTimerCount()).toBe(1);
  binding.update(false);
  input.dispatchEvent(new Event('input'));
  expect(vi.getTimerCount()).toBe(0);
  binding.update(true);
  input.dispatchEvent(new Event('input'));
  expect(vi.getTimerCount()).toBe(1);
  binding.destroy();
  input.dispatchEvent(new Event('input'));
  vi.runAllTimers();
  expect(commit).not.toHaveBeenCalled();
});
