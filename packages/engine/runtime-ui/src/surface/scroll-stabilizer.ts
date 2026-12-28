import type { MetricScrollTarget } from '../component-dispatch/metric-row-action';

export interface ScrollStabilizerOptions {
  /** 布局无变化且无加载态后的稳定等待窗口（毫秒）。 */
  settleMs?: number;
  /** 单次滚动追踪的最长观察上限（毫秒）。 */
  maxDurationMs?: number;
}

export interface ScrollStabilizeRequest {
  smooth?: boolean;
}

export interface ScrollStabilizer {
  scrollTo: (
    resolveElement: () => HTMLElement | undefined,
    root: HTMLElement,
    request?: ScrollStabilizeRequest,
  ) => void;
  cancel: () => void;
}

const USER_SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

const DEFAULT_SETTLE_MS = 600;
const DEFAULT_MAX_DURATION_MS = 4500;
const DRIFT_TOLERANCE_PX = 2;
const ALIGN_TOLERANCE_PX = 3;

function isVisibleAnchor(element: HTMLElement): boolean {
  return !element.closest('[hidden]');
}

/**
 * 精准查找页内锚点 DOM 元素：
 * 1. 组件目标优先匹配精确 `[data-component-id]`（含 Tab/组合卡内非首组件），
 *    仅在无直标节点时回落到宿主 `[data-component]`。
 * 2. 分区目标匹配 `[data-section-id]`。
 * 3. 自动跳过位于 `[hidden]` 隐藏分支内的不可见节点。
 */
export function findScrollTargetElement(
  root: HTMLElement,
  target: MetricScrollTarget,
): HTMLElement | undefined {
  if (target.kind === 'section') {
    return Array.from(root.querySelectorAll<HTMLElement>('[data-section-id]')).find(
      (el): boolean => el.dataset.sectionId === target.sectionId && isVisibleAnchor(el),
    );
  }
  const exact = Array.from(root.querySelectorAll<HTMLElement>('[data-component-id]')).find(
    (el): boolean => el.dataset.componentId === target.componentId && isVisibleAnchor(el),
  );
  if (exact) {
    return exact;
  }
  const hostKey = `${target.sectionId}/${target.hostComponentId}`;
  return Array.from(root.querySelectorAll<HTMLElement>('[data-component]')).find(
    (el): boolean => el.dataset.component === hostKey && isVisibleAnchor(el),
  );
}

function isHtmlElement(value: unknown): value is HTMLElement {
  return (
    typeof value === 'object' &&
    value !== null &&
    'nodeType' in value &&
    (value as { nodeType?: unknown }).nodeType === 1
  );
}

function hasHtmlHost(root: unknown): root is { host: HTMLElement } {
  if (typeof root !== 'object' || root === null) {
    return false;
  }
  return 'host' in root && isHtmlElement((root as { host?: unknown }).host);
}

function parentAcrossShadow(node: Element): HTMLElement | null {
  if (node.parentElement) {
    return node.parentElement;
  }
  const root = node.getRootNode?.();
  if (hasHtmlHost(root)) {
    return root.host;
  }
  return null;
}

function isVerticalScrollContainer(element: HTMLElement): boolean {
  if (
    typeof document !== 'undefined' &&
    (element === document.documentElement || element === document.body)
  ) {
    return false;
  }
  const overflowY = getComputedStyle(element).overflowY;
  if (!/(?:auto|scroll|overlay)/.test(overflowY)) {
    return false;
  }
  return element.scrollHeight > element.clientHeight + 1;
}

export function findScrollContainer(target: HTMLElement): HTMLElement | Window {
  if (typeof getComputedStyle !== 'function') {
    return globalThis as unknown as Window;
  }
  let current = parentAcrossShadow(target);
  while (current) {
    if (isVerticalScrollContainer(current)) {
      return current;
    }
    current = parentAcrossShadow(current);
  }
  return typeof window !== 'undefined' ? window : (globalThis as unknown as Window);
}

function readScrollTop(scroller: HTMLElement | Window): number {
  if (isHtmlElement(scroller)) {
    return scroller.scrollTop;
  }
  return (
    scroller.scrollY ??
    (typeof document !== 'undefined' ? document.documentElement?.scrollTop : 0) ??
    0
  );
}

