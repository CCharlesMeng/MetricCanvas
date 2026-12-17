import type { FieldValue, Row, TableSortRule } from '@metriccanvas/page/internal';

function compareScalars(a: NonNullable<FieldValue>, b: NonNullable<FieldValue>): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/** Matches the existing raw Table comparison; null sorts last in both directions. */
export function compareUnionRows(left: Row, right: Row, sort: readonly TableSortRule[]): number {
  for (const rule of sort) {
    const a = left[rule.field];
    const b = right[rule.field];
    if (a == null || b == null) {
      if (a !== b) {
        return a == null ? 1 : -1;
      }
      continue;
    }
    const result = compareScalars(a, b);
    if (result) {
      return rule.direction === 'desc' ? -result : result;
    }
  }
  return 0;
}
