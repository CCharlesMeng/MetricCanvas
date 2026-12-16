import { readFileSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { describe, expect, it, afterAll, beforeAll, vi, afterEach, beforeEach } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import { parsePage } from '../packages/page/src/index';
import {
  flattenPageComponents,
  resolveDataSourceFields,
  tableColumnLeaves,
  type DataSnapshot,
  type TableComponent,
  isQueryDataSource,
  type DataSource,
  type FieldValue,
  type Row,
} from '../packages/page/src/internal';
import {
  createSourceProgram,
  initialFilterValues,
  type SourceUpdate,
  computedSnapshots,
  resolveQueryResultInputs,
  type SourceRead,
} from '../packages/data-execution/src/runtime';
import { normalizeQueryRows } from '../packages/page/src/query/query-rows';
import { applyComputation } from '../packages/data-execution/src/compute';
import {
  projectTableRows,
  alignedCellText,
} from '../packages/engine/widgets/src/components/table/model/rows';
import {
  createPartnerHealthUnionPreview,
  partnerHealthUnionGateway,
} from '../apps/playground/fixtures/organization-union/gateway';
import { pageExternalInputs } from '../apps/playground/fixtures/preview-inputs';
import mock from '../apps/playground/fixtures/organization-union/mock.json';
import {
  parsePage as __m_parsePage_2,
  parsePage as __m_parsePage_3,
  parsePage as __m_parsePage_4,
} from '../packages/page/src';
import { createDqeGateway } from '../packages/data-execution/src/dqe/dqe';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../tools/dqe-sim/src/server';
import document from './fixtures/partner-health/page-20261102.json';
import { type JsonObject } from '../packages/page/src/query';
import { orchestrate, type PageDataSnapshots } from '../packages/engine/runtime/src/orchestrator';
import { barOption } from '../packages/engine/widgets/src/components/bar-chart/options';
import { createFilterState } from '../packages/engine/runtime/src/filter-state';
import { type RuntimeDataGateway } from '../packages/data-execution/src/ports';
import { compilePresentation } from '../packages/engine/runtime/src/presentation';
import {
  partnerHealthResult,
  createPartnerHealthPreview,
  type PartnerHealthQuery,
} from './fixtures/partner-health/gateway';
import { scoreMetrics } from './fixtures/partner-health/data';
import { fieldValue } from '../packages/engine/widgets/src/shared/component-data';

describe('partner-health-union', (): void => {
  // 冻结的2026-11-02计分/仿真契约回归；不作为已迁移业务页当前口径的验收。
  const document: typeof import('./fixtures/partner-health/page-20261102.json') = JSON.parse(
    readFileSync('tests/fixtures/partner-health/page-20261102.json', 'utf8'),
  );
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;

  async function readScores(grain: string, state = 'ready'): Promise<{ table: TableComponent; sourceId: string; snapshot: DataSnapshot | undefined }> {
    const table = flattenPageComponents(page).find(
      (c): boolean => c.id === `${grain}-table`,
    ) as TableComponent;
    const sourceId = table.data.main;
    const program = createSourceProgram(page, {
      gateway: createPartnerHealthUnionPreview(state).dataGateway,
    });
    let snapshot: DataSnapshot | undefined;
    try {
      for await (const update of program.read({
        roots: [sourceId],
        conditions: initialFilterValues(page.filters ?? []),
        freshness: 'refresh',
      })) {
        if (update.sourceId === sourceId) {
          snapshot = update.snapshot;
        }
      }
    } finally {
      program.dispose();
    }
    return { table, sourceId, snapshot };
  }

  describe('partner-health 正式页面使用完整组织并集', (): void => {
    it.each(['region', 'representative'])(
      '%s：1/10/13 => 15，缺项 —、真实0和负数保留',
      async (grain): Promise<void> => {
        const { table, sourceId, snapshot } = await readScores(grain);
        const fixture = grain === 'representative' ? mock.representative : mock;
        const prefix = grain === 'representative' ? 'REP' : 'ORG';
        expect(snapshot?.status).toBe('ready');
        if (snapshot?.status !== 'ready') {
          throw Error(JSON.stringify(snapshot));
        }
        expect(snapshot.rows.map((r): FieldValue => r.region).sort()).toEqual(fixture.expectedOrganizations);
        expect(snapshot.totalCount).toBe(15);
        const rows = new Map(snapshot.rows.map((row): [FieldValue, Row] => [row.region, row]));
        for (const [id, total] of Object.entries(fixture.expectedSelectedTotals)) {
          expect(rows.get(id)?.['total-score']).toBe(total);
        }
        expect(rows.get(`${prefix}-03`)).toMatchObject({
          'perception-willingness': null,
          'satisfaction-evaluation': null,
          'total-score': 0,
        });
        expect(rows.get(`${prefix}-01`)?.['perception-feedback']).toBe(0);
        expect(rows.get(`${prefix}-06`)?.['risk-control']).toBeNull();
        const data = {
          main: { fields: resolveDataSourceFields(page.dataSources[sourceId]), snapshot },
        };
        const aligned = projectTableRows(data, table.props);
        const columns = tableColumnLeaves(table.props.columns);
        const total = requiredFixture(columns.find(
          (c): boolean =>
            typeof c.field === 'object' && 'field' in c.field && c.field.field === 'total-score',
        ), 'columns entry');
        expect(
          alignedCellText(
            total.field,
            data,
            requiredFixture(aligned.find((r): boolean => r.main.region === `${prefix}-03`), 'aligned entry'),
          ),
        ).toBe('0');
        const missing = requiredFixture(columns.find(
          (c): boolean =>
            typeof c.field === 'object' &&
            'field' in c.field &&
            c.field.field === 'satisfaction-evaluation',
        ), 'columns entry');
        expect(
          alignedCellText(
            missing.field,
            data,
            requiredFixture(aligned.find((r): boolean => r.main.region === `${prefix}-04`), 'aligned entry'),
          ),
        ).toBe('—');
      },
    );
    it.each([
      ['emptyMain', 14],
      ['empty', 0],
    ])('%s 不依赖主查询构造行集合', async (state, count): Promise<void> => {
      const { snapshot } = await readScores('region', state);
      expect(snapshot?.status).toBe(count ? 'ready' : 'empty');
      expect(snapshot && 'totalCount' in snapshot ? snapshot.totalCount : undefined).toBe(count);
    });
    it.each(['error', 'truncated', 'duplicate'])('%s 保持错误，不冒充缺项零分', async (state): Promise<void> => {
      expect((await readScores('region', state)).snapshot?.status).toBe('error');
    });
    it('Mock 入口明确隔离；正式查询不被模拟网关接管', (): void => {
      expect(pageExternalInputs('partner-health')).toBeUndefined();
      expect(pageExternalInputs('partner-health-union-null-probe')).toBe('organization-union');
      const real = {
        async fetchData(): Promise<{ rows: never[] }> {
          return { rows: [] };
        },
      };
      expect(partnerHealthUnionGateway('partner-health', real)).toBe(real);
      const preview: { dataSources: Record<string, object>; sections: object[] } = JSON.parse(
        readFileSync(
          'apps/playground/fixtures/organization-union/partner-health-union-null-probe.json',
          'utf8',
        ),
      );
      for (const [id, source] of Object.entries(document.dataSources)) {
        if (id !== 'health-overview') {
          expect(preview.dataSources[id]).toEqual(source);
        }
      }
      expect(document.dataSources['health-overview'].compute[0]).toMatchObject({
        op: 'unionKeys',
        keys: ['china-overseas'],
      });
      expect(preview.dataSources).toEqual(document.dataSources);
      expect(preview.sections).toEqual(document.sections);
    });
  });

  describe('DQE 数字归一化与展示', (): void => {
    it.each([
      [0, '0', 5],
      [null, '—', 5],
      ['', '—', 5],
      ['   ', '—', 5],
      ['0', '0', 5],
      [-2, '-2', 3],
      ['坏值', '坏值', 5],
    ])('%s 的显示和求和', (input, text, total): void => {
      const fields = { score: { type: 'number', role: 'measure', queryField: '得分' } } as const;
      const result = normalizeQueryRows([{ 得分: input }], fields);
      if (!result.ok) {
        throw Error(JSON.stringify(result.issues));
      }
      const snapshot = {
        status: 'ready' as const,
        rows: result.rows,
        ...(result.cellFallbacks ? { cellFallbacks: result.cellFallbacks } : {}),
      };
      const data = { main: { fields, snapshot } };
      const aligned = projectTableRows(data, { columns: [{ field: 'score' }] });
      expect(
        alignedCellText(
          { data: 'main', field: 'score', format: 'number-1', missingText: '--' },
          data,
          aligned[0],
        ),
      ).toBe(text);
      const computed = applyComputation(
        [{ op: 'sumFields', fields: ['score', 'other'], output: 'total', onMissing: 'zero' }],
        result.rows.map((row): { other: number } => ({ ...row, other: 5 })),
      );
      expect(computed[0].total).toBe(total);
      if (input === '坏值') {
        expect(result.warnings?.[0].code).toBe('INVALID_NUMERIC_VALUE');
      }
    });
    it('省略数值属性保留空值，省略维度属性仍是映射错误', (): void => {
      expect(
        normalizeQueryRows([{}], {
          score: { type: 'number', role: 'measure', queryField: '得分' },
        }),
      ).toMatchObject({
        ok: true,
        rows: [{ score: null }],
        warnings: [{ code: 'MISSING_NUMERIC_QUERY_FIELD', fieldId: 'score', count: 1 }],
      });
      expect(
        normalizeQueryRows([{}], {
          region: { type: 'string', role: 'dimension', queryField: '地区部' },
        }),
      ).toMatchObject({
        ok: false,
        issues: [{ code: 'MISSING_QUERY_FIELD', fieldId: 'region' }],
      });
    });
  });
});

describe('partner-health-http', (): void => {
  const parsePage = __m_parsePage_2;
  // 冻结的2026-11-02计分/仿真契约回归；不作为已迁移业务页当前口径的验收。
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error('Invalid fixture page');
  }
  const page = parsed.page;
  function httpGateway(config: Parameters<typeof createDqeGateway>[0]): RuntimeDataGateway {
    const candidates = createPartnerHealthUnionPreview().dataGateway;
    return {
      ...createDqeGateway(config),
      fetchDimensionValues: candidates.fetchDimensionValues,
      fetchFilterCandidates: candidates.fetchFilterCandidates,
    };
  }
  function isOverviewItem(item: JsonObject): boolean {
    const fields = item.output_fields ?? item.output_dims;
    return (
      Array.isArray(fields) &&
      fields.includes('国内或海外') &&
      !fields.includes('地区部') &&
      !fields.includes('代表处')
    );
  }
  const server = createDqeSimServer({ logger: false });
  let endpoint = '';
  beforeAll(async (): Promise<void> => {
    await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}${DQE_EXECUTE_PATH}`;
    vi.spyOn(console, 'warn').mockImplementation((): void => {});
  });
  afterAll(async (): Promise<void> => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise<void>((resolve): typeof server => server.close((): void => resolve()));
  });

  it.each(['ready', 'zeroTotal'])('%s：真实 HTTP 回执经过查询运行时得到15行并集', async (state): Promise<void> => {
    const gateway = httpGateway({ endpoint: `${endpoint}?fixture=partner-health&state=${state}` });
    const program = createSourceProgram(page, { gateway });
    const updates = new Map<string, SourceUpdate>();
    try {
      for await (const update of program.read({
        roots: ['health-scores-region', 'health-scores-representative', 'health-overview'],
        conditions: initialFilterValues(page.filters ?? []),
      })) {
        updates.set(update.sourceId, update);
      }
      for (const grain of ['region', 'representative']) {
        const prefix = grain === 'representative' ? 'REP' : 'ORG';
        const snapshot = updates.get(`health-scores-${grain}`)?.snapshot;
        expect(snapshot).toMatchObject({ status: 'ready', totalCount: 15 });
        if (snapshot?.status !== 'ready') {
          throw Error(JSON.stringify(snapshot));
        }
        expect(snapshot.rows.find((row): boolean => row.region === `${prefix}-01`)).toMatchObject({
          'perception-feedback': 0,
        });
        expect(snapshot.rows.find((row): boolean => row.region === `${prefix}-03`)).toMatchObject({
          'satisfaction-evaluation': null,
          'total-score': 0,
        });
        expect(snapshot.rows.find((row): boolean => row.region === `${prefix}-15`)).toMatchObject({
          'total-score': grain === 'representative' ? 5 : 10,
        });
      }
      expect(updates.get('health-overview')?.snapshot).toMatchObject({
        status: 'ready',
        rows: [expect.objectContaining({ 'total-score': 35 })],
      });
      const counts = [
        'voice-closure-score',
        'customer-eval-score',
        'perception-willingness-score',
      ].map((id): DataSnapshot | undefined => updates.get(`${id}-region`)?.raw);
      expect(
        counts.map((snapshot): number | undefined =>
          snapshot && 'rows' in snapshot ? snapshot.rows?.length : undefined,
        ),
      ).toEqual([1, 10, 13]);
      if (state === 'zeroTotal') {
        for (const snapshot of counts) {
          expect(snapshot).toMatchObject({ totalCount: 0 });
        }
      }
    } finally {
      program.dispose();
    }
  });

  it('未知查询不会由 HTTP Mock 冒充成功', async (): Promise<void> => {
    const response = await fetch(`${endpoint}?fixture=partner-health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dsl_list: [{ output_metrics: ['unknown'] }] }),
    });
    expect(await response.json()).toMatchObject({
      results: [{ code: 'DQE_SIM_UNSUPPORTED_QUERY' }],
    });
  });

  it('三种粒度按独立请求执行、查询不重复，顶部对象只投影得分和国内或海外', async (): Promise<void> => {
    const batches: JsonObject[][] = [];
    const gateway = httpGateway({
      endpoint: `${endpoint}?fixture=partner-health`,
      fetchImpl: async (input, init): Promise<Response> => {
        batches.push(JSON.parse(String(init?.body)).dsl_list);
        return fetch(input, init);
      },
    });
    const program = createSourceProgram(page, { gateway });
    try {
      for await (const _update of program.read({
        roots: ['health-overview', 'health-scores-region', 'health-scores-representative'],
        conditions: initialFilterValues(page.filters ?? []),
      })) {
        /* Drain the shared execution. */
      }
      const items = batches.flat();
      expect(items).toHaveLength(33);
      expect(new Set(items.map((item): string => JSON.stringify(item))).size).toBe(33);
      expect(batches).toHaveLength(33);
      expect(batches.every((batch): boolean => batch.length === 1)).toBe(true);
      const overview = items.filter(isOverviewItem);
      expect(overview).toHaveLength(11);
      expect(JSON.stringify(overview)).not.toContain('data_site_type');
      const objects = overview.filter((item): boolean => item.query_type === 'object');
      expect(objects).toHaveLength(4);
      expect(objects).toContainEqual({
        query_type: 'object',
        object_type: 'Partner Health/Custormer Partner Evaluation Score',
        output_fields: ['客户对伙伴的评价得分', '国内或海外'],
        filter: {
          fields: [{ field_name: '国内或海外', value_list: ['国内', '海外'], operator: '=' }],
        },
        order: {},
      });
      for (const object of objects) {
        expect(object.filter).toEqual({
          fields: [{ field_name: '国内或海外', value_list: ['国内', '海外'], operator: '=' }],
        });
      }
    } finally {
      program.dispose();
    }
  });

  it('顶部中国区与海外切换复用两组整体结果，不重发顶部请求', async (): Promise<void> => {
    const items: JsonObject[] = [];
    const gateway = httpGateway({
      endpoint: `${endpoint}?fixture=partner-health&state=zeroTotal`,
      fetchImpl: async (input, init): Promise<Response> => {
        items.push(...JSON.parse(String(init?.body)).dsl_list);
        return fetch(input, init);
      },
    });
    const filters = createFilterState(initialFilterValues(page.filters ?? []));
    const stream = orchestrate(page, gateway, filters);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    try {
      await vi.waitFor((): void =>
        expect(snapshots.get('health-overview')).toMatchObject({
          status: 'ready',
          rows: [expect.objectContaining({ 'total-score': 35 })],
        }),
      );
      await vi.waitFor((): void => expect(snapshots.get('health-scores-region')?.status).toBe('ready'));
      await vi.waitFor((): void =>
        expect(snapshots.get('health-scores-representative')?.status).toBe('ready'),
      );
      expect(items.filter(isOverviewItem)).toHaveLength(11);
      const originalCalls = items.length;
      const originalRegion = snapshots.get('health-scores-region');
      const originalRepresentative = snapshots.get('health-scores-representative');
      filters.write('china-overseas', {
        type: 'dimension',
        dimension: 'china-overseas',
        values: ['海外'],
      });
      await vi.waitFor((): void =>
        expect(snapshots.get('health-overview')).toMatchObject({
          status: 'ready',
          rows: [expect.objectContaining({ 'total-score': 30 })],
        }),
      );
      expect(items.filter(isOverviewItem)).toHaveLength(11);
      expect(items).toHaveLength(originalCalls);
      expect(snapshots.get('health-scores-region')).toEqual(originalRegion);
      expect(snapshots.get('health-scores-representative')).toEqual(originalRepresentative);
      filters.write('china-overseas', {
        type: 'dimension',
        dimension: 'china-overseas',
        values: ['中国区'],
      });
      await vi.waitFor((): void =>
        expect(snapshots.get('health-overview')).toMatchObject({
          status: 'ready',
          rows: [expect.objectContaining({ 'total-score': 35 })],
        }),
      );
      expect(items.filter(isOverviewItem)).toHaveLength(11);
    } finally {
      stop();
    }
  });

  it.each([
    {
      level: 'region-dept',
      value: 'ORG-06',
      field: '地区部',
      regions: ['ORG-06'],
      representatives: ['REP-04', 'REP-05', 'REP-06'],
    },
    {
      level: 'representative',
      value: 'REP-06',
      field: '代表处',
      regions: ['ORG-06'],
      representatives: ['REP-06'],
    },
  ])('$field 节点通过真实HTTP下推对应组织谓词', async (scope): Promise<void> => {
    const items: JsonObject[] = [];
    const gateway = httpGateway({
      endpoint: `${endpoint}?fixture=partner-health&state=zeroTotal`,
      fetchImpl: async (input, init): Promise<Response> => {
        items.push(...JSON.parse(String(init?.body)).dsl_list);
        return fetch(input, init);
      },
    });
    const conditions = initialFilterValues(page.filters ?? []);
    conditions.set('region', {
      type: 'dimension',
      dimension: scope.level,
      level: scope.level,
      values: [scope.value],
    });
    const program = createSourceProgram(page, { gateway });
    const updates = new Map<string, SourceUpdate>();
    try {
      for await (const update of program.read({
        roots: ['health-scores-region', 'health-scores-representative'],
        conditions,
      })) {
        updates.set(update.sourceId, update);
      }
      const region = updates.get('health-scores-region')?.snapshot;
      const representative = updates.get('health-scores-representative')?.snapshot;
      if (region?.status !== 'ready' || representative?.status !== 'ready') {
        throw Error(JSON.stringify([region, representative]));
      }
      expect(region.rows.map((row): FieldValue => row.region)).toEqual(scope.regions);
      expect(representative.rows.map((row): FieldValue => row.region)).toEqual(scope.representatives);
      expect(items).toHaveLength(22);
      for (const item of items) {
        expect(JSON.stringify(item.filter)).toContain(scope.field);
        expect(JSON.stringify(item.filter)).toContain(scope.value);
        expect(JSON.stringify(item.filter)).not.toContain('国内或海外');
      }
    } finally {
      program.dispose();
    }
  });

  it('图表和表格页签切换复用已加载的同一份代表处结果', async (): Promise<void> => {
    const components = flattenPageComponents(page);
    const chart = components.find((component): boolean => component.id === 'representative-chart');
    const table = components.find((component): boolean => component.id === 'representative-table');
    if (chart?.type !== 'barChart' || table?.type !== 'table') {
      throw Error('缺少正式页面组件');
    }
    expect(chart.data.main).toBe('health-scores-representative');
    expect(table.data.main).toBe(chart.data.main);
    const bodies: string[] = [];
    const gateway = httpGateway({
      endpoint: `${endpoint}?fixture=partner-health&state=zeroTotal`,
      fetchImpl: async (input, init): Promise<Response> => {
        bodies.push(String(init?.body));
        return fetch(input, init);
      },
    });
    const stream = orchestrate(page, gateway);
    let snapshots: PageDataSnapshots = new Map();
    const stop = stream.subscribe((next): PageDataSnapshots => (snapshots = next));
    try {
      await vi.waitFor((): void => expect(snapshots.get('health-scores-region')?.status).toBe('ready'));
      await vi.waitFor((): void =>
        expect(snapshots.get('health-scores-representative')?.status).toBe('ready'),
      );
      const initialCalls = bodies.length;
      stream.setActiveTabs({
        'regional-comparison-tabs': 'representative',
        'detail-tabs': 'region',
      });
      await vi.waitFor((): void => expect(snapshots.get(chart.data.main)?.status).toBe('ready'));
      expect(bodies.join('')).toContain('代表处');
      expect(bodies).toHaveLength(initialCalls);
      const shared = snapshots.get(chart.data.main);
      if (shared?.status !== 'ready') {
        throw Error('代表处结果未就绪');
      }
      const data = {
        main: {
          fields: resolveDataSourceFields(page.dataSources[chart.data.main]),
          snapshot: shared,
        },
      };
      const option = barOption(data, chart.props);
      expect(option.xAxis).toMatchObject({ data: shared.rows.map((row): FieldValue => row.region) });
      expect(option.series).toMatchObject([
        {
          data: shared.rows.map(
            (row): NonNullable<FieldValue> | undefined => row['perception-score'] ?? undefined,
          ),
        },
        {
          data: shared.rows.map(
            (row): NonNullable<FieldValue> | undefined => row['satisfaction-score'] ?? undefined,
          ),
        },
        {
          data: shared.rows.map(
            (row): NonNullable<FieldValue> | undefined => row['contribution-score'] ?? undefined,
          ),
        },
        {
          data: shared.rows.map(
            (row): NonNullable<FieldValue> | undefined => row['risk-score'] ?? undefined,
          ),
        },
      ]);
      expect(shared.rows).toContainEqual(
        expect.objectContaining({ region: 'REP-12', 'perception-score': 9 }),
      );
      const calls = bodies.length;
      stream.setActiveTabs({
        'regional-comparison-tabs': 'representative',
        'detail-tabs': 'representative',
      });
      expect(snapshots.get(table.data.main)).toBe(shared);
      expect(bodies).toHaveLength(calls);
      stream.setActiveTabs({
        'regional-comparison-tabs': 'region',
        'detail-tabs': 'representative',
      });
      expect(snapshots.get('health-scores-region')).toMatchObject({
        status: 'ready',
        totalCount: 15,
      });
      stream.setActiveTabs({
        'regional-comparison-tabs': 'representative',
        'detail-tabs': 'representative',
      });
      expect(snapshots.get(chart.data.main)).toBe(shared);
      expect(bodies).toHaveLength(calls);
    } finally {
      stop();
    }
  });

  it.each(['中国区', '海外'])('%s：下方对象查询保留组织粒度且不消费顶部范围', async (scope): Promise<void> => {
    const items: JsonObject[] = [];
    const gateway = httpGateway({
      endpoint: `${endpoint}?fixture=partner-health`,
      fetchImpl: async (input, init): Promise<Response> => {
        items.push(...JSON.parse(String(init?.body)).dsl_list);
        return fetch(input, init);
      },
    });
    const conditions = initialFilterValues(page.filters ?? []);
    conditions.set('china-overseas', {
      type: 'dimension',
      dimension: 'china-overseas',
      values: [scope],
    });
    const program = createSourceProgram(page, { gateway });
    const snapshots = new Map<string, SourceUpdate>();
    try {
      for await (const update of program.read({
        roots: ['health-scores-region', 'health-scores-representative'],
        conditions,
      })) {
        snapshots.set(update.sourceId, update);
      }
      const objects = items.filter((item): boolean => item.query_type === 'object');
      expect(objects).toHaveLength(8);
      for (const item of objects) {
        expect(item.output_fields).not.toContain('国内或海外');
        expect(item.output_fields).not.toContain('data_site_type');
        expect(item.filter).toEqual({ fields: [] });
      }
      const customer = objects.find(
        (item): boolean =>
          item.object_type === 'Partner Health/Custormer Partner Evaluation Score' &&
          Array.isArray(item.output_fields) &&
          item.output_fields.includes('地区部'),
      );
      expect(customer?.output_fields).toEqual(['地区部', '客户对伙伴的评价得分']);
      expect(snapshots.get('health-scores-region')?.snapshot).toMatchObject({
        status: 'ready',
        totalCount: 15,
      });
      expect(snapshots.get('health-scores-representative')?.snapshot).toMatchObject({
        status: 'ready',
        totalCount: 15,
      });
    } finally {
      program.dispose();
    }
  });
});

