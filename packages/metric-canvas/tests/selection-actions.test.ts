import { afterEach, expect, it, vi } from 'vitest';
import { observeSelectionActions } from '../src/selection-actions';

afterEach((): void => {
  vi.unstubAllGlobals();
});

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

function box(left: number, top: number, width: number, height: number): Box {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  };
}

class FrameView extends EventTarget {
  readonly innerWidth = 600;
  readonly innerHeight = 400;
  readonly pending = new Map<number, FrameRequestCallback>();
  private id = 0;

  requestAnimationFrame(callback: FrameRequestCallback): number {
    this.pending.set(++this.id, callback);
    return this.id;
  }

  cancelAnimationFrame(id: number): void {
    this.pending.delete(id);
  }

  flush(): void {
    const callbacks = [...this.pending.values()];
    this.pending.clear();
    for (const callback of callbacks) {
      callback(0);
    }
  }

  getComputedStyle(): Partial<CSSStyleDeclaration> {
    return { overflowX: 'hidden', overflowY: 'auto' };
  }
}

class Selection {
  readonly view = new FrameView();
  readonly disconnect = vi.fn();
  readonly actions = {
    isConnected: true,
    style: {} as Partial<CSSStyleDeclaration>,
    matches: (): boolean => this.open,
    showPopover: (): void => {
      this.open = true;
    },
    hidePopover: (): void => {
      this.open = false;
    },
    contains: (node: unknown): boolean => node === this.child,
    getBoundingClientRect: (): Box => box(0, 0, 80, 30),
  };
  readonly child = { getBoundingClientRect: (): Box => box(0, 0, 600, 400) };
  readonly popups: Array<{ getBoundingClientRect: () => Box }> = [];
  cell = box(220, 170, 100, 50);
  open = false;
  readonly target = Object.assign(new EventTarget(), {
    isConnected: true,
    ownerDocument: { defaultView: this.view },
    parentElement: {
      clientLeft: 2,
      clientTop: 2,
      clientWidth: 300,
      clientHeight: 240,
      getBoundingClientRect: (): Box => box(98, 78, 304, 244),
    },
    getBoundingClientRect: (): Box => this.cell,
    querySelectorAll: (): Selection['popups'] => this.popups,
  });

  observe(): () => void {
    const disconnect = this.disconnect;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = disconnect;
      },
    );
    return observeSelectionActions(
      this.target as unknown as HTMLElement,
      this.actions as unknown as HTMLElement,
    );
  }
}

it('rejects a missing window before observing either element', (): void => {
  const target = { ownerDocument: { defaultView: null } } as unknown as HTMLElement;
  const actions = {} as HTMLElement;
  const observe = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = observe;
    },
  );
  expect((): (() => void) => observeSelectionActions(target, actions)).toThrow(TypeError);
  expect(observe).not.toHaveBeenCalled();
});

it('disconnects partially observed selection targets on registration failure', (): void => {
  const state = new Selection();
  const observe = vi
    .fn()
    .mockImplementationOnce((): void => {})
    .mockImplementationOnce((): never => {
      throw new Error('actions observation rejected');
    });
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = observe;
      disconnect = disconnect;
    },
  );
  const subscribe = vi.spyOn(state.view, 'addEventListener');
  const start = (): (() => void) =>
    observeSelectionActions(
      state.target as unknown as HTMLElement,
      state.actions as unknown as HTMLElement,
    );
  expect(start).toThrow('actions observation rejected');
  expect(observe).toHaveBeenCalledTimes(2);
  expect(disconnect).toHaveBeenCalledOnce();
  expect(subscribe).not.toHaveBeenCalled();
});

it('aligns above the cell, flips below the clipped top edge and hides outside the scrollport', (): void => {
  const selection = new Selection();
  const stop = selection.observe();
  try {
    selection.view.flush();
    expect(selection.actions.style).toMatchObject({
      left: '240px',
      top: '134px',
      maxWidth: '292px',
    });
    expect(selection.open).toBe(true);
    selection.cell = box(84, 90, 70, 50);
    selection.view.dispatchEvent(new Event('scroll'));
    selection.view.flush();
    expect(selection.actions.style).toMatchObject({ left: '104px', top: '146px' });
    selection.cell = box(400, 100, 100, 50);
    selection.view.dispatchEvent(new Event('resize'));
    selection.view.flush();
    expect(selection.open).toBe(false);
  } finally {
    stop();
  }
});

it('yields only to an overlapping external popup and resumes when it closes', (): void => {
  const selection = new Selection();
  selection.popups.push(
    selection.actions,
    selection.child,
    { getBoundingClientRect: (): Box => box(240, 134, 0, 30) },
    { getBoundingClientRect: (): Box => box(320, 134, 20, 20) },
  );
  const stop = selection.observe();
  try {
    selection.view.flush();
    expect(selection.open).toBe(true);
    selection.popups.push({ getBoundingClientRect: (): Box => box(319, 134, 20, 20) });
    selection.target.dispatchEvent(new Event('toggle'));
    selection.view.flush();
    expect(selection.open).toBe(false);
    selection.popups.pop();
    selection.target.dispatchEvent(new Event('click'));
    selection.view.flush();
    expect(selection.open).toBe(true);
  } finally {
    stop();
  }
});

it('coalesces and cancels a pending frame even when the browser returns id zero', (): void => {
  const selection = new Selection();
  const { view } = selection;
  vi.spyOn(view, 'requestAnimationFrame').mockImplementation((callback): number => {
    view.pending.set(0, callback);
    return 0;
  });
  const stop = selection.observe();
  view.dispatchEvent(new Event('resize'));
  expect(view.requestAnimationFrame).toHaveBeenCalledOnce();
  stop();
  expect(view.pending.size).toBe(0);
});

it('coalesces geometry changes and prevents queued frames reopening disposed actions', (): void => {
  const selection = new Selection();
  const stop = selection.observe();
  selection.view.flush();
  expect(selection.open).toBe(true);
  selection.view.dispatchEvent(new Event('resize'));
  selection.target.dispatchEvent(new Event('click'));
  expect(selection.view.pending.size).toBe(1);
  const [queued] = selection.view.pending.values();
  stop();
  expect(selection.disconnect).toHaveBeenCalledOnce();
  expect(selection.open).toBe(false);
  expect(selection.view.pending.size).toBe(0);
  queued(0);
  selection.target.dispatchEvent(new Event('click'));
  selection.view.dispatchEvent(new Event('resize'));
  expect(selection.view.pending.size).toBe(0);
  expect(selection.open).toBe(false);
});
