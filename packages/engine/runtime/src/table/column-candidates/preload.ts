export type IdleSchedule = (work: () => void) => () => void;

/** No timeout: prefetch waits for spare browser time; a menu click remains immediate. */
export const scheduleCandidateIdle: IdleSchedule = (work): (() => void) => {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const idleId = globalThis.requestIdleCallback(work);
    return (): void => globalThis.cancelIdleCallback(idleId);
  }
  const id = setTimeout(work, 50);
  return (): void => clearTimeout(id);
};

interface ScheduledPreload {
  cancel?: () => void;
}

/** Only a visible rendered table opts in; warm one eligible column at a time. */
export function createCandidatePreload(input: {
  schedule?: IdleSchedule;
  fields: () => readonly string[];
  needed: (field: string) => boolean;
  load: (field: string) => Promise<void>;
  cancel: (field: string) => void;
}): { sync: () => void; visible: (value: boolean) => void; dispose: () => void } {
  let visible = false;
  let disposed = false;
  let scheduled: ScheduledPreload | undefined;
  let running: { field: string } | undefined;

  function sync(): void {
    if (!visible || disposed) {
      return;
    }
    if (scheduled !== undefined || running !== undefined) {
      return;
    }
    if (!input.fields().some(input.needed)) {
      return;
    }
    const job: ScheduledPreload = {};
    scheduled = job;
    job.cancel = (input.schedule ?? scheduleCandidateIdle)((): void => {
      if (scheduled !== job) {
        return;
      }
      scheduled = undefined;
      // Visibility, order and foreground results may change before the idle callback.
      const field = input.fields().find(input.needed);
      if (field === undefined) {
        return;
      }
      const current = { field };
      running = current;
      void input.load(field).finally((): void => {
        if (running !== current) {
          return;
        }
        running = undefined;
        sync();
      });
    });
  }

  function pause(): void {
    const job = scheduled;
    scheduled = undefined;
    job?.cancel?.();
    const previous = running;
    running = undefined;
    if (previous) {
      input.cancel(previous.field);
    }
  }

  return {
    sync,
    visible(value: boolean): void {
      visible = value;
      if (value) {
        sync();
      } else {
        pause();
      }
    },
    dispose(): void {
      disposed = true;
      pause();
    },
  };
}
