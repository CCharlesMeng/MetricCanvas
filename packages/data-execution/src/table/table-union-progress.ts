import { projectSnapshotRows } from '@metriccanvas/page/internal';
import type { DataSnapshot, DataSource, Page, Row } from '@metriccanvas/page/internal';
import { applyComputation } from '../compute';
import { progressSnapshot, type ScreenProgress } from '../screen-progress';
import { tableKeyUnions } from './table-key-union';

function snapshotRows(snapshot?: DataSnapshot): readonly Row[] | undefined {
  if (snapshot?.status === 'ready') {
    return snapshot.rows;
  }
  if (snapshot?.status === 'empty') {
    return [];
  }
  return undefined;
}

function readyDependencyRows(
  scalar: boolean,
  snapshot?: DataSnapshot,
): readonly Row[] | undefined {
  const rows = snapshotRows(snapshot);
  if (!rows || !snapshot) {
    return undefined;
  }
  if (!scalar || !('totalCount' in snapshot) || snapshot.totalCount === undefined) {
    return rows;
  }
  if (snapshot.totalCount !== rows.length) {
    return undefined;
  }
  return rows;
}

function collectReadyDependencies(
  unionSources: readonly string[],
  operators: readonly NonNullable<DataSource['compute']>[number][],
  snapshots: ReadonlyMap<string, DataSnapshot>,
): Map<string, readonly Row[]> {
  const scalar = new Set(
    operators.flatMap((op): string[] => (op.op === 'joinAggregate' && !op.keys.length ? [op.source] : [])),
  );
  const dependencyIds = new Set<string>([
    ...unionSources,
    ...operators.flatMap((op): string[] => (op.op === 'joinAggregate' ? [op.source] : [])),
  ]);
  const dependencies = new Map<string, readonly Row[]>();
  for (const id of dependencyIds) {
    const rows = readyDependencyRows(scalar.has(id), snapshots.get(id));
    if (rows) {
      dependencies.set(id, rows);
    }
  }
  return dependencies;
}

function partialUnion(
  source: DataSource,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): ScreenProgress | undefined {
  const [union, ...operators] = source.compute ?? [];
  if (union?.op !== 'unionKeys') {
    return undefined;
  }
  const dependencies = collectReadyDependencies(union.sources, operators, snapshots);
  const sources = union.sources.filter((id): boolean => dependencies.has(id));
  if (!sources.length) {
    return undefined;
  }
  const pending: string[] = [];
  const ready = operators.filter((op): boolean => {
    if (op.op !== 'joinAggregate' || dependencies.has(op.source)) {
      return true;
    }
    pending.push(...op.values.map((value): string => value.output));
    return false;
  });
  try {
    const rows = applyComputation([{ ...union, sources }, ...ready], [], dependencies);
    if (rows.length > 0) {
      return progressSnapshot(rows, pending);
    }
  } catch {
    /* The formal computation reports invalid keys or ambiguous values. */
  }
  return undefined;
}

function appendRows(rows: Row[], key: string, order: Map<unknown, number>): Row[] {
  for (const row of rows) {
    if (!order.has(row[key])) {
      order.set(row[key], order.size);
    }
  }
  const position = (row: Row): number => order.get(row[key]) ?? order.size;
  return rows.slice().sort((a, b): number => position(a) - position(b));
}

interface TableUnionProgress {
  update: (
    sources: ReadonlyMap<string, DataSource>,
    next: Map<string, DataSnapshot>,
    progress: Map<string, ScreenProgress>,
  ) => void;
  reset: (id: string) => boolean;
}

/** Only the screen keeps arrival order. Complete reads still use the declared union order. */
export function createTableUnionProgress(page: Page): TableUnionProgress {
  const plans = tableKeyUnions(page);
  const orders = new Map<string, Map<unknown, number>>();
  function update(
    sources: ReadonlyMap<string, DataSource>,
    next: Map<string, DataSnapshot>,
    progress: Map<string, ScreenProgress>,
  ): void {
    for (const [id, { key }] of plans) {
      const source = sources.get(id);
      if (!source) {
        continue;
      }
      const state = next.get(id);
      const previous = orders.get(id);
      if (state?.status === 'ready' && previous != null) {
        next.set(id, projectSnapshotRows(state, appendRows(state.rows, key, previous)));
      }
      if (state?.status !== 'loading') {
        progress.delete(id);
        continue;
      }
      const partial = partialUnion(source, next);
      if (!partial) {
        progress.delete(id);
        continue;
      }
      const order = previous ?? new Map();
      partial.snapshot = projectSnapshotRows(
        partial.snapshot,
        appendRows(partial.snapshot.rows, key, order),
      );
      orders.set(id, order);
      progress.set(id, partial);
    }
  }
  return { update, reset: (id: string): boolean => orders.delete(id) };
}
