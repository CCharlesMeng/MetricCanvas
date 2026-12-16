import type { DialogueAdapter, DialogueMountContext } from './port';

/** 容器内部生命周期：卸载早于异步 mount 完成时，仍须释放迟到的挂载。 */
export function attachDialogue(
  adapter: DialogueAdapter,
  element: HTMLElement,
  onError: (cause: unknown) => void,
  context?: DialogueMountContext,
): () => void {
  let disposed = false;
  let destroy: (() => void) | undefined;
  void (async (): Promise<void> => {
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
    }
  })();
  return (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    destroy?.();
  };
}