function readMaxScrollTop(scroller: HTMLElement | Window): number {
  if (isHtmlElement(scroller)) {
    return Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  }
  const docEl = typeof document !== 'undefined' ? document.documentElement : undefined;
  const body = typeof document !== 'undefined' ? document.body : undefined;
  const scrollHeight = Math.max(docEl?.scrollHeight ?? 0, body?.scrollHeight ?? 0);
  const fallbackClientHeight = docEl?.clientHeight ?? 0;
  const clientHeight = scroller.innerHeight || fallbackClientHeight;
  return Math.max(0, scrollHeight - clientHeight);
}

function readViewportTop(scroller: HTMLElement | Window): number {
  return isHtmlElement(scroller) ? scroller.getBoundingClientRect().top : 0;
}

function measureStickyTopOffset(
  root: HTMLElement,
  scroller: HTMLElement | Window,
  targetRectTop: number,
): number {
  if (typeof getComputedStyle !== 'function') {
    return 0;
  }
  const viewportTop = readViewportTop(scroller);
  const candidates = root.querySelectorAll<HTMLElement>(
    '[data-leading-header-section], [data-component-type="iocHeader"]',
  );
  let maxOccupied = 0;
  for (const el of candidates) {
    if (!isVisibleAnchor(el)) {
      continue;
    }
    const style = getComputedStyle(el);
    if (style.position !== 'sticky') {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 || targetRectTop < rect.top) {
      continue;
    }
    const stickyTop = Number.parseFloat(style.top);
    const fallbackBottom = rect.top <= viewportTop + 2 ? rect.bottom - viewportTop : 0;
    const pinnedBottomOffset = Number.isFinite(stickyTop)
      ? Math.max(0, stickyTop) + rect.height
      : fallbackBottom;
    if (pinnedBottomOffset > maxOccupied) {
      maxOccupied = pinnedBottomOffset;
    }
  }
  return maxOccupied > 0 ? Math.ceil(maxOccupied) + 8 : 0;
}

function hasVisibleBusyDescendant(root: HTMLElement): boolean {
  for (const node of root.querySelectorAll<HTMLElement>('[aria-busy="true"]')) {
    if (isVisibleAnchor(node)) {
      return true;
    }
  }
  return false;
}

function resolveBehavior(smooth: boolean): ScrollBehavior {
  if (!smooth) {
    return 'auto';
  }
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return reduced ? 'auto' : 'smooth';
}

function applyContainerScroll(
  scroller: HTMLElement | Window,
  element: HTMLElement,
  targetScrollTop: number,
  behavior: ScrollBehavior,
): void {
  if (isHtmlElement(scroller)) {
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top: targetScrollTop, behavior });
    } else {
      scroller.scrollTop = targetScrollTop;
    }
    return;
  }
  if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo({ top: targetScrollTop, behavior });
    return;
  }
  element.scrollIntoView({ behavior, block: 'start' });
}

function focusTarget(element: HTMLElement): void {
  element.tabIndex = -1;
  element.focus({ preventScroll: true });
}

interface AlignmentMeasurement {
  element: HTMLElement;
  scroller: HTMLElement | Window;
  currentScroll: number;
  maxScroll: number;
  targetScroll: number;
  docTop: number;
}

function measureAlignment(element: HTMLElement, root: HTMLElement): AlignmentMeasurement {
  const scroller = findScrollContainer(element);
  const currentScroll = readScrollTop(scroller);
  const maxScroll = readMaxScrollTop(scroller);
  const rectTop = element.getBoundingClientRect().top;
  const desiredTop = readViewportTop(scroller) + measureStickyTopOffset(root, scroller, rectTop);
  const targetScroll = Math.min(maxScroll, Math.max(0, currentScroll + (rectTop - desiredTop)));
  return {
    element,
    scroller,
    currentScroll,
    maxScroll,
    targetScroll,
    docTop: currentScroll + rectTop,
  };
}

function mutationClearsBusy(records: readonly MutationRecord[]): boolean {
  return records.some(
    (record): boolean =>
      record.type === 'attributes' &&
      record.attributeName === 'aria-busy' &&
      (record.target as HTMLElement).getAttribute?.('aria-busy') !== 'true',
  );
}

