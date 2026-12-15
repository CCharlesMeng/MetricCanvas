import { readFileSync } from 'node:fs';
import { expect, it, describe, vi } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import { parsePage } from '../packages/page/src';
import { flattenPageComponents, type FieldValue } from '../packages/page/src/internal';
import { initialFilterValues } from '../packages/data-execution/src/runtime';
import { compilePresentation } from '../packages/engine/runtime/src/presentation';
import { createTableController } from '../packages/engine/runtime-ui/src/table/controller';
import {
  parsePage as __m_parsePage_2,
  parsePage as __m_parsePage_3,
} from '../packages/page/src/index';
import { applyComputation } from '../packages/data-execution/src/compute';
import { barOption } from '../packages/engine/widgets/src/components/bar-chart/options';
import { capabilityFloorErrors } from '../packages/page/src/version';
import { createDqeGateway } from '../packages/engine/data-gateway/src/index';
import { type EffectiveQuery } from '../packages/page/src/query';
import { createPartnerHealthPreview, partnerHealthResult } from './fixtures/partner-health/gateway';

describe('partner-health-current-page', (): void => {
  const document: typeof import('../pages/partner-health.json') = JSON.parse(
    readFileSync('pages/partner-health.json', 'utf8'),
  );
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;

  it.each(['region-table', 'representative-table'])(
    '%s defaults to descending computed health score before pagination',
    (id): void => {
      const table = flattenPageComponents(page).find((component): boolean => component.id === id);
      if (table?.type !== 'table') {
        throw Error(`missing ${id}`);
      }
      const controller = createTableController(
        page,
        (): null => null,
        (): void => {},
      );
      try {
        const rows = [8, 2, 12, 4, 10, 6, 1, 9, 3, 11, 5, 7].map((score): { region: string; 'total-score': number } => ({
          region: `R${score}`,
          'total-score': score,
        }));
        expect(controller.present(table, rows).rows.map((row): FieldValue => row['total-score'])).toEqual([
          12, 11, 10, 9, 8, 7, 6, 5, 4, 3,
        ]);
        controller.page(table, 1);
        expect(controller.present(table, rows).rows.map((row): FieldValue => row['total-score'])).toEqual([
          2, 1,
        ]);
        controller.sort(table, [{ field: 'total-score', direction: 'asc' }]);
        expect(controller.present(table, rows).rows[0]['total-score']).toBe(1);
      } finally {
        controller.dispose();
      }
    },
  );

  it.each(['geo', 'region-dept', 'office'])(
    'explicit global selection at %s keeps regional comparison and overall cards',
    (level): void => {
      const filters = initialFilterValues(page.filters ?? []);
      filters.set('region', {
        type: 'dimension',
        dimension: 'geo-pc-code',
        level,
        values: ['全球'],
      });
      const projection = compilePresentation(page).evaluate({ filters });
      const components = flattenPageComponents({ ...page, sections: projection.sections });
      const tabs = components.find((component): boolean => component.id === 'regional-comparison-tabs');
      if (tabs?.type !== 'tabContainer') {
        throw Error('missing comparison tabs');
      }
      expect(tabs.props.tabs.map((tab): string => tab.id)).toEqual(['region', 'representative']);
      expect(
        components
          .filter(
            (component): component is Extract<typeof component, { type: 'metricCard' }> =>
              component.type === 'metricCard',
          )
          .map((card): string => card.data?.main),
      ).toEqual(Array(5).fill('health-overview'));
    },
  );

  it.each(['国内', '海外'])(
    'global cards use the %s overall score rather than the first organization',
    async (scope): Promise<void> => {
      const { createDqeGateway } = await import('../packages/data-execution/src/dqe/dqe');
      const { createSourceProgram } = await import('../packages/data-execution/src/runtime');
      const { currentHealthResult } = await import('./fixtures/partner-health/current-responses');
      const filters = initialFilterValues(page.filters ?? []);
      filters.set('region', {
        type: 'dimension',
        dimension: 'region-dept-code',
        level: 'region-dept',
        values: ['全球'],
      });
      filters.set('china-overseas', {
        type: 'dimension',
        dimension: 'china-overseas',
        values: [scope],
      });
      const bodies: unknown[] = [];
      const gateway = createDqeGateway({
        fetchImpl: async (_input, init): Promise<Response> => {
          const body: { dsl_list: Array<Parameters<typeof currentHealthResult>[0]> } = JSON.parse(
            String(init?.body),
          );
          bodies.push(body);
          return Response.json({
            retCode: 'CBC.0000',
            results: body.dsl_list.map(
              (query): ReturnType<typeof currentHealthResult> => currentHealthResult(query),
            ),
          });
        },
      });
      const program = createSourceProgram(page, {
        gateway: {
          ...gateway,
          async fetchFilterCandidates(): Promise<{ kind: 'values'; candidates: { level: string; value: string; label: string }[] }> {
            return {
              kind: 'values' as const,
              candidates: [{ level: 'region-dept', value: '全球', label: '全球' }],
            };
          },
        },
      });
      const snapshots = new Map();
      try {
        for await (const update of program.read({
          roots: ['health-overview', 'health-scores-region', 'health-scores-representative'],
          conditions: filters,
        })) {
          snapshots.set(update.sourceId, update.snapshot);
        }
        expect(snapshots.get('health-overview')).toMatchObject({
          status: 'ready',
          rows: [expect.objectContaining({ 'total-score': scope === '国内' ? 8 : 17 })],
        });
        expect(snapshots.get('health-scores-region')).toMatchObject({
          status: 'ready',
          rows: expect.arrayContaining([
            expect.objectContaining({ region: '合成地区部08', 'total-score': 88 }),
          ]),
        });
        expect(JSON.stringify(bodies)).not.toContain('全球');
      } finally {
        program.dispose();
      }
    },
  );

  it.each([
    {
      level: 'region-dept',
      values: ['合成地区部01'],
      source: 'health-scores-region',
      tabs: ['representative'],
    },
    {
      level: 'office',
      values: ['合成代表处01'],
      source: 'health-scores-representative',
      tabs: ['representative'],
    },
    { level: 'office', values: [], source: 'health-overview', tabs: ['region', 'representative'] },
  ])('preserves actual organization and clear behavior: $level $values', (scope): void => {
    const filters = initialFilterValues(page.filters ?? []);
    filters.set('region', {
      type: 'dimension',
      dimension: 'geo-pc-code',
      level: scope.level,
      values: scope.values,
    });
    const projection = compilePresentation(page).evaluate({ filters });
    const components = flattenPageComponents({ ...page, sections: projection.sections });
    expect(
      components
        .filter(
          (component): component is Extract<typeof component, { type: 'metricCard' }> =>
            component.type === 'metricCard',
        )
        .map((card): string => card.data?.main),
    ).toEqual(Array(5).fill(scope.source));
    const tabs = components.find((component): boolean => component.id === 'regional-comparison-tabs');
    if (tabs?.type !== 'tabContainer') {
      throw Error('missing comparison tabs');
    }
    expect(tabs.props.tabs.map((tab): string => tab.id)).toEqual(scope.tabs);
  });
});

