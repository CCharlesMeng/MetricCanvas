import type { FilterValues } from '../../../runtime/src';
import { diffFilterValueIds } from '../../../runtime/src/internal';

/** 比较两份筛选值快照，返回发生变化的筛选 ID 集合。 */
export function changedFilters(previous: FilterValues, next: FilterValues): Set<string> {
  return diffFilterValueIds(previous, next);
}
