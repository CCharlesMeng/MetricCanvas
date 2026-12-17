import { expect, it, vi } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import {
  type Component,
  type FieldValue,
  type JsonValue,
  mainColumnField,
  resolvePeriodSelection,
  tableColumnLeaves,
  type DataSnapshot,
  type EffectiveQuery,
  type Page,
} from '@metriccanvas/page/internal';
import { createSourceProgram, type FilterValue } from '@metriccanvas/data-execution/runtime';
import {
  createFilterState,
  orchestrate,
  type PageDataSnapshots,
  type DataGatewayResult,
  type RuntimeDataGateway,
} from '../../runtime/src';
import business from '../../../../pages/business/dashboard/ioc/commercial/business-result-metrics.json';
import type { FixtureLevelValues, FixtureValues } from '../../runtime/tests/required-fixture';

type HierarchyValues = FixtureValues<{
  value: string;
  label: string;
  level: string;
  parent?: { level: string; value: string };
}>;

const now = new Date('2026-11-13T04:00:00Z');
function conditionsFor(page: Page): Map<string, FilterValue> {
  const conditions = new Map<string, FilterValue>();
  for (const filter of page.filters ?? []) {
    if (filter.type === 'dimension' && Array.isArray(filter.default)) {
      conditions.set(filter.id, {
        type: 'dimension',
        dimension: filter.dimension,
        values: filter.default,
        level: filter.defaultLevel,
      });
    }
    if (filter.type === 'boolean') {
      conditions.set(filter.id, { type: 'boolean', value: false });
    }
  }
  conditions.set('region', {
    type: 'dimension',
    dimension: 'geo-pc-code',
    level: 'geo',
    values: ['全球'],
  });
  return conditions;
}
function periodPrecision(page: Page): 'date' | 'month' {
  const period = page.filters?.find((filter): boolean => filter.id === 'mtime');
  if (
    period?.type !== 'timeRange' ||
    (period.precision !== 'date' && period.precision !== 'month')
  ) {
    throw Error('business period');
  }
  return period.precision;
}
function syntheticGateway(requests: EffectiveQuery[]): RuntimeDataGateway {
  return {
    async fetchData(query): Promise<DataGatewayResult> {
      requests.push(query);
      const row = Object.fromEntries(
        Object.entries(query.fieldMappings)
          .filter(([, field]): boolean => 'queryField' in field)
          .map(([id, field]): [string, string | number | null] => {
            if (field.type === 'number' || field.type === 'money') {
              return [id, 10];
            }
            if (id === 'parent') {
              return [id, null];
            }
            return [id, id === 'value' ? 'all' : '合成组织'];
          }),
      );
      return { rows: [row], totalCount: 1 };
    },
    async fetchFilterCandidates(): Promise<FixtureLevelValues> {
      return { kind: 'values', candidates: [{ value: '全球', label: '全球', level: 'geo' }] };
    },
    async fetchDimensionValues(): Promise<FixtureValues> {
      return { kind: 'values', candidates: [{ value: '全球', label: '全球' }] };
    },
  };
}

