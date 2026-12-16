import { tick } from 'svelte';
import type { WorkbenchStore } from './workbench-store.svelte';

export type WorkbenchDomStore = Pick<WorkbenchStore, 'workbenchElement' | 'flushingInput'>;
export type WorkbenchScrollStore = Pick<WorkbenchStore, 'workbenchElement' | 'selectedComponent'>;

export function flushWorkbenchActiveInput(
  store: WorkbenchDomStore,
  options: { trackFlushing?: boolean; blur?: boolean } = {},
): void {
  if (typeof document === 'undefined') {
    return;
  }
  const input = document.activeElement;
  if (!input) {
    return;
  }
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) {
    return;
  }
  if (!store.workbenchElement?.contains(input)) {
    return;
  }
  if (options.trackFlushing) {
    store.flushingInput = true;
  }
  try {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (options.blur) {
      input.blur();
    }
  } finally {
    if (options.trackFlushing) {
      store.flushingInput = false;
    }
  }
}

export function scrollComponentIntoView(
  store: WorkbenchScrollStore,
  componentId: string,
  options?: { isDisposed?: () => boolean },
): void {
  void tick().then((): void => {
    if (options?.isDisposed?.()) {
      return;
    }
    const selected = store.selectedComponent;
    if (selected?.componentId !== componentId) {
      return;
    }
    const cells = store.workbenchElement?.querySelectorAll<HTMLElement>('[data-component]');
    const cell = Array.from(cells ?? []).find(
      (node): boolean => node.getAttribute('data-component') === `${selected.sectionId}/${componentId}`,
    );
    cell?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  });
}
