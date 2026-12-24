import { tick } from 'svelte';
import { activeChildStep, sameComponentLocator } from './editing/child-locator';
import type { ComponentLocator } from './editing/document-edit';
import type { WorkbenchStore } from './workbench-store.svelte';

export type WorkbenchDomStore = Pick<WorkbenchStore, 'workbenchElement' | 'flushingInput'>;
export type WorkbenchScrollStore = Pick<WorkbenchStore, 'workbenchElement' | 'selectedComponent'>;

const activeFlushInputs = new WeakSet<Element>();

function isFlushableTextControl(
  node: Element | null,
): node is HTMLInputElement | HTMLTextAreaElement {
  if (!node) {
    return false;
  }
  if (typeof HTMLInputElement !== 'undefined' && node instanceof HTMLInputElement) {
    return true;
  }
  return typeof HTMLTextAreaElement !== 'undefined' && node instanceof HTMLTextAreaElement;
}

function resolveFlushableWorkbenchInput(
  store: WorkbenchDomStore,
): HTMLInputElement | HTMLTextAreaElement | null {
  if (store.flushingInput || typeof document === 'undefined') {
    return null;
  }
  const input = document.activeElement;
  if (!isFlushableTextControl(input) || activeFlushInputs.has(input)) {
    return null;
  }
  return store.workbenchElement?.contains(input) ? input : null;
}

export function flushWorkbenchActiveInput(
  store: WorkbenchDomStore,
  options: { trackFlushing?: boolean; blur?: boolean | 'restore' } = {},
): void {
  const input = resolveFlushableWorkbenchInput(store);
  if (!input) {
    return;
  }
  activeFlushInputs.add(input);
  if (options.trackFlushing) {
    store.flushingInput = true;
  }
  try {
    if (options.blur === 'restore') {
      // Commit the browser's change before taking a scope snapshot. Keep the
      // trigger focused so Dialog can return to it when the user cancels.
      input.blur();
      if (input.isConnected && document.activeElement === document.body) {
        input.focus({ preventScroll: true });
      }
      return;
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (options.blur) {
      input.blur();
    }
  } finally {
    activeFlushInputs.delete(input);
    if (options.trackFlushing) {
      store.flushingInput = false;
    }
  }
}

export function scrollLocatorIntoView(
  store: WorkbenchScrollStore,
  locator: ComponentLocator,
  options?: { isDisposed?: () => boolean },
): void {
  void tick().then((): void => {
    if (options?.isDisposed?.()) {
      return;
    }
    const selected = store.selectedComponent;
    if (!sameComponentLocator(selected, locator)) {
      return;
    }
    const cells = store.workbenchElement?.querySelectorAll<HTMLElement>('[data-component]');
    const cell = Array.from(cells ?? []).find(
      (node): boolean =>
        node.getAttribute('data-component') === `${locator.sectionId}/${locator.componentId}`,
    );
    if (!cell) {
      return;
    }
    const step = activeChildStep(locator);
    let target: HTMLElement | null = null;
    if (step?.kind === 'composite-child' || step?.kind === 'tab-child') {
      target = Array.from(cell.querySelectorAll<HTMLElement>('[data-component-id]')).find(
        (node): boolean => node.getAttribute('data-component-id') === step.id,
      ) ?? null;
    }
    (target ?? cell).scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  });
}

export function scrollComponentIntoView(
  store: WorkbenchScrollStore,
  componentId: string,
  options?: { isDisposed?: () => boolean },
): void {
  const selected = store.selectedComponent;
  if (selected?.componentId === componentId) {
    scrollLocatorIntoView(store, selected, options);
  }
}