class ScrollStabilizeSession {
  private readonly initialBehavior: ScrollBehavior;
  private cancelled = false;
  private hasInitialScroll = false;
  private lastDocTop: number | null = null;
  private lastMaxScroll = -1;
  private observedNodes = new Set<HTMLElement>();
  private rafId?: number;
  private pendingForceAlign = false;
  private settleTimer?: ReturnType<typeof setTimeout>;
  private maxTimer?: ReturnType<typeof setTimeout>;
  private pointerDelayTimer?: ReturnType<typeof setTimeout>;
  private resizeObserver?: ResizeObserver;
  private mutationObserver?: MutationObserver;
  private readonly listeners: Array<() => void> = [];

  constructor(
    private readonly resolveElement: () => HTMLElement | undefined,
    private readonly root: HTMLElement,
    private readonly timing: Readonly<Required<ScrollStabilizerOptions>>,
    smooth: boolean,
    private readonly onDone: () => void,
  ) {
    this.initialBehavior = resolveBehavior(smooth);
  }

  start(): void {
    this.attachObservers();
    this.maxTimer = setTimeout((): void => this.finishOnTimeout(), this.timing.maxDurationMs);
    this.reconcile(false);
    if (!this.hasInitialScroll) {
      this.scheduleSettleCheck();
    }
  }

