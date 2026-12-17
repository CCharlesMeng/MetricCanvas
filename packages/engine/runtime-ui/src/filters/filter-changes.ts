import type { FilterState, FilterValues } from '../../../runtime/src';
import { resolveFilterValueDiff } from '../../../runtime/src/internal';

/** 比较两份筛选值快照，返回发生变化的筛选 ID 只读集合；同次提交命中时复用原始差异。 */
export function changedFilters(
  previous: FilterValues,
  next: FilterValues,
  source?: FilterState,
): ReadonlySet<string> {
  return resolveFilterValueDiff(previous, next, source);
}
