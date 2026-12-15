/**
 * Protects nested horizontal scrollers (such as wide multi-column tables) from
 * colliding with the outer workbench canvas container, authoring selection clicks,
 * Shift+Wheel vertical scrolling, and horizontal overscroll chaining.
 */

function isHorizontallyScrollable(element: HTMLElement): boolean {
  if (element.scrollWidth <= element.clientWidth + 1) {
    return false;
  }
  const overflowX = element.ownerDocument.defaultView?.getComputedStyle(element).overflowX;
  return overflowX === 'auto' || overflowX === 'scroll';
}

export function findHorizontalScroller(
  target: EventTarget | null,
  boundary: HTMLElement,
): HTMLElement | null {
  let node = target instanceof Element ? target : null;
  while (node && node !== boundary) {
    if (node instanceof HTMLElement && isHorizontallyScrollable(node)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export function isPointOnScrollbar(
  element: HTMLElement,
  clientX: number,
  clientY: number,
): boolean {
  const rect = element.getBoundingClientRect();
  const hasHorizontalBar = element.offsetHeight > element.clientHeight;
  const hasVerticalBar = element.offsetWidth > element.clientWidth;
  const onHorizontalTrack =
    hasHorizontalBar &&
    clientY >= rect.top + element.clientHeight &&
    clientY <= rect.bottom &&
    clientX >= rect.left &&
    clientX <= rect.right;
  const onVerticalTrack =
    hasVerticalBar &&
    clientX >= rect.left + element.clientWidth &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom;
  return onHorizontalTrack || onVerticalTrack;
}

function handleWheel(event: WheelEvent, boundary: HTMLElement): void {
  const scroller = findHorizontalScroller(event.target, boundary);
  if (!scroller) {
    return;
  }

  // Route Shift + vertical mouse wheel directly to the table's horizontal scroll.
  if (event.shiftKey && event.deltaX === 0 && event.deltaY !== 0) {
    scroller.scrollLeft += event.deltaY;
    event.preventDefault();
    return;
  }

  // Prevent horizontal overscroll from chaining out to outer canvas / browser navigation.
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.deltaX !== 0) {
    const atLeft = scroller.scrollLeft <= 0 && event.deltaX < 0;
    const maxScroll = scroller.scrollWidth - scroller.clientWidth;
    const atRight = scroller.scrollLeft >= maxScroll - 1 && event.deltaX > 0;
    if (atLeft || atRight) {
      event.preventDefault();
    }
  }
}

function handleScrollbarClickCapture(event: MouseEvent, boundary: HTMLElement): void {
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (!target || target === boundary || !boundary.contains(target)) {
    return;
  }
  if (!isHorizontallyScrollable(target)) {
    return;
  }
  if (isPointOnScrollbar(target, event.clientX, event.clientY)) {
    event.stopPropagation();
  }
}

function handleArrowKeyScroll(event: KeyboardEvent, boundary: HTMLElement): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
    return;
  }
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (!target || !target.classList.contains('authoring-cell') || !boundary.contains(target)) {
    return;
  }
  const tableScroll = target.querySelector<HTMLElement>('.table-widget > .scroll');
  if (!tableScroll || !isHorizontallyScrollable(tableScroll)) {
    return;
  }
  tableScroll.scrollLeft += event.key === 'ArrowRight' ? 96 : -96;
  event.preventDefault();
}

export function installCanvasScrollGuard(scrollContainer: HTMLElement): () => void {
  const onWheel = (event: WheelEvent): void => handleWheel(event, scrollContainer);
  const onClickCapture = (event: MouseEvent): void => handleScrollbarClickCapture(event, scrollContainer);
  const onKeyDown = (event: KeyboardEvent): void => handleArrowKeyScroll(event, scrollContainer);

  scrollContainer.addEventListener('wheel', onWheel, { passive: false });
  scrollContainer.addEventListener('click', onClickCapture, true);
  scrollContainer.addEventListener('keydown', onKeyDown);

  return (): void => {
    scrollContainer.removeEventListener('wheel', onWheel);
    scrollContainer.removeEventListener('click', onClickCapture, true);
    scrollContainer.removeEventListener('keydown', onKeyDown);
  };
}
