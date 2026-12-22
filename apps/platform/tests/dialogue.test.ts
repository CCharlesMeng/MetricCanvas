import { readFileSync } from 'node:fs';
import { type CompileResult, compile } from 'svelte/compiler';
import { type Mock, describe, expect, it, vi } from 'vitest';
import {
  DRAFT_SAVED_EVENT,
  readDraftSavedDetail,
  type DialogueAdapter,
} from '../src/lib/dialogue/port';
import { stubDialogueAdapter } from '../src/lib/dialogue/stub-adapter';
import { attachDialogue } from '../src/lib/dialogue/lifecycle';

// 仅实现 stub 使用的 DOM 接缝；不需要浏览器或真实 SDK。
function createHost(): {
  element: HTMLElement;
  children: Set<unknown>;
  placeholder: { textContent: string; setAttribute: Mock; remove: () => void };
} {
  const children = new Set<unknown>();
  const placeholder = {
    textContent: '',
    setAttribute: vi.fn(),
    remove: (): void => {
      children.delete(placeholder);
    },
  };
  const element = {
    ownerDocument: {
      createElement: vi.fn(
        (): { textContent: string; setAttribute: Mock; remove: () => void } => placeholder,
      ),
    },
    appendChild: (child: unknown): void => {
      children.add(child);
    },
  } as unknown as HTMLElement;
  return { element, children, placeholder };
}

describe('dialogue seam', (): void => {
  it('mounts a placeholder and destroys only its own node, repeatedly and independently', async (): Promise<void> => {
    const { element, children, placeholder } = createHost();
    const existing = {};
    children.add(existing);
    const other = createHost();
    const destroy = await stubDialogueAdapter.mount(element);
    const destroyOther = await stubDialogueAdapter.mount(other.element);
    expect(children.has(placeholder)).toBe(true);
    expect(placeholder.textContent).toBe('对话服务尚未接通。');
    destroy();
    destroy();
    expect([...children]).toEqual([existing]);
    expect(other.children.size).toBe(1);
    destroyOther();
    expect(other.children.size).toBe(0);
  });

  it('releases an injected adapter exactly once', async (): Promise<void> => {
    const destroy = vi.fn();
    const adapter: DialogueAdapter = { mount: vi.fn(async (): Promise<Mock> => destroy) };
    const { element } = createHost();
    const stop = attachDialogue(adapter, element, vi.fn());
    await Promise.resolve();
    expect(adapter.mount).toHaveBeenCalledWith(element);
    stop();
    stop();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys a late mount after the container was removed', async (): Promise<void> => {
    let resolveMount!: (destroy: () => void) => void;
    const pending = new Promise<() => void>((resolve): void => {
      resolveMount = resolve;
    });
    const destroy = vi.fn();
    const stop = attachDialogue(
      { mount: (): Promise<() => void> => pending },
      createHost().element,
      vi.fn(),
    );
    stop();
    resolveMount(destroy);
    await Promise.resolve();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('reports mount failure but ignores failure after disposal', async (): Promise<void> => {
    const failure = new Error('unavailable');
    const onError = vi.fn();
    const adapter: DialogueAdapter = {
      mount: async (): Promise<never> => {
        throw failure;
      },
    };
    attachDialogue(adapter, createHost().element, onError);
    await Promise.resolve();
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    onError.mockClear();
    attachDialogue(adapter, createHost().element, onError)();
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();
  });

  it('delivers an immutable exact draft reference across the event boundary', (): void => {
    const target = new EventTarget();
    const detail = { draftId: 'draft/revision-17' };
    const received = vi.fn<(detail: ReturnType<typeof readDraftSavedDetail>) => void>();
    const listener = (event: Event): ReturnType<typeof received> =>
      received(readDraftSavedDetail(event));
    target.addEventListener(DRAFT_SAVED_EVENT, listener);
    target.dispatchEvent(new CustomEvent(DRAFT_SAVED_EVENT, { detail }));
    detail.draftId = 'draft/revision-18';
    const snapshot = received.mock.calls[0]?.[0];
    expect(snapshot).toEqual({ draftId: 'draft/revision-17' });
    expect(Object.isFrozen(snapshot)).toBe(true);
    target.removeEventListener(DRAFT_SAVED_EVENT, listener);
    target.dispatchEvent(new CustomEvent(DRAFT_SAVED_EVENT, { detail }));
    expect(received).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    undefined,
    {},
    { draftId: 42 },
    { draftId: '' },
    { draftId: '  ' },
    { draftId: ' draft-1' },
    { draftId: 'draft-1', pageDocument: {} },
    { draftId: 'a'.repeat(513) },
    { draftId: 'draft\u0000-1' },
  ])('rejects an invalid draft event payload: %j', (detail): void => {
    expect(readDraftSavedDetail(new CustomEvent(DRAFT_SAVED_EVENT, { detail }))).toBeNull();
  });

  it('rejects other events and events without detail', (): void => {
    expect(
      readDraftSavedDetail(new CustomEvent('other', { detail: { draftId: 'draft-1' } })),
    ).toBeNull();
    expect(readDraftSavedDetail(new Event(DRAFT_SAVED_EVENT))).toBeNull();
  });

  it('compiles the injectable container for client and server and forwards updateContext without remounting', (): void => {
    const file = new URL('../src/lib/dialogue/PanguDialogue.svelte', import.meta.url);
    const source = readFileSync(file, 'utf8');
    expect(source).toContain('updateContext');
    expect(source).toContain('untrack');
    for (const generate of ['client', 'server'] as const) {
      expect(
        (): CompileResult => compile(source, { filename: file.pathname, generate }),
      ).not.toThrow();
    }
  });

  it('passes getPageMetadataId through DialogueMountContext and supports updateContext on DialogueAdapter', async (): Promise<void> => {
    const updateContext = vi.fn();
    const mount = vi.fn<DialogueAdapter['mount']>(async (): Promise<() => void> => (): void => {});
    const adapter: DialogueAdapter = { mount, updateContext };
    const getPageMetadataId = (): string => 'meta-42';
    const stop = attachDialogue(adapter, createHost().element, vi.fn(), { getPageMetadataId });
    await Promise.resolve();
    expect(mount).toHaveBeenCalledTimes(1);
    const passedContext = mount.mock.calls[0]?.[1];
    expect(passedContext?.getPageMetadataId?.()).toBe('meta-42');
    adapter.updateContext?.({ getPageMetadataId: (): string => 'meta-43' });
    expect(updateContext).toHaveBeenCalledTimes(1);
    stop();
  });

  it('serializes back-to-back mounts on the same container so stale cleanup cannot wipe the replacement DOM', async (): Promise<void> => {
    const order: string[] = [];
    let resolveFirst!: (cleanup: () => void) => void;
    let calls = 0;
    const adapter: DialogueAdapter = {
      mount: (): Promise<() => void> => {
        calls += 1;
        if (calls === 1) {
          order.push('mount-1');
          return new Promise<() => void>((resolve): void => {
            resolveFirst = resolve;
          });
        }
        order.push('mount-2');
        return Promise.resolve((): void => {
          order.push('cleanup-2');
        });
      },
    };
    const { element } = createHost();
    const stopFirst = attachDialogue(adapter, element, vi.fn());
    stopFirst();
    const stopSecond = attachDialogue(adapter, element, vi.fn());
    expect(order).toEqual(['mount-1']);
    resolveFirst((): void => {
      order.push('cleanup-1');
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['mount-1', 'cleanup-1', 'mount-2']);
    stopSecond();
    expect(order).toEqual(['mount-1', 'cleanup-1', 'mount-2', 'cleanup-2']);
  });
});
