import type { FilterValues } from '../../../runtime/src';

/** 比较两份筛选值快照，返回发生变化的筛选 ID 集合。 */
export function changedFilters(previous: FilterValues, next: FilterValues): Set<string> {
  return new Set(
    [...new Set([...previous.keys(), ...next.keys()])].filter(
      (id): boolean => JSON.stringify(previous.get(id)) !== JSON.stringify(next.get(id)),
    ),
  );
}
