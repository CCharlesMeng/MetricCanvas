import type { Row, TableSortRule } from '@metriccanvas/page/internal';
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
    let result = 0;
    if (a < b) {
      result = -1;
    } else if (a > b) {
      result = 1;
    }
    if (result) {
      return rule.direction === 'desc' ? -result : result;
    }
  }
  return 0;
}