describe('partner-health-overview', (): void => {
  const parsePage = __m_parsePage_3;
  // 冻结的2026-11-02计分/仿真契约回归；不作为已迁移业务页当前口径的验收。
  const document: typeof import('./fixtures/partner-health/page-20261102.json') = JSON.parse(
    readFileSync('tests/fixtures/partner-health/page-20261102.json', 'utf8'),
  );
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;

  type OverviewResult = {
    snapshot: DataSnapshot | undefined;
    requests: Array<{ sourceId: string; body: unknown }>;
    updates: Map<string, SourceUpdate>;
  };

  async function readOverview(scope: string, state = 'ready'): Promise<OverviewResult> {
    const preview = createPartnerHealthUnionPreview(state);
    const program = createSourceProgram(page, { gateway: preview.dataGateway });
    const conditions = initialFilterValues(page.filters ?? []);
    conditions.set('china-overseas', {
      type: 'dimension',
      dimension: 'china-overseas',
      values: [scope],
    });
    let snapshot: DataSnapshot | undefined;
    const updates = new Map<string, SourceUpdate>();
    try {
      for await (const update of program.read({
        roots: ['health-overview'],
        conditions,
        freshness: 'refresh',
      })) {
        updates.set(update.sourceId, update);
        if (update.sourceId === 'health-overview') {
          snapshot = update.snapshot;
        }
      }
    } finally {
      program.dispose();
    }
    return { snapshot, requests: preview.requests, updates };
  }

  describe('顶部中国区/海外整体记录的合成验收', (): void => {
    it.each(['中国区', '海外'] as const)(
      '%s 从一次取回的国内/海外整体记录选取分数',
      async (scope): Promise<void> => {
        const { snapshot, requests } = await readOverview(scope);
        expect(snapshot?.status).toBe('ready');
        if (snapshot?.status !== 'ready') {
          throw Error(JSON.stringify(snapshot));
        }
        expect(snapshot.rows).toHaveLength(1);
        expect(snapshot.rows[0]).toMatchObject(mock.overview.expected[scope]);
        expect(requests).toHaveLength(11);
        for (const request of requests) {
          expect(request.sourceId).toMatch(/-overview$/);
          const body = request.body as { dsl_list: Record<string, unknown>[] };
          const item = body.dsl_list[0];
          expect(item.output_fields ?? item.output_dims).toContain('国内或海外');
          expect(item.output_fields ?? item.output_dims).not.toContain('地区部');
          expect(JSON.stringify(item)).not.toContain('data_site_type');
          expect(JSON.stringify(item.filter)).toContain('国内');
          expect(JSON.stringify(item.filter)).toContain('海外');
        }
      },
    );
    it('缺项保留null，真实0保留，负分直接参与计算', async (): Promise<void> => {
      const { snapshot, updates } = await readOverview('中国区');
      expect(snapshot?.status).toBe('ready');
      if (snapshot?.status !== 'ready') {
        throw Error(JSON.stringify(snapshot));
      }
      expect(snapshot.rows[0]).toMatchObject({
        'satisfaction-score': null,
        'risk-score': -2,
        'total-score': 35,
      });
      expect(updates.get('voice-closure-score-overview')?.raw).toMatchObject({
        status: 'ready',
        rows: expect.arrayContaining([
          expect.objectContaining({ 'china-overseas': '国内', 'closure-rate': 0 }),
        ]),
      });
      expect(updates.get('contribution-business-score-overview')?.raw).toMatchObject({
        status: 'ready',
        rows: expect.arrayContaining([
          expect.objectContaining({ 'china-overseas': '国内', 'contribution-business-rate': null }),
        ]),
      });
    });
    it('全缺项：单项与分类空，总分0', async (): Promise<void> => {
      const { snapshot } = await readOverview('海外', 'overviewMissing');
      expect(snapshot?.status).toBe('ready');
      if (snapshot?.status !== 'ready') {
        throw Error(JSON.stringify(snapshot));
      }
      expect(snapshot.rows[0]).toMatchObject({
        'perception-score': null,
        'satisfaction-score': null,
        'contribution-score': null,
        'risk-score': null,
        'total-score': 0,
      });
    });
    it('真实全0：5张卡均为0', async (): Promise<void> => {
      const { snapshot } = await readOverview('中国区', 'overviewZero');
      expect(snapshot?.status).toBe('ready');
      if (snapshot?.status !== 'ready') {
        throw Error(JSON.stringify(snapshot));
      }
      expect(snapshot.rows[0]).toMatchObject({
        'perception-score': 0,
        'satisfaction-score': 0,
        'contribution-score': 0,
        'risk-score': 0,
        'total-score': 0,
      });
    });
    it('成功无记录为空态，不制造整体记录或零分', async (): Promise<void> => {
      expect((await readOverview('中国区', 'empty')).snapshot?.status).toBe('empty');
    });
    it.each(['error', 'duplicate', 'truncated'])('%s 不输出部分或伪造整体分数', async (state): Promise<void> => {
      expect((await readOverview('海外', state)).snapshot?.status).toBe('error');
    });
    it('保留正式页顶部布局，5张卡缺项均显式为--', (): void => {
      const presentation = compilePresentation(page).evaluate({
        filters: initialFilterValues(page.filters ?? []),
      });
      const cards = flattenPageComponents({ ...page, sections: presentation.sections }).filter(
        (component): component is Extract<typeof component, { type: 'metricCard' }> =>
          component.type === 'metricCard',
      );
      expect(cards).toHaveLength(5);
      for (const card of cards) {
        if (card.type !== 'metricCard') {
          throw Error('非指标卡');
        }
        expect(card.data.main).toBe('health-overview');
        if (card.props.variant !== 'compactStack') {
          throw Error('非预期指标卡形态');
        }
        expect(card.props.rows[0].valueField).toMatchObject({ missingText: '--' });
      }
    });
  });
});

