import type { DialogueAdapter, DialogueMountContext } from './port';

const pendingMounts = new WeakMap<HTMLElement, Promise<void>>();

/** 容器内部生命周期：卸载早于异步 mount 完成时，仍须释放迟到的挂载；同容器重挂串行等待前次清理完成。 */
export function attachDialogue(
  adapter: DialogueAdapter,
  element: HTMLElement,
  onError: (cause: unknown) => void,
  context?: DialogueMountContext,
): () => void {
  let disposed = false;
  let destroy: (() => void) | undefined;
  const previous = pendingMounts.get(element);
  let current!: Promise<void>;
  current = (async (): Promise<void> => {
    if (previous) {
      await previous;
    }
    if (disposed) {
      return;
    }
    try {
      const cleanup = await (context ? adapter.mount(element, context) : adapter.mount(element));
      if (disposed) {
        cleanup();
      } else {
        destroy = cleanup;
      }
    } catch (cause) {
      if (!disposed) {
        onError(cause);
      }
    } finally {
      if (pendingMounts.get(element) === current) {
        pendingMounts.delete(element);
      }
    }
  })();
  pendingMounts.set(element, current);
  return (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    destroy?.();
  };
}
