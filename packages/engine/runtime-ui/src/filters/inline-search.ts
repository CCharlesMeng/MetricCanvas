import { ownEntry, type FieldDefinition, type Row } from '@metriccanvas/page/internal';
import type { FilterValues, SearchFilterValue } from '../../../runtime/src';

/**
 * inline 数据源上的 search 筛选器走客户端:对所有字符串字段做不区分大小写包含。
 * GraphQL 谓词到位后这条路径不再承担查询语义,只服务骨架页。
 */
export function applySearchFilters(
  rows: readonly Row[],
  values: FilterValues,
  fields: Record<string, FieldDefinition>,
): Row[] {
  const queries = [...values.values()]
    .filter((value): value is SearchFilterValue => value.type === 'search')
    .map((value): string => value.query.trim().toLowerCase())
    .filter((query): boolean => query.length > 0);
  if (queries.length === 0) {
    return [...rows];
  }
  const stringFields = Object.entries(fields)
    .filter(([, field]): boolean => field.type === 'string')
    .map(([id]): string => id);
  return rows.filter((row): boolean =>
    queries.every((query): boolean =>
      stringFields.some((fieldId): boolean =>
        String(ownEntry(row, fieldId) ?? '')
          .toLowerCase()
          .includes(query),
      ),
    ),
  );
}
