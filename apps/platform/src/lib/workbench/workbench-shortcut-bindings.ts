import { flushWorkbenchActiveInput } from './workbench-dom';
import { isWorkbenchHistoryShortcutBlocked, resolveWorkbenchShortcut } from './workbench-shortcuts';
import type { WorkbenchStore } from './workbench-store.svelte';

export interface WorkbenchShortcutBindingContext {
  store: WorkbenchStore;
  getActive: () => boolean;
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
  store: WorkbenchStore,
  isDisposed: () => boolean,
): Promise<void> {
  if (isDisposed()) {
    return;
  }
  if (store.cloudAgent) {
    await store.cloudAgent.start('确认保存当前页面元数据。', 'confirm-save');
    return;
  }
  if (!store.currentDocument || !store.pageModel || store.saveBlocked) {
    return;
  }
  flushWorkbenchActiveInput(store);
  if (!store.authoring.dirty || store.authoring.sync?.phase === 'saving') {
    return;
  }
  store.saveError = '';
  try {
    await store.coordinator.save();
  } catch (error) {
    if (isDisposed()) {
      return;
    }
    store.saveError = error instanceof Error ? error.message : String(error);
  }
}

function handleDeselectShortcut(store: WorkbenchStore, event: KeyboardEvent): void {
  if (store.mobilePanel) {
    event.preventDefault();
    store.closeMobilePanel();
  } else if (store.selectedComponent) {
    event.preventDefault();
    store.selectedComponent = null;
  }
}

export function registerWorkbenchShortcuts(
  ctx: WorkbenchShortcutBindingContext,
  isDisposed: () => boolean,
): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isDisposed() || ctx.store.confirmations.pending !== null) {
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
      void runSaveShortcutAction(ctx.store, isDisposed);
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