it('renders the supplied business page with selection policies and only the matching chart change source', async (): Promise<void> => {
  const parsed = parsePage(business);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const before = structuredClone(page);
  const requests: EffectiveQuery[] = [];
  const conditions = conditionsFor(page);
  const program = createSourceProgram(page, { gateway: syntheticGateway(requests), now });
  try {
    for (const [mode, value, label] of [
      ['month', '2026-09', '月'],
      ['quarter', '2026-Q3', '季'],
      ['year', '2026', '年'],
    ] as const) {
      conditions.set('mtime', {
        type: 'timeRange',
        ...resolvePeriodSelection({ mode, value }, now, periodPrecision(page)),
      });
      conditions.set('business-type', {
        type: 'dimension',
        dimension: 'sub-business-type',
        level: 'sub-business-type',
        values: ['SUB_SERVICE_TYPE_PUBLIC_REGION'],
      });
      conditions.set('cloud-service', {
        type: 'dimension',
        dimension: 'cloud-service',
        values: ['合成组织'],
      });
      requests.length = 0;
      let snapshot: DataSnapshot | undefined;
      for await (const update of program.read({
        roots: ['net-discount-trend'],
        conditions,
        freshness: 'refresh',
      })) {
        if (update.sourceId === 'net-discount-trend') {
          snapshot = update.snapshot;
        }
      }
      expect(snapshot).toMatchObject({
        status: 'ready',
        rows: [{ [`net-discount-${mode}-change`]: 10, 'net-discount-avg': 10 }],
      });
      const changes = requests
        .flatMap((query): JsonValue[] =>
          query.body.dsl_list.flatMap(
            (item): NonNullable<JsonValue> =>
              item.output_metrics ?? [],
          ),
        )
        .filter((metric): boolean => typeof metric === 'string' && metric.includes('变化'));
      expect(changes).toEqual([`净商务折扣（原价）${label}变化`]);
      for (const query of requests.filter((candidate): boolean =>
        candidate.body.dsl_list.some(
          (item): number | false => Array.isArray(item.output_metrics) && item.output_metrics.length,
        ),
      )) {
        expect(query.filterValues).toContainEqual({
          target: 'dimension',
          queryField: '子业务类型编码',
          values: ['SUB_SERVICE_TYPE_PUBLIC_REGION'],
        });
        expect(query.filterValues).toContainEqual({
          target: 'dimension',
          queryField: '云服务',
          values: ['合成组织'],
          operator: '!=',
        });
        expect(query.filterValues).not.toContainEqual(
          expect.objectContaining({ queryField: '业务类型编码' }),
        );
      }
    }
    expect(page).toEqual(before);
  } finally {
    program.dispose();
  }
});

const discountMetric = '净商务折扣（原价）';
const tableSources = ['region-dept-metrics', 'rep-office-metrics'];
const summarySources = [
  'business-results-summary',
  'business-commercial-summary',
  'business-contract-summary',
  'business-discount-summary',
];
const periodCases = [
  { mode: 'month', value: '2026-09', label: '月' },
  { mode: 'quarter', value: '2026-Q3', label: '季' },
  { mode: 'year', value: '2026', label: '年' },
] as const;

function queryMetrics(query: EffectiveQuery): string[] {
  const metrics = query.body.dsl_list[0].output_metrics;
  return Array.isArray(metrics)
    ? metrics.filter((metric): metric is string => typeof metric === 'string')
    : [];
}

it.each(periodCases)(
  'filters both tables’ current discount and $mode comparison independently of other metrics',
  async ({ mode, value, label }): Promise<void> => {
    const parsed = parsePage(business);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const { page } = parsed;
    const conditions = conditionsFor(page);
    const requests: EffectiveQuery[] = [];
    const program = createSourceProgram(page, { gateway: syntheticGateway(requests), now });
    const businessType = 'SUB_SERVICE_TYPE_PUBLIC_REGION';
    const cloudService = '合成组织';
    conditions.set('mtime', {
      type: 'timeRange',
      ...resolvePeriodSelection({ mode, value }, now, periodPrecision(page)),
    });
    conditions.set('business-type', {
      type: 'dimension',
      dimension: 'sub-business-type',
      level: 'sub-business-type',
      values: [businessType],
    });
    conditions.set('cloud-service', {
      type: 'dimension',
      dimension: 'cloud-service',
      values: [cloudService],
    });

    try {
      const snapshots = new Map<string, DataSnapshot>();
      for await (const update of program.read({
        roots: tableSources,
        presentation: page,
        conditions,
        freshness: 'refresh',
      })) {
        snapshots.set(update.sourceId, update.snapshot);
      }
      for (const table of tableSources) {
        expect(snapshots.get(table)).toMatchObject({
          status: 'ready',
          rows: [
            {
              'net-discount-rate': 10,
              [`net-discount-${mode}-change`]: 10,
              'framework-execution-rate': 10,
              'major-contract-sign-rate': 10,
            },
          ],
        });
      }

      const discountQueries = requests.filter((query): boolean =>
        queryMetrics(query).some((metric): boolean => metric.startsWith(discountMetric)),
      );
      const comparisonMetric = `${discountMetric}${label}变化`;
      expect(discountQueries).toHaveLength(4);
      for (const dimension of ['地区部', '代表处']) {
        const group = discountQueries.filter((query): boolean => {
          const dimensions = query.body.dsl_list[0].output_dims;
          return Array.isArray(dimensions) && dimensions[0] === dimension;
        });
        expect(group.map(queryMetrics)).toEqual(
          expect.arrayContaining([[discountMetric], [comparisonMetric]]),
        );
      }
      for (const query of discountQueries) {
        expect(query.filterValues).toEqual(
          expect.arrayContaining([
            { target: 'dimension', queryField: '子业务类型编码', values: [businessType] },
            { target: 'dimension', queryField: '云服务', values: [cloudService], operator: '!=' },
          ]),
        );
      }
      const otherQueries = requests.filter(
        (query): boolean | 0 => queryMetrics(query).length && !discountQueries.includes(query),
      );
      expect(otherQueries).toHaveLength(4);
      for (const query of otherQueries) {
        expect(query.filterValues).not.toContainEqual(
          expect.objectContaining({ queryField: '子业务类型编码' }),
        );
        expect(query.filterValues).not.toContainEqual(
          expect.objectContaining({ queryField: '云服务' }),
        );
      }
    } finally {
      program.dispose();
    }
  },
);

