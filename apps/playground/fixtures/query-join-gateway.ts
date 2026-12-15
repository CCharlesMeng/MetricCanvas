import type { DataGateway, DataGatewayResult } from '@metriccanvas/engine';
import type { ColumnCandidatesResponse } from './gateway-types';
import { dqeDefaultSort, type EffectiveQuery, type Row } from '@metriccanvas/page/internal';
import {
  sortTableRows,
  filterTableRows,
  localColumnCandidates,
} from '../../../packages/data-execution/src/runtime';

/** All data is synthetic. The request log demonstrates source windows, not real DQE support. */
export function createPagedJoinPreview(
  count = 80,
  supplementKey = 'ready',
  nulls = 'none',
): { dataGateway: DataGateway; calls: EffectiveQuery[] } {
  const calls: EffectiveQuery[] = [];
  function matching(query: EffectiveQuery): Row[] {
    let rows: Row[] = Array.from(
      { length: count },
      (_, index): Row => ({
        'project-id': `P${String(index + 1).padStart(6, '0')}`,
        'project-name': `测试项目${index + 1}`,
        'approval-count': count - index,
        'project-status': index % 2 ? '已关闭' : '进行中',
        'contract-amount': nulls !== 'none' && index % 11 === 0 ? null : (index + 1) * 1000,
      }),
    );
    const field = (name: string): string =>
      Object.entries(query.fieldMappings).find(
        ([, value]): boolean => 'queryField' in value && value.queryField === name,
      )?.[0] ?? '';
    for (const predicate of [...query.filterValues, ...(query.tableFilters ?? [])]) {
      if (predicate.target === 'dimension') {
        rows = filterTableRows(rows, [
          { field: field(predicate.queryField), op: 'in', values: predicate.values },
        ]);
      }
      if (predicate.target === 'metricRange') {
        rows = filterTableRows(rows, [
          ...(predicate.from === undefined
            ? []
            : [{ field: field(predicate.metric), op: 'gte' as const, value: predicate.from }]),
          ...(predicate.to === undefined
            ? []
            : [{ field: field(predicate.metric), op: 'lte' as const, value: predicate.to }]),
        ]);
      }
    }
    const sort = (query.sort ?? dqeDefaultSort(query.body.dsl_list[0])).map(
      (rule): { field: string; direction: 'asc' | 'desc' } => ({
        field: field(rule.queryField),
        direction: rule.direction,
      }),
    );
    return previewSort(rows, sort, nulls);
  }
  const dataGateway: DataGateway = {
    async fetchData(query, context): Promise<DataGatewayResult> {
      calls.push(structuredClone(query));
      if (typeof globalThis.dispatchEvent === 'function') {
        globalThis.dispatchEvent(
          new CustomEvent('metriccanvas:synthetic-paged-join', {
            detail: { ...query, dataSourceIds: context?.dataSourceIds },
          }),
        );
      }
      const rows = matching(query);
      const window = query.pagination;
      const selected = window ? rows.slice(window.offset, window.offset + window.limit) : rows;
      const result = {
        rows: selected.map(
          (row): Row =>
            Object.fromEntries(
              Object.keys(query.fieldMappings).map((field): [string, Row[string]] => [
                field,
                row[field],
              ]),
            ),
        ),
        totalCount: rows.length,
      };
      return supplementKeyPreview(query, result, supplementKey);
    },
    async fetchColumnCandidates(request): ColumnCandidatesResponse {
      if (typeof globalThis.dispatchEvent === 'function') {
        globalThis.dispatchEvent(
          new CustomEvent('metriccanvas:synthetic-paged-join-candidates', { detail: request }),
        );
      }
      return localColumnCandidates(
        matching(request.query),
        request.field,
        { pageIndex: 0, pageSize: request.limit, sort: [], predicates: [] },
        request.search,
        request.offset,
        request.limit,
      );
    },
  };
  return { dataGateway, calls };
}

/** Simulate a backend whose null placement is independent of the local sorter. */
function previewSort(rows: Row[], sort: Parameters<typeof sortTableRows>[1], nulls: string): Row[] {
  const ordered = sortTableRows(rows, sort);
  const field = sort[0]?.field;
  if (nulls !== 'first' || !field) {
    return ordered;
  }
  return [
    ...ordered.filter((row): boolean => row[field] === null),
    ...ordered.filter((row): boolean => row[field] !== null),
  ];
}

/** Faults belong to the synthetic page gateway, never to product execution. */
function supplementKeyPreview(
  query: EffectiveQuery,
  result: { rows: Row[]; totalCount: number },
  mode: string,
): { rows: Row[]; totalCount: number } {
  if (!('project-status' in query.fieldMappings)) {
    return result;
  }
  if (mode === 'failure') {
    throw Object.assign(new Error('合成补充源无权限'), { code: 'DQE_FORBIDDEN' });
  }
  if (mode === 'empty') {
    result.rows.push({ ...result.rows[0], 'project-id': null });
    result.totalCount = result.rows.length;
  }
  if (mode === 'all-empty') {
    result.rows = result.rows.map((row): { 'project-id': null } => ({
      ...row,
      'project-id': null,
    }));
  }
  if (mode === 'truncated') {
    result.rows.pop();
  }
  return result;
}
