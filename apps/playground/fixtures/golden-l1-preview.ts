import type { DataGateway, DataGatewayResult } from '@metriccanvas/engine';
import type { ColumnCandidatesResponse } from './gateway-types';
import { dqeDefaultSort, type EffectiveQuery, type Row } from '@metriccanvas/page/internal';
import {
  filterTableRows,
  localColumnCandidates,
  searchTableRows,
  sortTableRows,
} from '../../../packages/data-execution/src/runtime';

const OWNERS = ['张三', '李四', '王五', '赵六'];
const OFFICES = ['北京代表处', '上海代表处', '深圳代表处', '成都代表处'];

const PROVINCE_BASE: Row[] = [
  {
    province: '北京市',
    revenue: 86000000,
    growth: 16.4,
    tier: '头部',
    comment: '头部政企大单集中落地',
  },
  {
    province: '上海市',
    revenue: 74000000,
    growth: 11.8,
    tier: '头部',
    comment: '金融云续费率保持高位',
  },
  {
    province: '广东省',
    revenue: 68000000,
    growth: 9.2,
    tier: '头部',
    comment: '制造业数字化订单稳健增长',
  },
  {
    province: '江苏省',
    revenue: 51000000,
    growth: 6.5,
    tier: '成长',
    comment: '地市园区项目逐步放量',
  },
  {
    province: '四川省',
    revenue: 42000000,
    growth: -2.1,
    tier: '成长',
    comment: '区域渠道交付周期略有拉长',
  },
];

const CONTRACT_MAIN_ROWS: Row[] = Array.from(
  { length: 24 },
  (_, idx): Row => ({
    'contract-id': `C-${String(idx + 1).padStart(3, '0')}`,
    'contract-code': `HT-2026-${String(idx + 1).padStart(3, '0')}`,
    'contract-type': idx % 2 === 0 ? '框采' : '非框采',
  }),
);

const CONTRACT_BASIC_ROWS: Row[] = Array.from(
  { length: 24 },
  (_, idx): Row => ({
    'contract-id': `C-${String(idx + 1).padStart(3, '0')}`,
    'owner-name': OWNERS[idx % OWNERS.length],
    'create-time': `2026-10-${String((idx % 24) + 1).padStart(2, '0')} 10:00:00`,
  }),
);

const APPROVAL_RECORD_ROWS: Row[] = Array.from(
  { length: 24 },
  (_, idx): Row => ({
    'record-id': `R-${String(idx + 1).padStart(3, '0')}`,
    'biz-id': `B-${String(Math.floor(idx / 2) + 1).padStart(3, '0')}`,
    'biz-code': `BIZ-${String(Math.floor(idx / 2) + 1).padStart(3, '0')}`,
    'approve-time': `2026-09-${String((idx % 24) + 1).padStart(2, '0')} 14:30:00`,
    'approval-result': idx % 3 === 0 ? '驳回' : '通过',
  }),
);

const BUSINESS_BASIC_ROWS: Row[] = Array.from(
  { length: 12 },
  (_, idx): Row => ({
    'biz-id': `B-${String(idx + 1).padStart(3, '0')}`,
    'owner-name': OWNERS[idx % OWNERS.length],
    'life-status': idx % 2 === 0 ? '已关闭' : '进行中',
  }),
);

const UNION_CONTRACT_ROWS: Row[] = Array.from(
  { length: 8 },
  (_, idx): Row => ({
    'c-row-id': `UC-${idx + 1}`,
    'c-approver': OWNERS[idx % OWNERS.length],
    'c-office': OFFICES[idx % OFFICES.length],
    'c-count': 18 - idx,
  }),
);

const UNION_COMMERCIAL_ROWS: Row[] = Array.from(
  { length: 8 },
  (_, idx): Row => ({
    'm-row-id': `UM-${idx + 1}`,
    'm-approver': OWNERS[(idx + 1) % OWNERS.length],
    'm-office': OFFICES[(idx + 1) % OFFICES.length],
    'm-count': 14 - idx,
  }),
);

const UNION_SPECIAL_ROWS: Row[] = Array.from(
  { length: 6 },
  (_, idx): Row => ({
    's-approver': OWNERS[(idx + 2) % OWNERS.length],
    's-office': OFFICES[(idx + 2) % OFFICES.length],
    's-count': 9 + idx,
  }),
);