function buildScopedSummaryConditions(
  page: Page,
  mode: (typeof periodCases)[number]['mode'],
  value: string,
): ReturnType<typeof conditionsFor> {
  const conditions = conditionsFor(page);
  conditions.set('region', {
    type: 'dimension',
    dimension: 'region-dept-code',
    level: 'region-dept',
    values: ['华东地区部'],
  });
  conditions.set('customer-class', {
    type: 'dimension',
    dimension: 'customer-class',
    values: ['核心NA'],
  });
  conditions.set('business-type', {
    type: 'dimension',
    dimension: 'sub-business-type',
    level: 'sub-business-type',
    values: ['SUB_SERVICE_TYPE_PUBLIC_REGION'],
  });
  conditions.set('cloud-service', {
    type: 'dimension',
    dimension: 'cloud-service',
    values: ['ModelArts'],
  });
  conditions.set('key-national-only', { type: 'boolean', value: true });
  conditions.set('mtime', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode, value }, now, periodPrecision(page)),
  });
  return conditions;
}

function createScopedSummaryGateway(requests: EffectiveQuery[]): RuntimeDataGateway {
  return {
    ...syntheticGateway(requests),
    async fetchFilterCandidates(request): Promise<FixtureValues | HierarchyValues> {
      if (request.filterId === 'key-national-only') {
        return { kind: 'values', candidates: [{ value: '上海代表处', label: '上海代表处' }] };
      }
      return {
        kind: 'values',
        candidates: [
          { value: '全球', label: '全球', level: 'geo' },
          {
            value: '华东地区部',
            label: '华东地区部',
            level: 'region-dept',
            parent: { level: 'geo', value: '全球' },
          },
          {
            value: '上海代表处',
            label: '上海代表处',
            level: 'office',
            parent: { level: 'region-dept', value: '华东地区部' },
          },
        ],
      };
    },
  };
}

function assertTableSummaryBindings(page: Page): void {
  for (const component of page.sections.flatMap((section): Component[] => section.components)) {
    if (component.type !== 'table') {
      continue;
    }
    expect([
      component.data.summary,
      component.data.commercial,
      component.data.contract,
      component.data.discount,
    ]).toEqual(summarySources);
    expect(component.props.pinnedTop).toEqual({
      data: 'summary',
      additionalData: ['commercial', 'contract', 'discount'],
    });
    const discountColumns = tableColumnLeaves(component.props.columns).filter(
      (column): boolean | undefined => mainColumnField(column.field)?.startsWith('net-discount'),
    );
    expect(discountColumns).toHaveLength(4);
    for (const column of discountColumns) {
      expect(column.pinnedTop).toEqual({
        field: { data: 'discount', field: mainColumnField(column.field) },
      });
    }
  }
}