describe('partner-health-interactions', (): void => {
  const parsePage = __m_parsePage_2;
  const path = 'pages/capabilities/table/table-joins-union-and-recovery.json';
  const document: typeof import('../pages/capabilities/table/table-joins-union-and-recovery.json') =
    JSON.parse(readFileSync(path, 'utf8'));
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;

  describe('partner health interaction contract', (): void => {
    it('does not treat raw query rows as detail-title declarations', (): void => {
      expect(
        capabilityFloorErrors({
          schemaVersion: '6.100',
          dataSources: {
            raw: { source: { type: 'inline', rows: [{ openDetail: { title: '业务值' } }] } },
          },
        }),
      ).toEqual([]);
    });
    it('sorts computed scores across the whole local result before pagination without a query', (): void => {
      const table = flattenPageComponents(page).find(
        (component): boolean => component.id === 'region-table',
      );
      if (table?.type !== 'table') {
        throw Error('missing table');
      }
      const source = page.dataSources.scores;
      if (source.source.type !== 'inline') {
        throw Error('requires inline input');
      }
      const rows = applyComputation(requiredFixture(source.compute, 'compute'), source.source.rows);
      const changed = vi.fn();
      const controller = createTableController(page, (): null => null, changed);
      controller.sort(table, [{ field: 'total-score', direction: 'asc' }]);
      expect(controller.present(table, rows).rows.map((row): FieldValue => row.region)).toEqual(
        Array.from({ length: 10 }, (_, i): string => `合成地区部${String(i + 1).padStart(2, '0')}`),
      );
      controller.page(table, 1);
      expect(controller.present(table, rows).rows.map((row): FieldValue => row.region)).toEqual([
        '合成地区部11',
        '合成地区部12',
      ]);
      controller.sort(table, [{ field: 'total-score', direction: 'desc' }]);
      expect(controller.present(table, rows).rows[0].region).toBe('合成地区部12');
      expect(changed).toHaveBeenCalled();
      controller.dispose();
    });
    it('displays stack totals including negative risk scores', (): void => {
      const chart = flattenPageComponents(page).find(
        (component): boolean => component.id === 'regional-chart',
      );
      if (chart?.type !== 'barChart') {
        throw Error('missing chart');
      }
      const source = page.dataSources.scores;
      if (source.source.type !== 'inline') {
        throw Error('requires inline input');
      }
      const rows = applyComputation(requiredFixture(source.compute, 'compute'), source.source.rows);
      const option = barOption(
        { main: { fields: source.fields, snapshot: { status: 'ready', rows } } },
        chart.props,
      );
      expect(option.series).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            markPoint: expect.objectContaining({
              data: expect.arrayContaining([expect.objectContaining({ value: 36 })]),
            }),
          }),
        ]),
      );
    });
    it.each(['unknown', 'conflict', 'old-version', 'empty', 'expression', 'other-slot'])(
      'rejects invalid detail title: %s',
      (kind): void => {
        const input = structuredClone(document) as {
          schemaVersion: string;
          sections: Array<{
            id: string;
            components: Array<{
              id: string;
              props: { columns: Array<{ openDetail?: Record<string, unknown> }> };
            }>;
          }>;
        };
        const section = input.sections.find((item): boolean => item.id === 'partner-health-interactions');
        const table = section?.components.find((item): boolean => item.id === 'region-table');
        const detail = requiredFixture(table?.props.columns[2].openDetail, 'region-table openDetail');
        if (kind === 'unknown') {
          detail.title = { parts: [{ field: 'not-a-field' }] };
        }
        if (kind === 'conflict') {
          detail.titleField = 'region';
        }
        if (kind === 'old-version') {
          input.schemaVersion = '6.105';
        }
        if (kind === 'empty') {
          detail.title = { parts: [] };
        }
        if (kind === 'expression') {
          detail.title = { parts: [{ expression: 'row.region' }] };
        }
        if (kind === 'other-slot') {
          detail.title = { parts: [{ field: { data: 'aux', field: 'region' } }] };
        }
        const result = parsePage(input);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.errors.some((error): boolean => error.path.includes('title'))).toBe(true);
        }
      },
    );
  });
});

