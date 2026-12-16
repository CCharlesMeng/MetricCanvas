import type { DisplayInputs, DisplaySnapshot } from '@metriccanvas/engine';
/** Explicit development-only fact source; never serialized into page metadata. */
export function createVisibilityDemoInputs(): {
  source: DisplayInputs;
  publish: (status: 'allow' | 'deny' | 'pending' | 'error' | 'revision') => void;
} {
  let revision = 0;
  let snapshot: DisplaySnapshot = {
    permissionRevision: 'sim-0',
    permissions: { 'department.read': { status: 'pending' } },
    values: { ready: { status: 'pending' } },
  };
  const subscribers = new Set<(snapshot: DisplaySnapshot) => void>();
  const source: DisplayInputs = {
    getSnapshot: (): DisplaySnapshot => snapshot,
    subscribe(run): () => boolean {
      subscribers.add(run);
      run(snapshot);
      return (): boolean => subscribers.delete(run);
    },
  };
  function publish(status: 'allow' | 'deny' | 'pending' | 'error' | 'revision'): void {
    if (status === 'revision') {
      revision++;
      snapshot = { ...snapshot, permissionRevision: `sim-${revision}` };
    } else {
      const input =
        status === 'pending' || status === 'error'
          ? ({ status } as const)
          : { status: 'ready' as const, value: status !== 'deny' };
      snapshot = {
        ...snapshot,
        permissions: { 'department.read': input },
        values: { ready: input },
      };
    }
    for (const run of subscribers) {
      run(snapshot);
    }
  }
  return { source, publish };
}
