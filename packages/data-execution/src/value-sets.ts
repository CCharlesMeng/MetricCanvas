import {
  dataSourceRowFilter,
  setOwnEntry,
  restoreCellFallbacks,
  snapshotCellFallbacks,
  type DataSnapshot,
  type DataSource,
  type Row,
} from '@metriccanvas/page/internal';

export type ValueSet = ReadonlyArray<string | number> | ((value: string | number) => boolean);

export type ValueSets = Readonly<Record<string, ValueSet>>;

const arraySetCache = new WeakMap<ReadonlyArray<string | number>, ReadonlySet<string | number>>();

function arrayMembershipSet(list: ReadonlyArray<string | number>): ReadonlySet<string | number> {
  const cached = arraySetCache.get(list);
  if (cached) {
    return cached;
  }
  const set = new Set<string | number>(list);
  arraySetCache.set(list, set);
  return set;
}

/** Check membership in a host-registered or derived named value set. Returns undefined when unavailable or on error. */
export function lookupValueSetMembership(
  sets: ValueSets | undefined,
  id: string,
  value: unknown,
): boolean | undefined {
  if (!sets || !Object.hasOwn(sets, id)) {
    return undefined;
  }
  const entry = sets[id];
  if (!entry) {
    return undefined;
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return false;
  }
  if (typeof entry === 'function') {
    try {
      return Boolean(entry(value));
    } catch {
      return undefined;
    }
  }
  return arrayMembershipSet(entry).has(value);
}

function foldingRowMarkers(source: DataSource): Array<{ field: string; value: string }> {
  if (!('compute' in source) || !source.compute?.length) {
    return [];
  }
  const markers: Array<{ field: string; value: string }> = [];
  for (const op of source.compute) {
    if (op.op === 'groupSubtotal' || op.op === 'grandTotal') {
      markers.push({ field: op.rowKind.field, value: op.rowKind.value });
    }
  }
  return markers;
}

function isFoldingSummaryRow(
  row: Row,
  markers: ReadonlyArray<{ field: string; value: string }>,
): boolean {
  return markers.some((marker): boolean => row[marker.field] === marker.value);
}

/** Filter rows against active dataSource.rowFilter rules; missing sets fall back to keeping original rows. */
export function filterDataSourceRows(
  source: DataSource | undefined,
  rows: readonly Row[],
  sets: ValueSets | undefined,
): Row[] {
  const rules = dataSourceRowFilter(source);
  if (!source || !rules || !sets) {
    return [...rows];
  }
  const activeRules = rules.filter((rule): boolean => Object.hasOwn(sets, rule.in));
  if (!activeRules.length) {
    return [...rows];
  }
  const markers = foldingRowMarkers(source);
  return rows.filter((row): boolean => {
    if (markers.length > 0 && isFoldingSummaryRow(row, markers)) {
      return true;
    }
    return activeRules.every(
      (rule): boolean => lookupValueSetMembership(sets, rule.in, row[rule.field]) !== false,
    );
  });
}

/** Filter a ready snapshot by dataSource.rowFilter while keeping totalCount and cell fallbacks consistent. */
export function filterDataSourceSnapshot(
  source: DataSource | undefined,
  snapshot: DataSnapshot,
  sets: ValueSets | undefined,
): DataSnapshot {
  if (snapshot.status !== 'ready') {
    return snapshot;
  }
  const rules = dataSourceRowFilter(source);
  if (!rules || !sets || !rules.some((rule): boolean => Object.hasOwn(sets, rule.in))) {
    return snapshot;
  }
  restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
  const rows = filterDataSourceRows(source, snapshot.rows, sets);
  if (rows.length === 0) {
    return { status: 'empty', totalCount: 0 };
  }
  return {
    status: 'ready',
    rows,
    ...(snapshot.totalCount !== undefined ? { totalCount: rows.length } : {}),
    ...snapshotCellFallbacks(rows),
  };
}

/** Copy static value arrays while preserving pure predicate functions for deferred export reads. */
export function cloneValueSets(sets: ValueSets | undefined): ValueSets | undefined {
  if (!sets) {
    return undefined;
  }
  const result: Record<string, ValueSet> = {};
  for (const [id, entry] of Object.entries(sets)) {
    setOwnEntry(result, id, typeof entry === 'function' ? entry : [...entry]);
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function collectSnapshotScalarValues(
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

/** Freeze value sets (evaluating predicate functions against current snapshot values) so export stays deterministic. */
export function freezeValueSets(
  sets: ValueSets | undefined,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): ValueSets | undefined {
  if (!sets) {
    return undefined;
  }
  const entries = Object.entries(sets);
  if (!entries.length) {
    return undefined;
  }
  const hasFunctions = entries.some(([, entry]): boolean => typeof entry === 'function');
  const values = hasFunctions ? collectSnapshotScalarValues(snapshots) : [];
  const frozen: Record<string, ValueSet> = {};
  for (const [id, entry] of entries) {
    if (typeof entry !== 'function') {
      setOwnEntry(frozen, id, [...entry]);
      continue;
    }
    const evaluated = new Map<string | number, boolean>();
    for (const value of values) {
      const matched = lookupValueSetMembership(sets, id, value);
      if (matched !== undefined) {
        evaluated.set(value, matched);
      }
    }
    setOwnEntry(frozen, id, (value): boolean => evaluated.get(value) ?? true);
  }
  return frozen;
}
