import { executeWorkbenchSaveRevision } from './workbench-actions';
import {
  canHandleWorkbenchShortcut,
  type WorkbenchInstanceScope,
} from './workbench-instance-scope';
import { isWorkbenchHistoryShortcutBlocked, resolveWorkbenchShortcut } from './workbench-shortcuts';
import type { WorkbenchStore } from './workbench-store.svelte';

export interface WorkbenchShortcutBindingContext {
  store: WorkbenchStore;
  getActive: () => boolean;
  getContainer?: () => HTMLElement | undefined;
}

async function runHistoryShortcutAction(
  store: WorkbenchStore,
  action: 'undo' | 'redo',
  isDisposed: () => boolean,
): Promise<void> {
  try {
    if (action === 'undo') {
      await store.coordinator.undo();
    } else {
      await store.coordinator.redo();
    }
    if (isDisposed()) {
      return;
    }
    store.relocateSelection();
    store.editError = '';
  } catch (error) {
    if (isDisposed()) {
      return;
    }
    store.editError = error instanceof Error ? error.message : String(error);
  }
}

async function runSaveShortcutAction(
  { store, getActive }: WorkbenchShortcutBindingContext,
  isDisposed: () => boolean,
): Promise<void> {
  if (isDisposed()) {
    return;
  }
  const pending = executeWorkbenchSaveRevision(store, { requireDirty: true });
  const fail = store.saveFeedback.captureFailure();
  try {
    await pending;
  } catch (error) {
    if (!isDisposed() && getActive()) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }
}

function handleDeselectShortcut(store: WorkbenchStore, event: KeyboardEvent): void {
  if (store.mobilePanel) {
    event.preventDefault();
    store.closeMobilePanel();
    return;
  }
  if (store.selectedComponent) {
    event.preventDefault();
    store.selectedComponent = null;
  }
}

export function registerWorkbenchShortcuts(
  ctx: WorkbenchShortcutBindingContext,
  isDisposed: () => boolean,
): () => void {
  const scope: WorkbenchInstanceScope = {
    isActive: ctx.getActive,
    getContainer: (): HTMLElement | undefined => ctx.getContainer?.() ?? ctx.store.workbenchElement,
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      isDisposed() ||
      ctx.store.confirmations.pending !== null ||
      !canHandleWorkbenchShortcut(scope, event)
    ) {
      return;
    }
    const action = resolveWorkbenchShortcut(
      event,
      isWorkbenchHistoryShortcutBlocked(ctx.store, ctx.getActive()),
    );
    if (!action) {
      return;
    }
    if (action === 'save') {
      event.preventDefault();
      void runSaveShortcutAction(ctx, isDisposed);
      return;
    }
    if (action === 'deselect') {
      handleDeselectShortcut(ctx.store, event);
      return;
    }
    const sync = ctx.store.authoring.sync;
    if (action === 'undo' && !sync?.canUndo) {
      return;
    }
    if (action === 'redo' && !sync?.canRedo) {
      return;
    }
    event.preventDefault();
    void runHistoryShortcutAction(ctx.store, action, isDisposed);
  };
  window.addEventListener('keydown', onKeyDown);
  return (): void => window.removeEventListener('keydown', onKeyDown);
}
