import { setOwnEntry, type DataSnapshot } from '@metriccanvas/page/internal';

export type SortOrder =
  | ReadonlyArray<string | number>
  | ((value: string | number) => number | undefined);

export type SortOrders = Readonly<Record<string, SortOrder>>;

const arrayRankCache = new WeakMap<
  ReadonlyArray<string | number>,
  ReadonlyMap<string | number, number>
>();

function arrayRankMap(list: ReadonlyArray<string | number>): ReadonlyMap<string | number, number> {
  const cached = arrayRankCache.get(list);
  if (cached) {
    return cached;
  }
  const map = new Map<string | number, number>();
  list.forEach((item, index): void => {
    if (!map.has(item)) {
      map.set(item, index);
    }
  });
  arrayRankCache.set(list, map);
  return map;
}

/** Look up a finite numeric sort rank from a host-registered or derived named sort order. */
export function lookupSortOrderRank(
  orders: SortOrders | undefined,
  id: string,
  value: unknown,
): number | undefined {
  if (!orders || !Object.hasOwn(orders, id)) {
    return undefined;
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const entry = orders[id];
  if (!entry) {
    return undefined;
  }
  if (typeof entry === 'function') {
    try {
      const rank = entry(value);
      return typeof rank === 'number' && Number.isFinite(rank) ? rank : undefined;
    } catch {
      return undefined;
    }
  }
  return arrayRankMap(entry).get(value);
}

/** Copy static order arrays while preserving pure rank functions for deferred export reads. */
export function cloneSortOrders(orders: SortOrders | undefined): SortOrders | undefined {
  if (!orders) {
    return undefined;
  }
  const result: Record<string, SortOrder> = {};
  for (const [id, entry] of Object.entries(orders)) {
    setOwnEntry(result, id, typeof entry === 'function' ? entry : [...entry]);
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function collectSnapshotValues(
  snapshots: ReadonlyMap<string, DataSnapshot>,
): Array<string | number> {
  const seen = new Set<string | number>();
  for (const snapshot of snapshots.values()) {
    if (snapshot.status !== 'ready') {
      continue;
    }
    for (const row of snapshot.rows) {
      for (const value of Object.values(row)) {
        if (typeof value === 'string' || typeof value === 'number') {
          seen.add(value);
        }
      }
    }
  }
  return [...seen];
}

/** Freeze sort orders (evaluating functions against current snapshot values) so export stays deterministic. */
export function freezeSortOrders(
  orders: SortOrders | undefined,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): SortOrders | undefined {
  if (!orders) {
    return undefined;
  }
  const entries = Object.entries(orders);
  if (!entries.length) {
    return undefined;
  }
  const hasFunctions = entries.some(([, entry]): boolean => typeof entry === 'function');
  const values = hasFunctions ? collectSnapshotValues(snapshots) : [];
  const frozen: Record<string, SortOrder> = {};
  for (const [id, entry] of entries) {
    if (typeof entry !== 'function') {
      setOwnEntry(frozen, id, [...entry]);
      continue;
    }
    const evaluated = new Map<string | number, number>();
    for (const value of values) {
      const rank = lookupSortOrderRank(orders, id, value);
      if (rank !== undefined) {
        evaluated.set(value, rank);
      }
    }
    setOwnEntry(frozen, id, (value): number | undefined => evaluated.get(value));
  }
  return frozen;
}
