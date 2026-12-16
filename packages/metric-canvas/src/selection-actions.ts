interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function rectsOverlap(a: RectBox, b: RectBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function collectVisibleBounds(ancestors: readonly HTMLElement[], view: Window): RectBox {
  const visible: RectBox = { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight };
  for (const node of ancestors) {
    const style = view.getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    if (/auto|scroll|hidden|clip/.test(style.overflowX)) {
      visible.left = Math.max(visible.left, rect.left + node.clientLeft);
      visible.right = Math.min(visible.right, rect.left + node.clientLeft + node.clientWidth);
    }
    if (/auto|scroll|hidden|clip/.test(style.overflowY)) {
      visible.top = Math.max(visible.top, rect.top + node.clientTop);
      visible.bottom = Math.min(visible.bottom, rect.top + node.clientTop + node.clientHeight);
    }
  }
  return visible;
}

function isTargetVisible(cell: DOMRect, visible: RectBox): boolean {
  return !(
    visible.right <= visible.left ||
    visible.bottom <= visible.top ||
    cell.bottom <= visible.top ||
    cell.top >= visible.bottom ||
    cell.right <= visible.left ||
    cell.left >= visible.right
  );
}

function overlapsOpenPopup(target: HTMLElement, actions: HTMLElement, candidate: RectBox): boolean {
  const popups = target.querySelectorAll<HTMLElement>(
    ':popover-open, details[open] > .overflow-panel',
  );
  for (const popup of popups) {
    if (popup === actions || actions.contains(popup)) {
      continue;
    }
    const rect = popup.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      continue;
    }
    if (rectsOverlap(candidate, rect)) {
      return true;
    }
  }
  return false;
}

function hideIfOpen(actions: HTMLElement): void {
  if (actions.matches(':popover-open')) {
    actions.hidePopover();
  }
}

/**
 * Keep a selection's top-layer actions right-aligned outside its target cell,
 * flipping strictly top <-> bottom when top space is tight, and yielding when
 * an open dropdown/popover inside the target overlaps the action bar.
 */
export function observeSelectionActions(target: HTMLElement, actions: HTMLElement): () => void {
  const owner = target.ownerDocument.defaultView;
  if (!owner) {
    throw new TypeError('Selection actions require a target document with a window');
  }
  const view = owner;
  let frame: number | undefined;
  let disposed = false;
  const ancestors: HTMLElement[] = [];
  for (let node = target.parentElement; node; node = node.parentElement) {
    ancestors.push(node);
  }

  function update(): void {
    frame = undefined;
    if (disposed || !target.isConnected || !actions.isConnected) {
      return;
    }
    const visible = collectVisibleBounds(ancestors, view);
    const cell = target.getBoundingClientRect();
    if (!isTargetVisible(cell, visible)) {
      hideIfOpen(actions);
      return;
    }
    if (!actions.matches(':popover-open')) {
      actions.showPopover();
    }
    actions.style.maxWidth = `${Math.max(0, visible.right - visible.left - 8)}px`;
    const box = actions.getBoundingClientRect();
    const above = cell.top - box.height - 6;
    const preferred = above >= visible.top ? above : cell.bottom + 6;
    const left = Math.max(
      visible.left + 4,
      Math.min(cell.right - box.width, visible.right - box.width - 4),
    );
    const top = Math.max(visible.top, Math.min(preferred, visible.bottom - box.height));
    if (
      overlapsOpenPopup(target, actions, {
        left,
        top,
        right: left + box.width,
        bottom: top + box.height,
      })
    ) {
      hideIfOpen(actions);
      return;
    }
    actions.style.left = `${left}px`;
    actions.style.top = `${top}px`;
    actions.style.visibility = 'visible';
  }

  function schedule(): void {
    if (!disposed && frame === undefined) {
      frame = view.requestAnimationFrame(update);
    }
  }

  const observer = new ResizeObserver(schedule);
  try {
    for (const node of [target, actions, ...ancestors]) {
      observer.observe(node);
    }
    view.addEventListener('scroll', schedule, true);
    view.addEventListener('resize', schedule);
    target.addEventListener('toggle', schedule, true);
    target.addEventListener('click', schedule);
    schedule();
  } catch (error) {
    release();
    throw error;
  }

  return (): void => {
    release();
    if (actions.isConnected) {
      hideIfOpen(actions);
    }
  };

  function release(): void {
    disposed = true;
    observer.disconnect();
    view.removeEventListener('scroll', schedule, true);
    view.removeEventListener('resize', schedule);
    target.removeEventListener('toggle', schedule, true);
    target.removeEventListener('click', schedule);
    if (frame !== undefined) {
      view.cancelAnimationFrame(frame);
    }
  }
}
