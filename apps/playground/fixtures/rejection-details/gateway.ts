import type { DataGatewayResult, DataGateway } from '@metriccanvas/engine';
import {
  calendarEndpoint,
  objectDateBoundary,
  type EffectiveQuery,
  type Row,
} from '@metriccanvas/page/internal';
import { sortTableRows } from '@metriccanvas/data-execution/runtime';
export interface RejectionPreviewOptions {
  rows?: number;
  duplicateBasic?: boolean;
  failure?: boolean;
  delayMs?: number;
}
/** Synthetic approvals: two independent records per business, current basic rows and one missing match. */
export function rejectionRows(count = 1205): Row[] {
  return Array.from({ length: count }, (_, index): Row => {
    const business = Math.floor(index / 2);
    return {
      'record-id': `approval-${String(index).padStart(8, '0')}`,
      'biz-id': `B-${String(business).padStart(5, '0')}`,
      'biz-code': `BIZ-${String(business).padStart(5, '0')}`,
      'region-dept-name': business % 2 ? '测试东区' : '测试西区',
      'rep-office-name': `测试代表处${business % 3}`,
      'biz-approve-time': `2026-09-${String((index % 28) + 1).padStart(2, '0')} 12:00:00`,
      'approval-result': '驳回',
      'approval-opinion': index % 2 ? '请补充材料' : null,
      'review-organizer': '测试评审人',
      'approval-stage': index % 2 ? '复审' : '初审',
      'biz-owner-name': `测试责任人${business % 4}`,
      'life-status': business % 2 ? '已关闭' : '进行中',
    };
  });
}
function mappedField(query: EffectiveQuery, queryField: string): string | undefined {
  return Object.entries(query.fieldMappings).find(
    ([, field]): boolean => 'queryField' in field && field.queryField === queryField,
  )?.[0];
}

function valuesForQuery(query: EffectiveQuery, source: Row[]): Row[] {
  let rows = source;
  for (const predicate of query.filterValues) {
    if (predicate.target === 'time') {
      rows = filterPreviewTime(rows, query, predicate);
      continue;
    }
    if (predicate.target !== 'dimension') {
      continue;
    }
    const field = mappedField(query, predicate.queryField);
    if (field) {
      rows = rows.filter((row): boolean => predicate.values.includes(row[field] as string));
      continue;
    }
    if (predicate.queryField === 'region_dept_code') {
      rows = rows.filter((row): boolean =>
        predicate.values.includes(row['region-dept-name'] === '测试东区' ? 'east' : 'west'),
      );
    }
  }
  return rows;
}
export function createRejectionPreview(options: RejectionPreviewOptions = {}): {
  dataGateway: DataGateway;
  calls: EffectiveQuery[];
} {
  const calls: EffectiveQuery[] = [];
  let cached: { records: Row[]; basics: Row[] } | undefined;
  function data(): { records: Row[]; basics: Row[] } {
    if (cached) {
      return cached;
    }
    const records = rejectionRows(options.rows);
    const basics = [
      ...new Map(records.map((row): [Row[string], Row] => [row['biz-id'], row])).values(),
    ].filter((row): boolean => row['biz-id'] !== 'B-00000');
    if (options.duplicateBasic) {
      basics.push(basics[0]);
    }
    cached = { records, basics };
    return cached;
  }
  const dataGateway: DataGateway = {
    async fetchData(query, _context, signal): Promise<DataGatewayResult> {
      calls.push(structuredClone(query));
      if (options.delayMs) {
        await delay(options.delayMs, signal);
      }
      signal?.throwIfAborted();
      if (options.failure) {
        throw Object.assign(new Error('测试上游失败'), { code: 'DQE_TRANSPORT_ERROR' });
      }
      const { records, basics } = data();
      let rows = valuesForQuery(query, 'approval-stage' in query.fieldMappings ? records : basics);
      if (query.sort) {
        rows = sortTableRows(
          rows,
          query.sort.map((rule): { field: string; direction: 'asc' | 'desc' } => {
            const field = mappedField(query, rule.queryField);
            if (field === undefined) {
              throw new Error(`合成排序缺少字段映射 ${rule.queryField}`);
            }
            return { field, direction: rule.direction };
          }),
        );
      }
      const totalCount = rows.length;
      if (query.pagination) {
        rows = rows.slice(
          query.pagination.offset,
          query.pagination.offset + query.pagination.limit,
        );
      }
      const fields = Object.keys(query.fieldMappings);
      return {
        totalCount,
        rows: rows.map((row): Row => {
          const entry: Row = {};
          for (const field of fields) {
            entry[field] = row[field];
          }
          return entry;
        }),
      };
    },
  };
  return { dataGateway, calls };
}
async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject): void => {
    const finish = (): void => {
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const abort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function filterPreviewTime(
  rows: Row[],
  query: EffectiveQuery,
  predicate: Extract<EffectiveQuery['filterValues'][number], { target: 'time' }>,
): Row[] {
  const field = Object.entries(query.fieldMappings).find(
    ([, mapping]): boolean => 'queryField' in mapping && mapping.queryField === predicate.queryField,
  )?.[0];
  if (!field || !predicate.valueFormat) {
    throw new Error('合成记录时间筛选要求字段和格式');
  }
  const from = objectDateBoundary(
    calendarEndpoint(predicate.value.from, false),
    false,
    predicate.valueFormat,
  );
  const to = objectDateBoundary(
    calendarEndpoint(predicate.value.to, true),
    true,
    predicate.valueFormat,
  );
  return rows.filter((row): boolean => String(row[field]) >= from && String(row[field]) <= to);
}
