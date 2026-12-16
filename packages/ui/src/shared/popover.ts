function ownerWindow(anchor: HTMLElement): Window {
  const view = anchor.ownerDocument.defaultView;
  if (!view) {
    throw new TypeError('Popover requires an owner document with a window');
  }
  return view;
}

/** Measure the CSS-limited panel, then constrain it to the chosen viewport side. */
export function popoverPosition(
  anchor: HTMLElement,
  panel: HTMLElement,
): { left: number; top: number; width: number; visible: boolean } {
  const win = ownerWindow(anchor);
  const viewport = win.visualViewport;
  const x = viewport?.offsetLeft ?? 0;
  const y = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? win.innerWidth;
  const height = viewport?.height ?? win.innerHeight;
  const scrollTop = panel.scrollTop;
  panel.style.boxSizing = 'border-box';
  panel.style.removeProperty('max-height');
  const rect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const panelWidth = Math.min(panelRect.width || rect.width, width - 16);
  const below = Math.max(0, y + height - 8 - rect.bottom - 4);
  const above = Math.max(0, rect.top - y - 8 - 4);
  const down = panelRect.height <= below || below >= above;
  const available = down ? below : above;
  panel.style.maxHeight = `${Math.min(panelRect.height, available)}px`;
  const panelHeight = panel.getBoundingClientRect().height;
  if (scrollTop && panel.scrollTop !== scrollTop) {
    panel.scrollTop = scrollTop;
  }
  return {
    left: Math.max(x + 8, Math.min(rect.left, x + width - panelWidth - 8)),
    top: down ? rect.bottom + 4 : Math.max(y + 8, rect.top - panelHeight - 4),
    width: Math.min(rect.width, width - 16),
    visible:
      rect.bottom >= y && rect.top <= y + height && rect.right >= x && rect.left <= x + width,
  };
}
export function observePopover(
  anchor: HTMLElement,
  place: () => void,
  panel?: HTMLElement,
): () => void {
  const doc = anchor.ownerDocument;
  const win = ownerWindow(anchor);
  const onscroll = (event: Event): void => {
    if (panel != null && event.target instanceof Node && panel.contains(event.target)) {
      return;
    }
    place();
  };
  const observer = new ResizeObserver(place);
  try {
    observer.observe(anchor);
    if (panel) {
      observer.observe(panel);
    }
    doc.addEventListener('scroll', onscroll, true);
    win.addEventListener('resize', place);
    win.visualViewport?.addEventListener('resize', place);
    win.visualViewport?.addEventListener('scroll', place);
  } catch (error) {
    stop();
    throw error;
  }
  return stop;

  function stop(): void {
    doc.removeEventListener('scroll', onscroll, true);
    win.removeEventListener('resize', place);
    win.visualViewport?.removeEventListener('resize', place);
    win.visualViewport?.removeEventListener('scroll', place);
    observer.disconnect();
  }
}
export function movePopoverFocus(event: KeyboardEvent, panel: HTMLElement): boolean {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    return false;
  }
  event.preventDefault();
  const items = [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  if (!items.length) {
    return true;
  }
  const current = items.indexOf(event.target as HTMLButtonElement);
  let index: number;
  if (event.key === 'Home') {
    index = 0;
  } else if (event.key === 'End') {
    index = items.length - 1;
  } else {
    const step = event.key === 'ArrowDown' ? 1 : -1;
    index = (current + step + items.length) % items.length;
  }
  items[index]?.focus();
  return true;
}
