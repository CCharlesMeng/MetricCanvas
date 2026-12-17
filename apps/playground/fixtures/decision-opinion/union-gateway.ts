import { effectiveDqeItem } from '@metriccanvas/engine/dqe';
import { dqeDefaultSort } from '@metriccanvas/page/internal';
import type { DataGatewayResult, DataGateway } from '@metriccanvas/engine';
import type { ColumnCandidatesResponse } from '../gateway-types';
import type { EffectiveQuery, Row } from '@metriccanvas/page/internal';
import {
  filterTableRows,
  searchTableRows,
  sortTableRows,
} from '@metriccanvas/data-execution/runtime';
import { createMemberRows, type MemberId } from './model';

/** Ordinary independent pageable query endpoints; the product SourceProgram owns merging. */
export function createUnionPreview(
  options: {
    generatedCount?: number;
    failMember?: MemberId;
    delayMs?: number;
    rowFailure?: string | null;
  } = {},
): {
  dataGateway: DataGateway;
  requests: EffectiveQuery[];
  data: Record<MemberId, ReturnType<typeof createMemberRows>>;
} {
  const requests: EffectiveQuery[] = [];
  const data = {
    contract: createMemberRows('contract', options.generatedCount),
    commercial: createMemberRows('commercial', options.generatedCount),
  };
  function rows(query: EffectiveQuery): Row[] {
    const member: MemberId = Object.keys(query.fieldMappings).some((field): boolean =>
      field.startsWith('contract-'),
    )
      ? 'contract'
      : 'commercial';
    if (member === options.failMember) {
      throw Object.assign(new Error('合成来源不可用'), { code: 'DQE_TRANSPORT_ERROR' });
    }
    const mapping = (queryField: string): string =>
      Object.entries(query.fieldMappings).find(
        ([, field]): boolean => 'queryField' in field && field.queryField === queryField,
      )?.[0] ?? '';
    let result = data[member].map(
      (raw): Row =>
        Object.fromEntries(
          Object.keys(query.fieldMappings).map((field): [string, Row[string]] => [
            field,
            raw[field.slice(member.length + 1)],
          ]),
        ),
    );
    for (const predicate of query.filterValues) {
      if (predicate.target === 'dimension') {
        result = filterTableRows(result, [
          { field: mapping(predicate.queryField), op: 'in', values: predicate.values },
        ]);
        continue;
      }
      if (predicate.target === 'metricRange') {
        if (predicate.from !== undefined) {
          result = filterTableRows(result, [
            { field: mapping(predicate.metric), op: 'gte', value: predicate.from },
          ]);
        }
        if (predicate.to !== undefined) {
          result = filterTableRows(result, [
            { field: mapping(predicate.metric), op: 'lte', value: predicate.to },
          ]);
        }
        continue;
      }
      if (predicate.target === 'dimensionRange') {
        result = filterTableRows(result, [
          {
            field: mapping(predicate.queryField),
            op: 'dateRange',
            from: predicate.from,
            to: predicate.to,
          },
        ]);
      }
    }
    if (query.search) {
      result = searchTableRows(
        result,
        query.search.queryFields.map(mapping),
        query.search.query,
        query.search.match,
      );
    }
    return sortTableRows(
      result,
      dqeDefaultSort(effectiveDqeItem({ ...query, search: undefined })).map(
        (rule): { field: string; direction: 'asc' | 'desc' } => ({
          field: mapping(rule.queryField),
          direction: rule.direction,
        }),
      ),
    );
  }
  const dataGateway: DataGateway = {
    async fetchData(query, _diagnostics, signal): Promise<DataGatewayResult> {
      signal?.throwIfAborted();
      if (options.delayMs) {
        await new Promise(
          (resolve): ReturnType<typeof setTimeout> => setTimeout(resolve, options.delayMs),
        );
      }
      signal?.throwIfAborted();
      requests.push(structuredClone(query));
      const matching = rows(query);
      const window = query.pagination;
      const batch = window ? matching.slice(window.offset, window.offset + window.limit) : matching;
      injectRowFailure(batch, options.rowFailure);
      return { rows: batch, totalCount: matching.length };
    },
    async fetchColumnCandidates(request, _diagnostics, signal): ColumnCandidatesResponse {
      signal?.throwIfAborted();
      const values = new Map<string, string | number>();
      for (const row of rows(request.query)) {
        const value = row[request.field];
        if (typeof value === 'string' || typeof value === 'number') {
          values.set(JSON.stringify(value), value);
        }
      }
      const candidates = [...values.values()]
        .filter((value): boolean =>
          String(value).toLowerCase().includes(request.search.toLowerCase()),
        )
        .sort()
        .map((value): { value: string | number; label: string } => ({
          value,
          label: String(value),
        }));
      return {
        kind: 'values',
        candidates: candidates.slice(request.offset, request.offset + request.limit),
        totalCount: candidates.length,
      };
    },
  };
  return { dataGateway, requests, data };
}

/** Faults affect synthetic response rows only; page metadata and real adapters are unchanged. */
function injectRowFailure(rows: Row[], failure?: string | null): void {
  if (rows.length < 2 || !Object.hasOwn(rows[0], 'commercial-localRowId')) {
    return;
  }
  switch (failure) {
    case 'duplicate':
      rows[1]['commercial-localRowId'] = rows[0]['commercial-localRowId'];
      break;
    case 'missing-key':
      rows[1]['commercial-localRowId'] = null;
      break;
    case 'duplicate-composite':
      rows[1]['commercial-approver'] = rows[0]['commercial-approver'];
      rows[1]['commercial-office'] = rows[0]['commercial-office'];
      break;
    case 'missing-composite-key':
      rows[1]['commercial-office'] = null;
      break;
    case 'order':
      rows.reverse();
      break;
    default:
      break;
  }
}
