import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { attachHeaderFrame, watchHeaderVisibility } from '../../src/ioc-header/sticky-frame';

const callbacks = new Set<() => void>();

class FrameObserver {
  constructor(private readonly update: () => void) {}
  observe(): void {
    callbacks.add(this.update);
  }
  disconnect(): void {
    callbacks.delete(this.update);
  }
}

class Frame {
  visible = true;
  native = false;
  readonly attributes: Record<string, string> = {};
  readonly detail = { removeAttribute: vi.fn() };
  readonly boundary = Object.assign(new EventTarget(), {
    clientTop: 2,
    offsetHeight: 300,
    scrollTop: 50,
    getBoundingClientRect: (): Partial<DOMRect> => ({ top: 20, height: 600 }),
  });
  readonly root = { getBoundingClientRect: (): Partial<DOMRect> => ({ bottom: 400 }) };
  readonly section = {
    parentElement: this.boundary,
    dataset: this.attributes,
    hasAttribute: (): boolean => 'iocNativeSticky' in this.attributes,
    toggleAttribute: (_name: string, active: boolean): void => {
      if (active) {
        this.attributes.iocNativeSticky = '';
      } else {
        delete this.attributes.iocNativeSticky;
      }
    },
    getBoundingClientRect: (): Partial<DOMRect> => ({ top: 24, bottom: 64 }),
  };
  readonly anchor = {
    parentElement: this.boundary,
    ownerDocument: { defaultView: new EventTarget() },
    isConnected: true,
    closest: (selector: string): object | undefined => {
      if (selector === '.runtime-view') {
        return this.root;
      }
      if (this.native && selector === '[data-ioc-dedicated-header]') {
        return this.section;
      }
      return undefined;
    },
    getClientRects: (): object[] => (this.visible ? [{}] : []),
    getBoundingClientRect: (): Partial<DOMRect> => ({ top: -36, height: 80 }),
  };
  readonly content = {
    dataset: {} as Record<string, string>,
    style: {
      top: '',
      removeProperty(): void {
        this.top = '';
      },
    },
    querySelectorAll: (): Array<Frame['detail']> => [this.detail],
  };

  attach(): () => void {
    vi.stubGlobal(
      'getComputedStyle',
      (node: object): Partial<CSSStyleDeclaration> =>
        node === this.boundary ? { overflowY: 'auto' } : { height: '40px' },
    );
    return attachHeaderFrame(
      this.anchor as unknown as HTMLElement,
      this.content as unknown as HTMLElement,
    );
  }
}

beforeEach((): void => {
  vi.stubGlobal('ResizeObserver', FrameObserver);
  vi.stubGlobal('MutationObserver', FrameObserver);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach((): void => {
  callbacks.clear();
  vi.unstubAllGlobals();
});

it('converts displacement to local pixels and closes menus when the mounted group becomes hidden', (): void => {
  const frame = new Frame();
  const stop = frame.attach();
  expect(frame.content.style.top).toBe('30px');
  expect(frame.content.dataset.iocFloating).toBe('true');
  frame.visible = false;
  frame.boundary.dispatchEvent(new Event('scroll'));
  expect(frame.content.style.top).toBe('');
  expect(frame.content.dataset.iocFloating).toBeUndefined();
  expect(frame.detail.removeAttribute).toHaveBeenCalledWith('open');
  stop();
  frame.visible = true;
  frame.boundary.dispatchEvent(new Event('scroll'));
  expect(frame.content.style.top).toBe('');
  expect(callbacks.size).toBe(0);
});

it('lets a dedicated section own sticky positioning and clears the marker on detach', (): void => {
  const frame = new Frame();
  frame.native = true;
  const stop = frame.attach();
  expect(frame.attributes.iocNativeSticky).toBe('');
  expect(frame.content.style.top).toBe('');
  expect(frame.content.dataset.iocFloating).toBe('true');
  frame.boundary.scrollTop = 0;
  frame.boundary.dispatchEvent(new Event('scroll'));
  expect(frame.content.dataset.iocFloating).toBeUndefined();
  stop();
  expect(frame.attributes.iocNativeSticky).toBeUndefined();
});

it('mirrors mounted visibility and disconnects before the group can reappear', (): void => {
  const frame = new Frame();
  const changed = vi.fn();
  const stop = watchHeaderVisibility(frame.anchor as unknown as HTMLElement, changed);
  frame.visible = false;
  for (const update of callbacks) {
    update();
  }
  stop();
  frame.visible = true;
  for (const update of callbacks) {
    update();
  }
  expect(changed.mock.calls).toEqual([[true], [false]]);
});