describe('partner-health-preview', (): void => {
  // 冻结原得分计算修订；用户覆盖业务页面不应改变已有计算能力的回归输入。
  const document: typeof import('./fixtures/partner-health-scoring.json') = JSON.parse(
    readFileSync('tests/fixtures/partner-health-scoring.json', 'utf8'),
  );
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const source = parsed.page.dataSources['health-overview'];
  function query(
    dims: string[] = [],
    field = 'data_site_type',
    values = ['中国区'],
    start = '2026-10',
  ): PartnerHealthQuery {
    return {
      output_dims: dims,
      output_metrics: scoreMetrics,
      filter: {
        dims: values.length ? [{ dim_name: field, dim_value_list: values }] : [],
        time: { start },
      },
    };
  }
  function computed(item: PartnerHealthQuery): ReturnType<typeof applyComputation> {
    const response = partnerHealthResult(item);
    const rows = response.data.map((raw): { [k: string]: string | number | null } =>
      Object.fromEntries(
        Object.entries(source.fields)
          .filter(([, field]): boolean => 'queryField' in field)
          .map(([id, field]): [string, string | number | null] => [
            id,
            'queryField' in field && typeof field.queryField === 'string'
              ? raw[field.queryField]
              : null,
          ]),
      ),
    );
    return applyComputation(requiredFixture(source.compute, 'compute'), rows);
  }

  describe('伙伴健康度完整预览使用页面协议', (): void => {
    it('模拟原始指标与实际页面查询一致，由页面计算总分', (): void => {
      expect(
        document.dataSources['health-overview'].source.query.body.dsl_list[0].output_metrics,
      ).toEqual(scoreMetrics);
      const raw = partnerHealthResult(query()).data[0];
      expect(raw).not.toHaveProperty('total-score');
      expect(computed(query())[0]).toMatchObject({
        'perception-score': 25.5,
        'satisfaction-score': 26,
        'risk-score': -2,
      });
      expect(computed(query())[0]['total-score']).toBeCloseTo(81.3);
      expect(computed(query([], 'data_site_type', ['海外']))[0]['total-score']).toBeCloseTo(70.8);
    });
    it('按地区部/代表处切分，组织筛选真正限制结果集合', (): void => {
      expect(partnerHealthResult(query(['地区部'])).data.map((row): string | number | null => row['地区部'])).toEqual([
        '华东地区部',
        '华南地区部',
      ]);
      expect(partnerHealthResult(query(['地区部'], 'data_site_type', [])).data).toHaveLength(4);
      expect(
        partnerHealthResult(query(['rep_office_name_cn_fin'], '地区部', ['华东地区部'])).data.map(
          (row): string | number | null => row.rep_office_name_cn_fin,
        ),
      ).toEqual(['上海代表处', '杭州代表处']);
      expect(
        computed(query([], 'rep_office_name_cn_fin', ['上海代表处']))[0]['total-score'],
      ).toBeCloseTo(89.4);
    });
    it('部分缺项和全部缺项经过真实页面compute归零；空范围不造行', (): void => {
      expect(
        computed(query([], 'rep_office_name_cn_fin', ['广州代表处']))[0][
          'csp-customer-payment-ratio'
        ],
      ).toBe(0);
      expect(
        computed(query([], 'rep_office_name_cn_fin', ['智利代表处（全缺项示例）']))[0],
      ).toMatchObject({ 'perception-score': 0, 'contribution-score': 0, 'total-score': 0 });
      expect(partnerHealthResult(query([], '地区部', ['不存在'])).data).toEqual([]);
    });
    it('年份/月变化改变源分数；候选值来自同一组织字典', (): void => {
      expect(
        computed(query([], 'data_site_type', ['中国区'], '2026-09'))[0]['total-score'],
      ).not.toBe(computed(query())[0]['total-score']);
      expect(
        computed(query([], 'data_site_type', ['中国区'], '2025-10'))[0]['total-score'],
      ).not.toBe(computed(query())[0]['total-score']);
      expect(
        partnerHealthResult({ output_dims: ['region_dept_name_cn'], output_metrics: [] }).data,
      ).toHaveLength(4);
      expect(
        partnerHealthResult({ output_dims: ['rep_office_name_cn_fin'], output_metrics: [] }).data,
      ).toHaveLength(8);
    });
    it('测试夹具不接管业务入口，不为未知查询伪造成功', async (): Promise<void> => {
      expect(pageExternalInputs('partner-health')).toBeUndefined();
      expect(partnerHealthResult({ output_dims: [], output_metrics: ['未知指标'] }).code).toBe(
        'DQE_SIM_UNSUPPORTED_QUERY',
      );
      const controller = new AbortController();
      controller.abort();
      await expect(
        createPartnerHealthPreview().dataGateway.fetchDimensionValues('geo_pc_name_cn', {
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ code: 'DQE_CANCELLED' });
    });
  });
});

describe('partner-health-scope', (): void => {
  const parsePage = __m_parsePage_4;
  // 冻结的2026-11-02计分/仿真契约回归；不作为已迁移业务页当前口径的验收。
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;

  it.each([
    {
      label: '全球',
      level: 'region-dept',
      values: [],
      source: 'health-overview',
      total: 35,
      tabs: ['region', 'representative'],
      buttons: true,
    },
    {
      label: '地区部',
      level: 'region-dept',
      values: ['ORG-06'],
      source: 'health-scores-region',
      total: 6,
      tabs: ['representative'],
      buttons: false,
    },
    {
      label: '代表处',
      level: 'representative',
      values: ['REP-06'],
      source: 'health-scores-representative',
      total: 3,
      tabs: ['representative'],
      buttons: false,
    },
  ])('$label 的指标卡、图表页签和表格页签符合组织视角', async (scope): Promise<void> => {
    const filters = initialFilterValues(page.filters ?? []);
    filters.set('region', {
      type: 'dimension',
      dimension: scope.level,
      level: scope.level,
      values: scope.values,
    });
    const presentation = compilePresentation(page).evaluate({ filters });
    const visible = flattenPageComponents({ ...page, sections: presentation.sections });
    const cards = visible.filter(
      (component): component is Extract<typeof component, { type: 'metricCard' }> =>
        component.type === 'metricCard',
    );
    expect(cards).toHaveLength(5);
    expect(cards.map((card): string => card.data?.main)).toEqual(Array(5).fill(scope.source));
    expect(presentation.component('china-overseas-buttons').eligible).toBe(scope.buttons);
    const chart = visible.find((component): boolean => component.id === 'regional-comparison-tabs');
    const table = visible.find((component): boolean => component.id === 'detail-tabs');
    if (chart?.type !== 'tabContainer' || table?.type !== 'tabContainer') {
      throw Error('缺少页签区域');
    }
    expect(chart.props.tabs.map((tab): string => tab.id)).toEqual(scope.tabs);
    expect(table.props.tabs.map((tab): string => tab.id)).toEqual(['region', 'representative']);
    const total = cards[0];
    if (total?.type !== 'metricCard' || total.props.variant !== 'compactStack') {
      throw Error('缺少总分卡');
    }
    const program = createSourceProgram(page, {
      gateway: createPartnerHealthUnionPreview('zeroTotal').dataGateway,
    });
    let snapshot: DataSnapshot | undefined;
    try {
      for await (const update of program.read({ roots: [scope.source], conditions: filters })) {
        if (update.sourceId === scope.source) {
          snapshot = update.snapshot;
        }
      }
      expect(snapshot?.status).toBe('ready');
      if (snapshot?.status !== 'ready') {
        throw Error(JSON.stringify(snapshot));
      }
      expect(snapshot.rows).toHaveLength(1);
      const data = {
        main: { fields: resolveDataSourceFields(page.dataSources[scope.source]), snapshot },
      };
      expect(fieldValue(total.props.rows[0].valueField, data)).toBe(scope.total);
      expect(snapshot.rows[0]['contribution-score']).toBe(scope.buttons ? 17 : null);
      expect(snapshot.rows[0]['risk-score']).toBe(scope.buttons ? -2 : null);
    } finally {
      program.dispose();
    }
  });

  it('清空代表处选择回到全球，仍保留两套图表与表格页签', (): void => {
    const filters = initialFilterValues(page.filters ?? []);
    filters.set('region', {
      type: 'dimension',
      dimension: 'representative',
      level: 'representative',
      values: [],
    });
    const presentation = compilePresentation(page).evaluate({ filters });
    expect(presentation.component('china-overseas-buttons').eligible).toBe(true);
    expect(presentation.component('total-score-card').eligible).toBe(true);
    const tabs = presentation.sections[1].components[0];
    if (tabs.type !== 'tabContainer') {
      throw Error('缺少图表页签');
    }
    expect(tabs.props.tabs).toHaveLength(2);
  });
});

describe('partner-health-zero-total', (): void => {
  // 冻结的2026-11-02计分/仿真契约回归；不作为已迁移业务页当前口径的验收。
  const parsed = parsePage(
    JSON.parse(readFileSync('tests/fixtures/partner-health/page-20261102.json', 'utf8')),
  );
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;

  beforeEach((): void => {
    vi.spyOn(console, 'warn').mockImplementation((): void => {});
    vi.spyOn(console, 'error').mockImplementation((): void => {});
  });
  afterEach((): typeof vi => vi.restoreAllMocks());

  async function readScores(
    grain: string,
    state: string,
    purpose: SourceRead['purpose'] = 'screen',
  ): Promise<{ snapshot: DataSnapshot | undefined; updates: Map<string, SourceUpdate> }> {
    const root = `health-scores-${grain}`;
    const program = createSourceProgram(page, {
      gateway: createPartnerHealthUnionPreview(state).dataGateway,
    });
    const updates = new Map<string, SourceUpdate>();
    try {
      for await (const update of program.read({
        roots: [root],
        conditions: initialFilterValues(page.filters ?? []),
        purpose,
      })) {
        updates.set(update.sourceId, update);
      }
      return { snapshot: updates.get(root)?.snapshot, updates };
    } finally {
      program.dispose();
    }
  }

  function rows(snapshot: DataSnapshot | undefined): Row[] {
    expect(snapshot?.status).toBe('ready');
    if (snapshot?.status !== 'ready') {
      throw Error(JSON.stringify(snapshot));
    }
    return snapshot.rows;
  }

  it.each(['region', 'representative'])(
    '%s：零总数响应仍生成组织、分类和总分，并保留原始计数诊断',
    async (grain): Promise<void> => {
      const expected = await readScores(grain, 'ready');
      const actual = await readScores(grain, 'zeroTotal');
      expect(rows(actual.snapshot)).toEqual(rows(expected.snapshot));
      expect(actual.snapshot).toMatchObject({ status: 'ready', totalCount: 15 });
      expect(
        rows(actual.snapshot).find(
          (row): boolean => row.region === (grain === 'representative' ? 'REP-06' : 'ORG-06'),
        )?.['total-score'],
      ).toBe(grain === 'representative' ? 3 : 6);
      const source = actual.updates.get(`perception-willingness-score-${grain}`);
      expect(source?.raw).toMatchObject({ status: 'ready', totalCount: 0 });
      expect(source?.initial).toBeUndefined();
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('TOTAL_COUNT_MISMATCH'),
        expect.objectContaining({ totalCount: 0, completeness: 'unverified' }),
      );
    },
  );

  it('兼容显示不会放宽对象完整读取的计数要求', async (): Promise<void> => {
    await expect(readScores('region', 'zeroTotal', 'complete')).rejects.toThrow(
      'object 完整结果行数超过 totalCount',
    );
  });

  it('对象主源和关联源均为零总数时可显示，但原始回执仍不能驱动结果绑定', (): void => {
    const source = page.dataSources['perception-willingness-score-region'];
    if (!isQueryDataSource(source)) {
      throw Error('测试需要对象查询');
    }
    const field = 'perception-willingness-rate';
    const primary: DataSource = {
      ...source,
      fields: { ...source.fields, joined: { type: 'number', role: 'measure' } },
      compute: [
        {
          op: 'joinAggregate',
          source: 'aux',
          keys: [{ local: 'region', foreign: 'region' }],
          values: [{ field, output: 'joined', aggregate: 'unique' }],
          onMissing: 'null',
        },
      ],
    };
    const sources = new Map([
      ['main', primary],
      ['aux', source],
    ]);
    const raw = new Map<string, DataSnapshot>([
      ['main', { status: 'ready', rows: [{ region: 'test-org', [field]: 0 }], totalCount: 0 }],
      ['aux', { status: 'ready', rows: [{ region: 'test-org', [field]: -2 }], totalCount: 0 }],
    ]);
    expect(
      computedSnapshots(sources, raw, undefined, { allowZeroTotal: true }).get('main'),
    ).toMatchObject({ status: 'ready', totalCount: 0, rows: [{ region: 'test-org', joined: -2 }] });
    expect(computedSnapshots(sources, raw).get('main')?.status).toBe('error');
    const consumer = structuredClone(source);
    consumer.source.query.resultBindings = [
      {
        source: 'aux',
        field: 'region',
        target: 'dimension',
        queryField: '组织',
        maxValues: 10,
      },
    ];
    expect(resolveQueryResultInputs(consumer, raw, sources)).toMatchObject({
      status: 'terminal',
      snapshot: { status: 'error' },
    });
  });
});
