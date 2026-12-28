import { canonicalizeJson } from '@metriccanvas/page';
import type { AuthoringSnapshot, SaveOutcome } from './session/authoring-coordinator';
import type { StableSavePort } from './session/authoring-sync';
import { isWorkbenchSaveGateBlocked } from './workbench-actions';
import { flushWorkbenchActiveInput } from './workbench-dom';
import type { WorkbenchStore } from './workbench-store.svelte';

export const DEFAULT_AUTO_SAVE_INTERVAL_MS = 30_000;
const MAX_AUTO_SAVE_COOLDOWN_TICKS = 7;

export interface WorkbenchAutoSaveOptions {
  store: WorkbenchStore;
  stableSavePort: StableSavePort;
  isDisposed: () => boolean;
  getActive?: () => boolean;
  intervalMs?: number;
  now?: () => Date;
}

interface AutoSaveBackoff {
  shouldSkip: (attemptKey: string) => boolean;
  recordFailure: (attemptKey: string) => void;
  reset: () => void;
}

function formatAutoSaveTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function isSyncReadyForAutoSave(store: WorkbenchStore, stableSavePort: StableSavePort): boolean {
  const { sync, save } = store.authoring;
  if (save?.status === 'rejected' || save?.status === 'unknown') {
    return false;
  }
  if (!sync) {
    return true;
  }
  const canDeliver = !!stableSavePort.stableSave || stableSavePort.delivery === 'single';
  return (
    canDeliver && sync.phase !== 'saving' && sync.phase !== 'rejected' && sync.phase !== 'unknown'
  );
}

function hasPersistedRevisionTarget(ref: AuthoringSnapshot['ref']): boolean {
  return Boolean(ref?.resourceId && ref.revisionId);
}

function needsAutoSaveTimer(snapshot: AuthoringSnapshot): boolean {
  return snapshot.dirty && hasPersistedRevisionTarget(snapshot.ref);
}

