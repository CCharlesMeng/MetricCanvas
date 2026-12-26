/** Anchors are used only for geometry. The inspector never writes to the canvas. */
export function anchor(surface: HTMLElement, id: string): HTMLElement | undefined {
  const nodes = surface.querySelectorAll<HTMLElement>(`[data-component-id="${CSS.escape(id)}"]`);
  return Array.from(nodes).find((node): boolean => node.getClientRects().length > 0);
}

export function watchBox(node: HTMLElement, surface: HTMLElement, frame: HTMLElement): () => void {
  const position = (): void => {
    const rect = node.getBoundingClientRect();
    const clip = surface.getBoundingClientRect();
    const x = Math.max(0, rect.left, clip.left);
    const y = Math.max(0, rect.top, clip.top);
    const width = Math.min(innerWidth, rect.right, clip.right) - x;
    const height = Math.min(innerHeight, rect.bottom, clip.bottom) - y;
    frame.hidden = width <= 0 || height <= 0;
    Object.assign(frame.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  };
  const resize = new ResizeObserver(position);
  resize.observe(node);
  resize.observe(surface);
  document.addEventListener('scroll', position, true);
  window.addEventListener('resize', position);
  position();
  return (): void => {
    resize.disconnect();
    document.removeEventListener('scroll', position, true);
    window.removeEventListener('resize', position);
  };
}

export function followPointer(
  root: HTMLElement,
  attr: 'componentId' | 'link',
  set: (id?: string) => void,
): () => void {
  const update = (event: Event): void => {
    for (const node of event.composedPath()) {
      if (node === root) {
        break;
      }
      if (node instanceof HTMLElement && node.dataset[attr]) {
        set(node.dataset[attr]);
        return;
      }
    }
    set();
  };
  const clear = (): void => set();
  // Removing a focused element synchronously fires focusout during a Svelte update.
  const blur = (): void =>
    queueMicrotask((): void => {
      if (root.isConnected && !root.matches(':focus-within')) {
        clear();
      }
    });
  root.addEventListener('pointerover', update);
  root.addEventListener('focusin', update);
  root.addEventListener('pointerleave', clear);
  root.addEventListener('focusout', blur);
  return (): void => {
    root.removeEventListener('pointerover', update);
    root.removeEventListener('focusin', update);
    root.removeEventListener('pointerleave', clear);
    root.removeEventListener('focusout', blur);
  };
}

/** Native popovers stack by open order. Re-stack only our panel when a canvas tool opens later. */
export function keepAboveTools(
  surface: HTMLElement,
  panel: HTMLElement,
  list: HTMLElement,
): () => void {
  const bringForward = (event: Event): void => {
    const tool = event.target;
    if (
      !(tool instanceof HTMLElement) ||
      !tool.matches('[popover="manual"]:is([role="group"],[role="presentation"]):popover-open') ||
      !panel.matches(':popover-open')
    ) {
      return;
    }
    const focus = panel.querySelector<HTMLElement>(':focus');
    const offset = list.scrollTop;
    panel.hidePopover();
    panel.showPopover();
    list.scrollTop = offset;
    focus?.focus({ preventScroll: true });
  };
  surface.addEventListener('toggle', bringForward, true);
  return (): void => surface.removeEventListener('toggle', bringForward, true);
}
