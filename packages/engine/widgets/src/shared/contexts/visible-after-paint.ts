/** Wait for actual visibility and a completed paint before allowing idle prefetch. */
export function visibleAfterPaint(
  node: HTMLElement,
  notify?: (isVisible: boolean) => void,
): { update: (nextCallback?: (isVisible: boolean) => void) => void; destroy: () => void } {
  let callback = notify;
  let visible = false;
  let disposed = false;
  let frame: number | undefined;
  let observer: IntersectionObserver | undefined;
  function cancelFrame(): void {
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
    }
    frame = undefined;
  }
  function visibility(next: boolean): void {
    if (next === visible || disposed || !callback) {
      return;
    }
    visible = next;
    cancelFrame();
    if (!next) {
      callback?.(false);
      return;
    }
    frame = requestAnimationFrame((): void => {
      frame = requestAnimationFrame((): void => {
        frame = undefined;
        if (visible && !disposed) {
          callback?.(true);
        }
      });
    });
  }
  function connect(): void {
    if (observer != null || !callback) {
      return;
    }
    observer = new IntersectionObserver((entries): void =>
      visibility(entries.some((entry): boolean => entry.isIntersecting)),
    );
    observer.observe(node);
  }
  connect();
  return {
    update(nextCallback?: (isVisible: boolean) => void): void {
      if (callback === nextCallback) {
        return;
      }
      callback?.(false);
      callback = nextCallback;
      cancelFrame();
      observer?.disconnect();
      observer = undefined;
      visible = false;
      connect();
    },
    destroy(): void {
      disposed = true;
      cancelFrame();
      observer?.disconnect();
      callback?.(false);
    },
  };
}