function canRunSilentAutoSave(
  store: WorkbenchStore,
  stableSavePort: StableSavePort,
  getActive: () => boolean,
): boolean {
  if (!getActive() || !hasPersistedRevisionTarget(store.authoring.ref)) {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  return !isWorkbenchSaveGateBlocked(store) && isSyncReadyForAutoSave(store, stableSavePort);
}

interface AutoSaveTarget {
  pageId: string;
  resourceId: string | null;
}

function buildAutoSaveAttemptKey(
  document: Record<string, unknown>,
  revisionId: string | null,
  resourceId: string | null,
): string {
  return `${resourceId ?? ''}:${revisionId ?? ''}:${canonicalizeJson(document)}`;
}

function captureAutoSaveTarget(
  snapshot: AuthoringSnapshot,
  document: Record<string, unknown>,
): AutoSaveTarget {
  return {
    pageId: snapshot.ref?.pageId ?? String(document.id ?? ''),
    resourceId: snapshot.ref?.resourceId ?? null,
  };
}

function isSameAutoSaveTarget(before: AutoSaveTarget, after: AuthoringSnapshot): boolean {
  const afterPageId = after.ref?.pageId ?? String(after.draft?.pageDocument.id ?? '');
  if (afterPageId !== before.pageId) {
    return false;
  }
  return before.resourceId === null || after.ref?.resourceId === before.resourceId;
}

function isSaveOutcomeConfirmed(outcome: SaveOutcome | null, snapshot: AuthoringSnapshot): boolean {
  if (snapshot.dirty) {
    return false;
  }
  if (outcome !== null) {
    return outcome.status === 'saved';
  }
  const phase = snapshot.sync?.phase;
  return phase !== 'rejected' && phase !== 'unknown';
}

function createAutoSaveBackoff(): AutoSaveBackoff {
  let failedAttemptKey = '';
  let consecutiveFailures = 0;
  let remainingCooldownTicks = 0;

  const reset = (): void => {
    failedAttemptKey = '';
    consecutiveFailures = 0;
    remainingCooldownTicks = 0;
  };

  return {
    shouldSkip(attemptKey: string): boolean {
      if (attemptKey !== failedAttemptKey) {
        reset();
        return false;
      }
      if (remainingCooldownTicks > 0) {
        remainingCooldownTicks -= 1;
        return true;
      }
      return false;
    },
    recordFailure(attemptKey: string): void {
      failedAttemptKey = attemptKey;
      consecutiveFailures += 1;
      const exponent = Math.max(0, consecutiveFailures - 1);
      const backoffWindow = 2 ** exponent;
      remainingCooldownTicks = Math.min(backoffWindow - 1, MAX_AUTO_SAVE_COOLDOWN_TICKS);
    },
    reset,
  };
}

function resolveAutoSaveCandidate(
  store: WorkbenchStore,
  stableSavePort: StableSavePort,
  getActive: () => boolean,
  isDisposed: () => boolean,
): { doc: Record<string, unknown>; attemptKey: string; target: AutoSaveTarget } | null {
  if (!canRunSilentAutoSave(store, stableSavePort, getActive)) {
    return null;
  }
  flushWorkbenchActiveInput(store);
  const doc = store.currentDocument;
  if (isDisposed() || !doc) {
    return null;
  }
  if (!store.authoring.dirty || !canRunSilentAutoSave(store, stableSavePort, getActive)) {
    return null;
  }
  const target = captureAutoSaveTarget(store.authoring, doc);
  return {
    doc,
    target,
    attemptKey: buildAutoSaveAttemptKey(doc, store.baseRevisionId, target.resourceId),
  };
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
    getActive = (): boolean => true,
    intervalMs = DEFAULT_AUTO_SAVE_INTERVAL_MS,
    now = (): Date => new Date(),
  } = options;
  const backoff = createAutoSaveBackoff();
  let inFlight: ((label?: string) => void) | null = null;

  const tick = async (): Promise<void> => {
    if (isDisposed() || inFlight) {
      return;
    }
    const candidate = resolveAutoSaveCandidate(store, stableSavePort, getActive, isDisposed);
    if (!candidate || backoff.shouldSkip(candidate.attemptKey)) {
      return;
    }
    inFlight = store.saveFeedback.beginAutoSave();
    let label: string | undefined;
    try {
      const pending = store.coordinator.save();
      const scope = store.coordinator.scope();
      const outcome = await pending;
      if (isDisposed()) {
        return;
      }
      const after = store.coordinator.snapshot();
      if (!isSameAutoSaveTarget(candidate.target, after)) {
        backoff.reset();
        return;
      }
      const saved = isSaveOutcomeConfirmed(outcome, after);
      if (!getActive()) {
        if (saved) {
          backoff.reset();
        }
        return;
      }
      if (saved) {
        backoff.reset();
        if (scope === store.coordinator.scope()) {
          label = `已自动保存 ${formatAutoSaveTime(now())}`;
        }
      } else {
        backoff.recordFailure(candidate.attemptKey);
      }
    } catch {
      if (!isDisposed() && getActive()) {
        backoff.recordFailure(candidate.attemptKey);
      }
    } finally {
      if (!isDisposed()) {
        inFlight(label);
      }
      inFlight = null;
    }
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const stopTimer = (): void => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const syncTimer = (snapshot: AuthoringSnapshot): void => {
    if (stopped || isDisposed()) {
      stopTimer();
      return;
    }
    store.saveFeedback.reconcileScope();
    if (!needsAutoSaveTimer(snapshot)) {
      stopTimer();
      return;
    }
    timer ??= setInterval((): void => {
      void tick();
    }, intervalMs);
  };

  const unsubscribe = store.coordinator.subscribe(syncTimer);

  return (): void => {
    stopped = true;
    if (!isDisposed()) {
      inFlight?.();
    }
    unsubscribe();
    stopTimer();
  };
}
