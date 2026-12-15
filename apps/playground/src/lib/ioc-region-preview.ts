import type { FilterCandidatesResult, RuntimeDataGateway } from '@metriccanvas/engine';
import type { DisplayInputsSnapshot, DisplayInputsSource } from '@metriccanvas/engine/ui';
import { iocRegionCandidates } from '../../../../tools/dqe-sim/fixtures/ioc-region-candidates.mjs';

/** Opted-in synthetic IOC candidates, never installed on the ordinary dimension gateway. */
export function withIocRegionCandidates(
  base: RuntimeDataGateway,
  includeGeo = true,
): RuntimeDataGateway {
  return {
    ...base,
    async fetchFilterCandidates(request, options): Promise<FilterCandidatesResult> {
      options.signal.throwIfAborted();
      return (
        iocRegionCandidates(request, { names: true, includeGeo }) ??
        (await base.fetchFilterCandidates?.(request, options)) ?? { kind: 'unavailable' }
      );
    },
  };
}

/** Holds `regionDepartment` in `pending` until released so layout stability can be verified. */
export function createDeferredRegionDisplayInputs(base: DisplayInputsSource): {
  source: DisplayInputsSource;
  release: () => void;
} {
  let released = false;
  const listeners = new Set<(snapshot: DisplayInputsSnapshot) => void>();
  const read = (): DisplayInputsSnapshot => {
    const snap = base.getSnapshot();
    return released
      ? snap
      : { ...snap, values: { ...snap.values, regionDepartment: { status: 'pending' } } };
  };
  const unsubscribe = base.subscribe((): void => {
    const next = read();
    for (const run of listeners) {
      run(next);
    }
  });
  return {
    source: {
      getSnapshot: read,
      subscribe(run): () => void {
        listeners.add(run);
        return (): void => {
          listeners.delete(run);
          if (listeners.size === 0) {
            unsubscribe();
          }
        };
      },
    },
    release(): void {
      if (released) {
        return;
      }
      released = true;
      const next = read();
      for (const run of listeners) {
        run(next);
      }
    },
  };
}
