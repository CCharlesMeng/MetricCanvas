import { ownEntry, setOwnEntry } from '../own-entry';
import type { DataSources } from '../query/data-source';
import type {
  CellFallbacks,
  DataSnapshot,
  QueryRowNormalizationWarning,
  Row,
  RowCellFallbacks,
  ScalarDisplayFallback,
} from '../query/snapshot-types';

export type { CellFallbacks, RowCellFallbacks, ScalarDisplayFallback };

// Transient row transport only. Every snapshot/serialization boundary also emits cellFallbacks.
const evidence = new WeakMap<Row, RowCellFallbacks>();

export function setRowCellFallbacks(row: Row, cells: RowCellFallbacks): void {
  if (Object.keys(cells).length > 0) {
    evidence.set(row, cells);
  }
}
export function rowCellFallback(
  row: Partial<Record<'value', Row>>['value'],
  field: string,
): ScalarDisplayFallback | undefined {
  return row && ownEntry(evidence.get(row), field);
}
export function restoreCellFallbacks(rows: readonly Row[], cells?: CellFallbacks): void {
  if (!cells) {
    return;
  }
  for (const [index, fields] of Object.entries(cells)) {
    const row = rows[Number(index)];
    if (row) {
      setRowCellFallbacks(row, fields);
    }
  }
}
export function snapshotCellFallbacks(rows: readonly Row[]): { cellFallbacks?: CellFallbacks } {
  const cells: CellFallbacks = {};
  rows.forEach((row, index): void => {
    const fields = evidence.get(row);
    if (fields) {
      cells[index] = fields;
    }
  });
  return Object.keys(cells).length > 0 ? { cellFallbacks: cells } : {};
}
export function copyRowFallbacks(source: Row, target: Row): Row {
  const fields = evidence.get(source);
  if (fields) {
    setRowCellFallbacks(target, { ...fields });
  }
  return target;
}
export function copyFieldFallback(
  source: Partial<Record<'value', Row>>['value'],
  from: string,
  target: Row,
  to: string,
): void {
  const fallback = rowCellFallback(source, from);
  const fields = { ...evidence.get(target) };
  delete fields[to];
  if (fallback) {
    setOwnEntry(fields, to, fallback);
  }
  evidence.delete(target);
  setRowCellFallbacks(target, fields);
}

/** Attach runtime evidence after document structure/invariants have been validated. */
export function attachInitialFallbacks(
  page: { dataSources: DataSources },
  cells?: Record<string, CellFallbacks>,
  warnings?: Record<string, QueryRowNormalizationWarning[]>,
): void {
  const ids = new Set([...Object.keys(cells ?? {}), ...Object.keys(warnings ?? {})]);
  for (const id of ids) {
    const source = ownEntry(page.dataSources, id);
    if (source?.source.type !== 'query' || !source.source.initial) {
      continue;
    }
    const sourceCells = ownEntry(cells, id);
    const sourceWarnings = ownEntry(warnings, id);
    if (sourceCells) {
      source.source.initial.cellFallbacks = sourceCells;
    }
    if (sourceWarnings) {
      source.source.initial.warnings = sourceWarnings;
    }
  }
}

/** Re-index serializable evidence whenever a ready snapshot selects or reorders rows. */
export function projectSnapshotRows(
  snapshot: Extract<DataSnapshot, { status: 'ready' }>,
  rows: readonly Row[],
): Extract<DataSnapshot, { status: 'ready' }> {
  restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
  return { ...snapshot, rows: [...rows], cellFallbacks: snapshotCellFallbacks(rows).cellFallbacks };
}
