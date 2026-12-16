import { canonicalizeJson } from '@metriccanvas/page';
import type { StableSavePort } from './session/authoring-sync';
import type { WorkbenchStore } from './workbench-store.svelte';

export const DEFAULT_AUTO_SAVE_INTERVAL_MS = 30_000;

export interface WorkbenchAutoSaveOptions {
  store: WorkbenchStore;
  stableSavePort: StableSavePort;
  isDisposed: () => boolean;
  intervalMs?: number;
  now?: () => Date;
}

function formatAutoSaveTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function isWorkbenchBusyForAutoSave(store: WorkbenchStore): boolean {
  const cloudPhase = store.cloudState?.phase;
  return (
    store.saveBlocked ||
    store.savePending ||
    store.loading ||
    store.directPublishing ||
    store.authoring.languageLocked ||
    cloudPhase === 'preparing' ||
    cloudPhase === 'running'
  );
}

function isSyncReadyForAutoSave(store: WorkbenchStore, stableSavePort: StableSavePort): boolean {
  const { sync, save } = store.authoring;
  if (save?.status === 'rejected') {
    return false;
  }
  if (!sync) {
    return true;
  }
  const canDeliver = !!stableSavePort.stableSave || stableSavePort.delivery === 'single';
  return canDeliver && sync.phase !== 'saving' && sync.phase !== 'rejected';
}

function canRunSilentAutoSave(store: WorkbenchStore, stableSavePort: StableSavePort): boolean {
  if (!store.currentDocument || !store.pageModel || !store.authoring.dirty) {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  return !isWorkbenchBusyForAutoSave(store) && isSyncReadyForAutoSave(store, stableSavePort);
}

/**
 * Periodically persists unsaved page metadata changes (default every 30s) without
 * interrupting the user with modal dialogs or top status banners.
 */
export function startWorkbenchAutoSave(options: WorkbenchAutoSaveOptions): () => void {
  const {
    store,
    stableSavePort,
    isDisposed,
    intervalMs = DEFAULT_AUTO_SAVE_INTERVAL_MS,
    now = (): Date => new Date(),
  } = options;
  let inFlight = false;
  let lastAttemptedKey = '';

  const tick = async (): Promise<void> => {
    if (isDisposed() || inFlight || !canRunSilentAutoSave(store, stableSavePort)) {
      return;
    }
    const doc = store.currentDocument;
    if (!doc) {
      return;
    }
    const key = canonicalizeJson(doc);
    if (key === lastAttemptedKey) {
      return;
    }
    lastAttemptedKey = key;
    inFlight = true;
    store.silentAutoSave = true;
    try {
      await store.coordinator.save();
      if (!isDisposed() && !store.coordinator.snapshot().dirty) {
        store.autoSavedLabel = `已自动保存 ${formatAutoSaveTime(now())}`;
      }
    } catch {
      // Keep unsaved work intact; user can continue editing or save manually.
    } finally {
      inFlight = false;
    }
  };

  const timer = setInterval((): void => {
    void tick();
  }, intervalMs);

  return (): void => {
    clearInterval(timer);
  };
}
