import type { FieldValue, EffectiveQuery, Row } from '@metriccanvas/page/internal';
import offices from './offices.json';
import type { DataGateway } from '../../src';
import { filterTableRows, sortTableRows } from '../../src/table/table-view';
import { fixtureValue } from './required';
export function officeGateway(calls: EffectiveQuery[] = []): DataGateway {
  return {
    async fetchData(query): Promise<{ rows: Row[]; totalCount: number }> {
      calls.push(structuredClone(query));
      let rows: Row[] = offices.map((row): typeof row => ({ ...row }));
      for (const f of query.filterValues) {
        if (f.target === 'dimension' && f.queryField === 'rep_office_code') {
          rows = rows.filter((row): boolean => f.values.includes(row['rep-office-code'] as string));
        }
        if (f.target === 'metricRange') {
          const field = Object.entries(query.fieldMappings).find(
            ([, d]): boolean => 'queryField' in d && d.queryField === f.metric,
          )?.[0];
          if (field) {
            rows = filterTableRows(rows, [
              ...(f.from === undefined ? [] : [{ field, op: 'gte' as const, value: f.from }]),
              ...(f.to === undefined ? [] : [{ field, op: 'lte' as const, value: f.to }]),
            ]);
          }
        }
      }
      if (query.sort) {
        rows = sortTableRows(
          rows,
          query.sort.map((rule): { field: string; direction: 'asc' | 'desc' } => ({
            field: fixtureValue(
              Object.entries(query.fieldMappings).find(
                ([, d]): boolean => 'queryField' in d && d.queryField === rule.queryField,
              ),
            )[0],
            direction: rule.direction,
          })),
        );
      }
      const totalCount = rows.length;
      if (query.pagination) {
        rows = rows.slice(
          query.pagination.offset,
          query.pagination.offset + query.pagination.limit,
        );
      }
      rows = rows.map((row): { [k: string]: FieldValue } =>
        Object.fromEntries(
          Object.keys(query.fieldMappings).map((field): [string, FieldValue] => [
            field,
            row[field],
          ]),
        ),
      );
      return { rows, totalCount };
    },
  };
}