  stop(): void {
    if (this.cancelled) {
      return;
    }
    this.cancelled = true;
    if (this.rafId !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    if (this.settleTimer !== undefined) {
      clearTimeout(this.settleTimer);
    }
    if (this.maxTimer !== undefined) {
      clearTimeout(this.maxTimer);
    }
    if (this.pointerDelayTimer !== undefined) {
      clearTimeout(this.pointerDelayTimer);
    }
    this.resizeObserver?.disconnect();
    this.observedNodes.clear();
    this.mutationObserver?.disconnect();
    for (const off of this.listeners) {
      off();
    }
    this.listeners.length = 0;
    this.onDone();
  }

  private attachObservers(): void {
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver((): void => this.scheduleReconcile(false));
      this.observeResize(this.root);
    }
    if (typeof MutationObserver === 'function') {
      this.mutationObserver = new MutationObserver((records): void => {
        this.scheduleReconcile(mutationClearsBusy(records));
      });
      this.mutationObserver.observe(this.root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'aria-busy'],
      });
    }
  }

  private addListener(target: EventTarget, type: string, handler: EventListener): void {
    target.addEventListener(type, handler, { passive: true, capture: true });
    this.listeners.push((): void => target.removeEventListener(type, handler, { capture: true }));
  }

  private attachUserInterruptListeners(scroller: HTMLElement | Window): void {
    const targets: EventTarget[] =
      isHtmlElement(scroller) && typeof window !== 'undefined' ? [window, scroller] : [scroller];
    const interrupt: EventListener = (): void => this.stop();
    const onKeyDown: EventListener = (event): void => {
      if ('key' in event && USER_SCROLL_KEYS.has(String((event as KeyboardEvent).key))) {
        this.stop();
      }
    };
    for (const target of targets) {
      this.addListener(target, 'wheel', interrupt);
      this.addListener(target, 'touchstart', interrupt);
      this.addListener(target, 'keydown', onKeyDown);
    }
    // 推迟一帧绑定 pointerdown，避免触发本次动作的点击事件序列误取消追踪。
    this.pointerDelayTimer = setTimeout((): void => {
      if (this.cancelled) {
        return;
      }
      for (const target of targets) {
        this.addListener(target, 'pointerdown', interrupt);
      }
    }, 0);
  }

  private observeResize(node: HTMLElement): void {
    if (!this.resizeObserver || this.observedNodes.has(node)) {
      return;
    }
    this.observedNodes.add(node);
    this.resizeObserver.observe(node);
  }

  private observeTargetChain(el: HTMLElement): void {
    let current: HTMLElement | null = el;
    while (current) {
      this.observeResize(current);
      if (current === this.root) {
        break;
      }
      current = current.parentElement;
    }
  }

  private scheduleReconcile(forceAlign: boolean): void {
    if (this.cancelled) {
      return;
    }
    this.pendingForceAlign = this.pendingForceAlign || forceAlign;
    if (this.rafId !== undefined) {
      return;
    }
    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame((): void => {
        this.rafId = undefined;
        const align = this.pendingForceAlign;
        this.pendingForceAlign = false;
        this.reconcile(align);
      });
      return;
    }
    const force = this.pendingForceAlign;
    this.pendingForceAlign = false;
    this.reconcile(force);
  }

  private reconcile(forceAlign: boolean): void {
    if (this.cancelled) {
      return;
    }
    const el = this.resolveElement();
    if (!el) {
      return;
    }
    this.observeTargetChain(el);
    const m = measureAlignment(el, this.root);
    if (!this.hasInitialScroll) {
      this.applyInitialScroll(m);
      return;
    }
    const layoutShifted =
      this.lastDocTop === null ||
      Math.abs(m.docTop - this.lastDocTop) > DRIFT_TOLERANCE_PX ||
      Math.abs(m.maxScroll - this.lastMaxScroll) > DRIFT_TOLERANCE_PX;
    const shouldScroll =
      (layoutShifted || forceAlign) &&
      Math.abs(m.targetScroll - m.currentScroll) > ALIGN_TOLERANCE_PX;
    if (shouldScroll) {
      applyContainerScroll(m.scroller, m.element, m.targetScroll, 'auto');
      this.recordAndResetSettle(m);
      return;
    }
    if (layoutShifted) {
      this.recordAndResetSettle(m);
    }
  }

  private applyInitialScroll(m: AlignmentMeasurement): void {
    this.hasInitialScroll = true;
    this.lastDocTop = m.docTop;
    this.lastMaxScroll = m.maxScroll;
    focusTarget(m.element);
    if (Math.abs(m.targetScroll - m.currentScroll) > 1) {
      applyContainerScroll(m.scroller, m.element, m.targetScroll, this.initialBehavior);
    }
    if (isHtmlElement(m.scroller)) {
      this.observeResize(m.scroller);
    }
    this.attachUserInterruptListeners(m.scroller);
    this.scheduleSettleCheck();
  }

  private recordAndResetSettle(m: AlignmentMeasurement): void {
    this.lastDocTop = m.docTop;
    this.lastMaxScroll = m.maxScroll;
    this.scheduleSettleCheck();
  }

  private scheduleSettleCheck(): void {
    if (this.cancelled) {
      return;
    }
    if (this.settleTimer !== undefined) {
      clearTimeout(this.settleTimer);
    }
    this.settleTimer = setTimeout((): void => this.onSettleTick(), this.timing.settleMs);
  }

  private onSettleTick(): void {
    if (this.cancelled) {
      return;
    }
    this.alignFinalPosition();
    if (hasVisibleBusyDescendant(this.root)) {
      this.scheduleSettleCheck();
      return;
    }
    this.stop();
  }

  private finishOnTimeout(): void {
    if (this.cancelled) {
      return;
    }
    this.alignFinalPosition();
    this.stop();
  }

  private alignFinalPosition(): void {
    const el = this.resolveElement();
    if (!el) {
      return;
    }
    const m = measureAlignment(el, this.root);
    if (Math.abs(m.targetScroll - m.currentScroll) > ALIGN_TOLERANCE_PX) {
      applyContainerScroll(m.scroller, m.element, m.targetScroll, 'auto');
      this.lastDocTop = m.docTop;
      this.lastMaxScroll = m.maxScroll;
    }
    focusTarget(el);
  }
}

/**
 * 抗异步渲染与布局漂移（Layout Shift）的页内滚动定位器。
 */
export function createScrollStabilizer(options: ScrollStabilizerOptions = {}): ScrollStabilizer {
  const timing = {
    settleMs: options.settleMs ?? DEFAULT_SETTLE_MS,
    maxDurationMs: options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS,
  };
  let activeSession: ScrollStabilizeSession | undefined;

  function cancel(): void {
    activeSession?.stop();
    activeSession = undefined;
  }

  function scrollTo(
    resolveElement: () => HTMLElement | undefined,
    root: HTMLElement,
    request: ScrollStabilizeRequest = {},
  ): void {
    cancel();
    const session = new ScrollStabilizeSession(
      resolveElement,
      root,
      timing,
      request.smooth !== false,
      (): void => {
        if (activeSession === session) {
          activeSession = undefined;
        }
      },
    );
    activeSession = session;
    session.start();
  }

  return { scrollTo, cancel };
}