describe('partner-health-object-preview', (): void => {
  describe('伙伴健康度粘贴页面的预览查询', (): void => {
    it('对象查询保留原始输出字段，不把它当成指标查询', (): void => {
      const result = partnerHealthResult({
        query_type: 'object',
        object_type: 'Partner Health/Partner Deduction Score',
        output_fields: ['地区部', '扣分'],
      });
      expect(result.code).toBe('SUCCESS');
      expect(result.data).toContainEqual({ 地区部: '华东地区部', 扣分: -1 });
      expect(result.data).toHaveLength(4);
    });

    it('代表处指标查询与对象查询使用相同的组织行键', (): void => {
      const metric = partnerHealthResult({
        output_dims: ['代表处'],
        output_metrics: ['伙伴声音闭环率得分'],
      });
      const object = partnerHealthResult({
        query_type: 'object',
        object_type: 'Partner Health/Cooperate Willingness Score',
        output_fields: ['代表处', '合作意愿感知评分'],
      });
      expect(metric.code).toBe('SUCCESS');
      expect(object.code).toBe('SUCCESS');
      expect(metric.data.map((row): string | number | null => row['代表处'])).toEqual(
        object.data.map((row): string | number | null => row['代表处']),
      );
      expect(metric.data).toHaveLength(8);
      expect(object.data[0]).toEqual({ 代表处: '上海代表处', 合作意愿感知评分: 23 });
    });

    it('对象查询按声明的字段条件筛选，未知对象明确返回不支持', (): void => {
      expect(
        partnerHealthResult({
          query_type: 'object',
          object_type: 'Partner Health/Partner Core Income Score',
          output_fields: ['地区部', '收入得分'],
          filter: { fields: [{ field_name: 'geo_pc_name_cn', value_list: ['海外'] }] },
        }).data,
      ).toEqual([
        { 地区部: '亚太地区部', 收入得分: 4 },
        { 地区部: '拉美地区部', 收入得分: 3.2 },
      ]);
      expect(
        partnerHealthResult({
          query_type: 'object',
          object_type: 'unknown',
          output_fields: ['地区部', '扣分'],
        }).code,
      ).toBe('DQE_SIM_UNSUPPORTED_QUERY');
      expect(
        partnerHealthResult({
          query_type: 'object',
          object_type: 'Partner Health/Partner Deduction Score',
          output_fields: ['未知字段'],
        }).code,
      ).toBe('DQE_SIM_UNSUPPORTED_QUERY');
    });

    it('指标和对象查询同批请求后均通过实际DQE字段归一化', async (): Promise<void> => {
      const { dataGateway } = createPartnerHealthPreview();
      const fields = {
        region: { queryField: '地区部', type: 'string', role: 'dimension' },
      } as const;
      const [metric, object] = await Promise.all([
        dataGateway.fetchData({
          language: 'dqe',
          body: { dsl_list: [{ output_dims: ['地区部'], output_metrics: ['伙伴声音闭环率得分'] }] },
          fieldMappings: {
            ...fields,
            voice: { queryField: '伙伴声音闭环率得分', type: 'number', role: 'measure' },
          },
          filterValues: [],
        }),
        dataGateway.fetchData({
          language: 'dqe',
          body: {
            dsl_list: [
              {
                query_type: 'object',
                object_type: 'Partner Health/Partner Deduction Score',
                output_fields: ['地区部', '扣分'],
              },
            ],
          },
          fieldMappings: {
            ...fields,
            risk: { queryField: '扣分', type: 'number', role: 'measure' },
          },
          filterValues: [],
        }),
      ]);
      expect(metric.rows[0]).toEqual({ region: '华东地区部', voice: 4.4 });
      expect(object.rows[0]).toEqual({ region: '华东地区部', risk: -1 });
      expect(metric.totalCount).toBe(4);
      expect(object.totalCount).toBe(4);
    });

    it('columns为null不影响映射，数值漏返置空，维度漏返仍失败', async (): Promise<void> => {
      const results = [
        {
          code: 'SUCCESS',
          columns: null,
          data: [{ 地区部: '华东地区部', 客户对伙伴的评价得分: 27 }],
          total_count: 1,
        },
        {
          code: 'SUCCESS',
          columns: null,
          data: [{ 地区部: '华东地区部', 错误别名: 27 }],
          total_count: 1,
        },
        { code: 'SUCCESS', columns: null, data: [{ 客户对伙伴的评价得分: 27 }], total_count: 1 },
      ];
      const gateway = createDqeGateway({
        fetchImpl: async (_input, init): Promise<Response> => {
          expect(JSON.parse(String(init?.body)).dsl_list).toHaveLength(1);
          return Response.json({ retCode: 'CBC.0000', results: [results.shift()] });
        },
      });
      const query: EffectiveQuery = {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              query_type: 'object',
              object_type: 'Partner Health/Custormer Partner Evaluation Score',
              output_fields: ['地区部', '客户对伙伴的评价得分'],
            },
          ],
        },
        fieldMappings: {
          region: { queryField: '地区部', type: 'string', role: 'dimension' },
          score: { queryField: '客户对伙伴的评价得分', type: 'number', role: 'measure' },
        },
        filterValues: [],
      };
      const first = gateway.fetchData({
        ...query,
        body: { dsl_list: [{ ...query.body.dsl_list[0] }] },
        filterValues: [],
      });
      const second = gateway.fetchData({
        ...query,
        body: { dsl_list: [{ ...query.body.dsl_list[0], order: {} }] },
        filterValues: [],
      });
      const third = gateway.fetchData({
        ...query,
        body: { dsl_list: [{ ...query.body.dsl_list[0], filter: { fields: [] } }] },
        filterValues: [],
      });
      await expect(first).resolves.toEqual({
        rows: [{ region: '华东地区部', score: 27 }],
        totalCount: 1,
      });
      await expect(second).resolves.toMatchObject({
        rows: [{ region: '华东地区部', score: null }],
        totalCount: 1,
        warnings: [
          {
            code: 'MISSING_NUMERIC_QUERY_FIELD',
            fieldId: 'score',
            queryField: '客户对伙伴的评价得分',
            count: 1,
          },
        ],
      });
      await expect(third).rejects.toMatchObject({ code: 'DQE_FIELD_MAPPING_ERROR' });
    });
  });
});