const PINNED_REGION_ROWS: Row[] = Array.from(
  { length: 15 },
  (_, idx): Row => ({
    'region-id': `REG-${String(idx + 1).padStart(2, '0')}`,
    'region-name': `${OFFICES[idx % OFFICES.length]}片区 ${idx + 1}`,
    target: (10 + idx) * 1_000_000,
    actual: (8 + idx) * 950_000,
  }),
);

const PINNED_SUMMARY_ROWS: Row[] = [
  { 'scope-name': '全国汇总', 'summary-target': 255_000_000, 'summary-actual': 209_000_000 },
];

const DATASET_BY_FIELD: ReadonlyArray<[string, Row[]]> = [
  ['province', PROVINCE_BASE],
  ['contract-code', CONTRACT_MAIN_ROWS],
  ['create-time', CONTRACT_BASIC_ROWS],
  ['record-id', APPROVAL_RECORD_ROWS],
  ['life-status', BUSINESS_BASIC_ROWS],
  ['c-count', UNION_CONTRACT_ROWS],
  ['m-count', UNION_COMMERCIAL_ROWS],
  ['s-count', UNION_SPECIAL_ROWS],
  ['region-id', PINNED_REGION_ROWS],
  ['scope-name', PINNED_SUMMARY_ROWS],
];

function fieldNameForQueryField(query: EffectiveQuery, queryField: string): string | undefined {
  return Object.entries(query.fieldMappings).find(
    ([, spec]): boolean => 'queryField' in spec && spec.queryField === queryField,
  )?.[0];
}

function selectDataset(query: EffectiveQuery): Row[] {
  const keys = Object.keys(query.fieldMappings);
  const found = DATASET_BY_FIELD.find(([marker]): boolean => keys.includes(marker));
  return found ? found[1] : [];
}

function domainScale(query: EffectiveQuery): number {
  const domain = query.filterValues.find(
    (item): boolean => item.target === 'dimension' && item.queryField === 'biz_domain',
  );
  if (!domain || domain.target !== 'dimension') {
    return 1;
  }
  if (domain.values.includes('cloud')) {
    return 0.6;
  }
  if (domain.values.includes('compute')) {
    return 0.4;
  }
  return 1;
}

function matchingGoldenRows(query: EffectiveQuery): Row[] {
  let rows = selectDataset(query);
  if (rows === PROVINCE_BASE) {
    const scale = domainScale(query);
    rows = rows.map((row): { revenue: number } => ({
      ...row,
      revenue: Math.round(Number(row.revenue) * scale),
    }));
  }
  for (const predicate of [...query.filterValues, ...(query.tableFilters ?? [])]) {
    if (predicate.target !== 'dimension') {
      continue;
    }
    const field = fieldNameForQueryField(query, predicate.queryField);
    if (field) {
      rows = filterTableRows(rows, [{ field, op: 'in', values: predicate.values }]);
    }
  }
  if (query.search) {
    const fields = query.search.queryFields
      .map((name): string | undefined => fieldNameForQueryField(query, name))
      .filter((name): name is string => Boolean(name));
    rows = searchTableRows(rows, fields, query.search.query, query.search.match);
  }
  const rules = (query.sort ?? dqeDefaultSort(query.body?.dsl_list?.[0]))
    .map((rule): { field: string; direction: 'asc' | 'desc' } => ({
      field: fieldNameForQueryField(query, rule.queryField) ?? '',
      direction: rule.direction,
    }))
    .filter((rule): boolean => rule.field.length > 0);
  return rules.length > 0 ? sortTableRows(rows, rules) : rows;
}

/** Deterministic synthetic gateway for governed L1 query examples in Playground. */
export function createGoldenL1Preview(): { dataGateway: DataGateway } {
  const dataGateway: DataGateway = {
    async fetchData(query): Promise<DataGatewayResult> {
      const rows = matchingGoldenRows(query);
      const window = query.pagination;
      const sliced = window ? rows.slice(window.offset, window.offset + window.limit) : rows;
      return {
        rows: sliced.map(
          (row): Row =>
            Object.fromEntries(
              Object.keys(query.fieldMappings).map((field): [string, Row[string]] => [
                field,
                row[field] ?? null,
              ]),
            ),
        ),
        totalCount: rows.length,
      };
    },
    async fetchColumnCandidates(request): ColumnCandidatesResponse {
      return localColumnCandidates(
        matchingGoldenRows(request.query),
        request.field,
        { pageIndex: 0, pageSize: request.limit, sort: [], predicates: [] },
        request.search,
        request.offset,
        request.limit,
      );
    },
  };
  return { dataGateway };
}