function assertScopedSummaryRequests(requests: readonly EffectiveQuery[], label: string): void {
  expect(requests).toHaveLength(5);
  expect(requests.flatMap(queryMetrics).filter((metric): boolean => metric.includes('变化'))).toEqual([
    `净商务折扣（原价）${label}变化`,
  ]);
  for (const query of requests) {
    const commonFilters = [
      expect.objectContaining({ target: 'time' }),
      { target: 'dimension', queryField: '地区部', values: ['华东地区部'] },
      { target: 'dimension', queryField: '客户级别', values: ['核心NA'] },
      { target: 'dimension', queryField: '代表处', values: ['上海代表处'] },
    ];
    const discountFilters = [
      {
        target: 'dimension',
        queryField: '子业务类型编码',
        values: ['SUB_SERVICE_TYPE_PUBLIC_REGION'],
      },
      { target: 'dimension', queryField: '云服务', values: ['ModelArts'], operator: '!=' },
    ];
    const expected = queryMetrics(query).every((metric): boolean => metric.startsWith(discountMetric))
      ? [...commonFilters, ...discountFilters]
      : commonFilters;
    expect(query.filterValues).toHaveLength(expected.length);
    expect(query.filterValues).toEqual(expect.arrayContaining(expected));
    const item = query.body.dsl_list[0];
    expect(item.output_dims).toEqual([]);
    expect(item.order).toEqual({});
    expect(item.filter).toMatchObject({ time: { is_aggregate: true } });
  }
}

it.each(periodCases)(
  'shares $mode scoped aggregate rows and applies the discount filters to discount queries',
  async ({ mode, value, label }): Promise<void> => {
    const parsed = parsePage(business);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const { page } = parsed;
    const conditions = buildScopedSummaryConditions(page, mode, value);
    const requests: EffectiveQuery[] = [];
    const program = createSourceProgram(page, { gateway: createScopedSummaryGateway(requests), now });
    const summaries = new Map<string, DataSnapshot>();
    try {
      assertTableSummaryBindings(page);
      for await (const update of program.read({
        roots: summarySources,
        presentation: page,
        conditions,
        freshness: 'refresh',
      })) {
        summaries.set(update.sourceId, update.snapshot);
      }
      for (const id of summarySources) {
        expect(summaries.get(id)?.status).toBe('ready');
      }
      expect(summaries.get('business-discount-summary')).toMatchObject({
        status: 'ready',
        rows: [
          {
            'net-discount-rate': 10,
            [`net-discount-${mode}-change`]: 10,
          },
        ],
      });
      assertScopedSummaryRequests(requests, label);
    } finally {
      program.dispose();
    }
  },
);