describe('partner-health-scores', (): void => {
  const parsePage = __m_parsePage_3;
  // 冻结原得分计算修订；当前业务页面由用户提供的完整新文档替换。
  const document: typeof import('./fixtures/partner-health-scoring.json') = JSON.parse(
    readFileSync(new URL('./fixtures/partner-health-scoring.json', import.meta.url), 'utf8'),
  );
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const sources = [
    'health-overview',
    'regional-comparison',
    'representative-comparison',
    'health-detail-region',
    'health-detail-representative',
  ] as const;
  const scoreValues = {
    'perception-willingness': 20,
    'perception-feedback': 4,
    'satisfaction-evaluation': 26,
    'contribution-business': 5,
    'contribution-human': 3,
    'csp-customer-payment-ratio': 2,
    'csp-customer-growth': 1,
    'cloud-dealer-payment-ratio': 4,
    'cloud-dealer-growth': 0,
    'service-capability-ratio': 8,
    'risk-control': -2,
  };

  const score = Object.fromEntries(
    Object.entries(scoreValues).map(([field, value]): [string, number] => [`raw-${field}`, value]),
  );

  describe('伙伴健康度使用实际页面声明计算', (): void => {
    it.each(sources)('%s 在同一组织内相加，负数直接参与且不重复乘权重', (id): void => {
      const rows = [
        { region: '甲', ...score },
        { region: '乙', ...score, 'raw-perception-feedback': 0 },
      ];
      const result = applyComputation(requiredFixture(page.dataSources[id].compute, 'compute'), rows);
      expect(result[0]).toMatchObject({
        'perception-score': 24,
        'satisfaction-score': 26,
        'contribution-score': 23,
        'risk-score': -2,
        'total-score': 71,
      });
      expect(result[1]['total-score']).toBe(67);
      expect(rows[0]).not.toHaveProperty('total-score');
    });
    it.each(sources)('%s 部分缺项与全部缺项均按零计算', (id): void => {
      const result = applyComputation(requiredFixture(page.dataSources[id].compute, 'compute'), [
        { region: '甲', 'raw-perception-willingness': 20, 'raw-risk-control': -2 },
        { region: '乙' },
      ]);
      expect(result[0]).toMatchObject({
        'perception-score': 20,
        'satisfaction-score': 0,
        'contribution-score': 0,
        'risk-score': -2,
        'total-score': 18,
      });
      expect(result[1]).toMatchObject({
        'perception-score': 0,
        'satisfaction-score': 0,
        'contribution-score': 0,
        'risk-score': 0,
        'total-score': 0,
      });
    });
    it('顶部整体查询不按地区分组；中国区/海外只绑定顶部，组织层级与日期共享', (): void => {
      const overview = document.dataSources['health-overview'].source.query;
      expect(overview.body.dsl_list[0].output_dims).toEqual([]);
      expect(overview.body.dsl_list[0].output_metrics).toHaveLength(11);
      for (const id of sources) {
        const bindings = document.dataSources[id].source.query.filterBindings;
        expect(bindings.region.levelQueryFields).toEqual({
          geo: 'geo_pc_name_cn',
          'region-dept': '地区部',
          representative: 'rep_office_name_cn_fin',
        });
        expect('china-overseas' in bindings).toBe(!id.startsWith('health-detail'));
      }
      expect(JSON.stringify(document)).not.toContain('"initial"');
    });
  });

  describe('字段求和的缺项策略与兼容边界', (): void => {
    it('新策略不把非法非空值或溢出伪装为零，不为无行结果造行', (): void => {
      const op = {
        op: 'sumFields',
        fields: ['a', 'b'],
        output: 'total',
        onMissing: 'zero',
      } as const;
      const operator = { ...op, fields: [...op.fields] };
      expect(
        applyComputation(
          [operator],
          [{ a: NaN }, { a: 'bad' }, { a: Number.MAX_VALUE, b: Number.MAX_VALUE }],
        ).map((r): FieldValue => r.total),
      ).toEqual([null, null, null]);
      expect(applyComputation([operator], [])).toEqual([]);
      expect(
        applyComputation([{ ...operator, onMissing: 'ignore' }], [{ a: 8, b: null }, {}]).map(
          (r): FieldValue => r.total,
        ),
      ).toEqual([8, null]);
      expect(
        applyComputation([{ ...operator, onMissing: 'null' }], [{ a: 8, b: null }])[0].total,
      ).toBeNull();
    });
    it('新声明不能进入6.70及以下，空输入和错误策略拒绝', (): void => {
      for (const schemaVersion of ['6.69', '6.70']) {
        expect(parsePage({ ...document, schemaVersion }).ok).toBe(false);
      }
      const invalid = structuredClone(document);
      invalid.dataSources['health-overview'].compute[0].fields = [];
      expect(parsePage(invalid).ok).toBe(false);
      invalid.dataSources['health-overview'].compute[0].fields = ['raw-perception-willingness'];
      invalid.dataSources['health-overview'].compute[0].onMissing = 'zeros';
      expect(parsePage(invalid).ok).toBe(false);
    });
  });
});