it('reveals ready region-dept union rows progressively while net-discount current and monthly change are slow', async (): Promise<void> => {
  const parsed = parsePage(business);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const { page } = parsed;
  let releaseCurrent!: () => void;
  let releaseMonth!: () => void;
  const holdCurrent = new Promise<void>((resolve): void => {
    releaseCurrent = resolve;
  });
  const holdMonth = new Promise<void>((resolve): void => {
    releaseMonth = resolve;
  });

  const gateway: RuntimeDataGateway = {
    async fetchData(query): Promise<DataGatewayResult> {
      const metrics = queryMetrics(query);
      const rawDims = query.body.dsl_list[0].output_dims;
      const dims = Array.isArray(rawDims)
        ? rawDims.filter((dim): dim is string => typeof dim === 'string')
        : [];
      if (dims.includes('地区部') && metrics.includes(discountMetric)) {
        await holdCurrent;
        return {
          rows: [
            { 'region-dept-name': '中国区', 'net-discount-rate': 0.85 },
            { 'region-dept-name': '拉美', 'net-discount-rate': 0.78 },
          ],
          totalCount: 2,
        };
      }
      if (dims.includes('地区部') && metrics.includes(`${discountMetric}月变化`)) {
        await holdMonth;
        return {
          rows: [
            { 'region-dept-name': '中国区', 'net-discount-month-change': 1.2 },
            { 'region-dept-name': '拉美', 'net-discount-month-change': -0.5 },
            { 'region-dept-name': '仅变化源', 'net-discount-month-change': 0.3 },
          ],
          totalCount: 3,
        };
      }
      if (dims.includes('地区部') && metrics.includes('框架执行率')) {
        return {
          rows: [
            {
              'region-dept-name': '中国区',
              'framework-execution-rate': 0.9,
              'major-contract-sign-rate': 0.1,
              'forbidden-clause-sign-rate': 0.05,
            },
          ],
          totalCount: 1,
        };
      }
      if (
        dims.includes('地区部') &&
        !dims.includes('代表处') &&
        metrics.includes('决策闭环任务总体闭环率(投标-商务-合同)')
      ) {
        return {
          rows: [
            {
              'decision-business-type': '商务',
              'region-dept-name': '中国区',
              'closure-rate': 0.95,
            },
            {
              'decision-business-type': '合同',
              'region-dept-name': '中国区',
              'closure-rate': 0.92,
            },
          ],
          totalCount: 2,
        };
      }
      return { rows: [], totalCount: 0 };
    },
    async fetchFilterCandidates(): Promise<FixtureLevelValues> {
      return { kind: 'values', candidates: [{ value: '全球', label: '全球', level: 'geo' }] };
    },
    async fetchDimensionValues(): Promise<FixtureValues> {
      return { kind: 'values', candidates: [{ value: '全球', label: '全球' }] };
    },
  };

  const conditions = conditionsFor(page);
  conditions.set('mtime', {
    type: 'timeRange',
    ...resolvePeriodSelection({ mode: 'month', value: '2026-09' }, now, periodPrecision(page)),
  });
  const stream = orchestrate(page, gateway, createFilterState(conditions));
  let snapshots: PageDataSnapshots = new Map();
  const stop = stream.subscribe((next): void => {
    snapshots = next;
  });
  try {
    await vi.waitFor((): void => {
      const progress = stream.getScreenProgress?.('region-dept-metrics');
      expect(progress?.snapshot.rows).toEqual([
        expect.objectContaining({
          'region-dept-name': '中国区',
          'framework-execution-rate': 0.9,
          'commercial-closure-rate': 0.95,
          'contract-closure-rate': 0.92,
        }),
      ]);
      expect(progress?.pendingFields).toEqual(['net-discount-rate', 'net-discount-month-change']);
    });
    expect(snapshots.get('region-dept-metrics')?.status).toBe('loading');

    releaseCurrent();
    await vi.waitFor((): void => {
      const progress = stream.getScreenProgress?.('region-dept-metrics');
      expect(progress?.snapshot.rows.map((row): FieldValue => row['region-dept-name'])).toEqual([
        '中国区',
        '拉美',
      ]);
      expect(progress?.snapshot.rows[0]?.['net-discount-rate']).toBe(0.85);
      expect(progress?.snapshot.rows[1]?.['framework-execution-rate']).toBeNull();
      expect(progress?.pendingFields).toEqual(['net-discount-month-change']);
    });

    releaseMonth();
    await vi.waitFor((): void => {
      expect(snapshots.get('region-dept-metrics')).toMatchObject({
        status: 'ready',
        totalCount: 2,
        rows: [
          expect.objectContaining({
            'region-dept-name': '中国区',
            'net-discount-rate': 0.85,
            'net-discount-month-change': 1.2,
          }),
          expect.objectContaining({
            'region-dept-name': '拉美',
            'net-discount-rate': 0.78,
            'net-discount-month-change': -0.5,
          }),
        ],
      });
    });
    expect(stream.getScreenProgress?.('region-dept-metrics')).toBeUndefined();
  } finally {
    stop();
  }
});
