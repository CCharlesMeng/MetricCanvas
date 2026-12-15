import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parsePage, type Page } from '@metriccanvas/page';
import {
  createFilterState,
  navigationHref,
  initialFilterValues,
  initializePageParams,
  resolvePageParams,
  orchestrate,
  type PageDataSnapshots,
} from '../src';
import {
  type DataRow,
  type Component,
  flattenPageComponents,
  iocHeaderDeclaration,
  requiredMinorVersion,
  type ComputeOperator,
} from '@metriccanvas/page/internal';
import { applyComputation } from '@metriccanvas/data-execution/runtime';
import fixture from './fixtures/ioc-customer-finance.json';
import type { FixtureBatch, FixtureLevelValues } from './required-fixture';

type MetricProps = Extract<Component, { type: 'metricCard' }>['props'];
type MetricLayout = Array<number | MetricProps['variant']>;

describe('ioc-opportunity-list', (): void => {
  const document = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          '../../../../pages/business/dashboard/ioc/opportunity/ioc-opportunity-list.json',
          import.meta.url,
        ),
      ),
      'utf8',
    ),
  ) as Record<string, unknown>;

  function loadPage(): Page {
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  /** 页面实例:不传 URL 取参数保存值，参数值写进筛选器初值。 */
  function instantiate(page: Page): Page {
    return initializePageParams(page, resolvePageParams('', page.params ?? []).values);
  }

  describe('ioc-opportunity-list 骨架', (): void => {
    it('声明标准看板工具栏标题，内容区只保留明细卡片', (): void => {
      const page = loadPage();
      expect(page.layout).toBe('dashboard');
      expect(page.meta?.title).toBe('机会点清单');
      expect(page.sections.map((section): 'plain' | 'panel' | 'card' | undefined => section.container)).toEqual(['plain', 'card']);
      expect(page.sections.map((section): string => section.id)).toEqual(['page-header-section', 'list']);
      expect(
        page.sections
          .flatMap((section): Component[] => section.components)
          .some(
            (component): component is Extract<typeof component, { type: 'reportHeader' }> =>
              component.type === 'reportHeader',
          ),
      ).toBe(false);
    });

    // 规格 002 §2 的结构图里 `list` 分区没有分区标题；dashboard 页面标题由
    // 标准工具栏读取 meta.title，聚合口径属另一个屏，不在本页。
    it('明细分区不带分区标题，只有一个明细数据源', (): void => {
      const page = loadPage();
      const list = page.sections.find((section): boolean => section.id === 'list');
      expect(list?.title).toBeUndefined();
      expect(Object.keys(page.dataSources)).toEqual(['opportunity-list']);
    });

    it('页面通过解析，筛选状态可往返', (): void => {
      const page = loadPage();
      expect(page.schemaVersion).toBe('6.152');
      expect(page.filters).toHaveLength(10);
      const table = page.sections
        .flatMap((section): Component[] => section.components)
        .find(
          (component): component is Extract<typeof component, { type: 'table' }> =>
            component.type === 'table',
        );
      if (!table || table.type !== 'table') {
        throw new Error('缺少清单表格');
      }
      expect(table.props.columns).toHaveLength(40);
      expect(table.props.pagination).toEqual({ mode: 'query' });
      // 数据月份是页面参数,筛选器只拿它当初值:不实例化参数就没有初值。
      expect(initialFilterValues(page.filters ?? []).has('mtime')).toBe(false);
      const instance = instantiate(page);
      const initial = initialFilterValues(instance.filters ?? []);
      expect(initial.get('mtime')).toEqual({
        type: 'timePoint',
        granularity: 'month',
        value: '2026-04',
      });

      const state = createFilterState(initial);
      state.write('key-office', { type: 'boolean', value: true });
      state.write('region', {
        type: 'dimension',
        dimension: 'region-dept-code',
        values: ['R01'],
        level: 'region-dept',
      });
      const restored = createFilterState();
      restored.fromURL(state.toURL(instance.filters), instance.filters ?? []);
      let values: ReturnType<typeof initialFilterValues> = new Map();
      restored.subscribe((next): void => {
        values = new Map(next);
      })();
      expect(
        page.filters?.some(
          (filter): filter is Extract<typeof filter, { type: 'search' }> =>
            filter.type === 'search',
        ),
      ).toBe(false);
      expect(values.get('key-office')).toEqual({ type: 'boolean', value: true });
      expect(values.get('region')).toMatchObject({ level: 'region-dept', values: ['R01'] });
      expect(values.get('mtime')).toMatchObject({ value: '2026-04' });
    });

    // 查询分页只保留可下推的筛选；全量搜索尚未实现，不展示当前页搜索。
    it('明细走受控查询，各类筛选器按各自的谓词形状绑定', (): void => {
      const page = loadPage();
      const source = page.dataSources['opportunity-list'];
      if (source?.source.type !== 'query') {
        throw new Error('明细数据源应为受控查询');
      }
      expect(source.source.query.language).toBe('dqe');
      const bindings = source.source.query.filterBindings ?? {};
      expect(Object.keys(bindings)).toEqual([
        'mtime',
        'industry-type',
        'region',
        'na-type',
        'industry-l1',
        'industry-l2',
        'overdue',
        'opportunity-stage',
        'bidding-amount',
      ]);
      expect((page.filters ?? []).filter((f): boolean => !(f.id in bindings)).map((f): string => f.id)).toEqual([
        'key-office',
      ]);
      expect(bindings['industry-l2']).toEqual({
        target: 'dimension',
        queryField: 'sub_industry_level2',
      });
      // 数据列写的是 202604，筛选状态写的是 2026-04：格式必须显式声明。
      expect(bindings.mtime).toEqual({
        target: 'timePoint',
        queryField: 'mtime',
        valueFormat: 'compact',
      });
      // 集成应用在装载前从完整授权名单补齐绑定，不把合成标记字段当生产承诺。
      expect(bindings['key-office']).toBeUndefined();
      expect(page.filters?.find((filter): boolean => filter.id === 'key-office')).not.toHaveProperty(
        'overridesFilters',
      );
      expect(bindings['bidding-amount']).toEqual({
        target: 'numberRange',
        metric: 'bidding_amount',
      });
    });

    // 层级区域筛选器逐级声明谓词字段(ADR-0084)：三层各自一个 DQE 字段，
    // 与 hierarchy 的层级 id 一一对应；少一级会被页面校验拒绝。
    it('层级区域筛选器逐级绑定，覆盖 hierarchy 声明的全部层级', (): void => {
      const page = loadPage();
      const source = page.dataSources['opportunity-list'];
      if (source?.source.type !== 'query') {
        throw new Error('明细数据源应为受控查询');
      }
      const binding = source.source.query.filterBindings?.region;
      expect(binding).toEqual({
        target: 'dimension',
        levelQueryFields: {
          geo: 'geo_pc_code',
          'region-dept': '地区部',
          office: '代表处',
        },
      });
      const region = page.filters?.find((filter): boolean => filter.id === 'region');
      if (region?.type !== 'dimension') {
        throw new Error('region 应为维度筛选器');
      }
      expect(
        Object.keys(binding && 'levelQueryFields' in binding ? binding.levelQueryFields : {}),
      ).toEqual(region.hierarchy?.map((level): string => level.id));
    });

    it('行点击 navigate 用 query 带上详情页参数，不进筛选状态', (): void => {
      const page = loadPage();
      const table = page.sections
        .flatMap((section): Component[] => section.components)
        .find(
          (component): component is Extract<typeof component, { type: 'table' }> =>
            component.type === 'table',
        );
      if (!table || table.type !== 'table') {
        throw new Error('缺少清单表格');
      }
      const action = table.props.actions?.[0];
      if (!action || !('navigate' in action)) {
        throw new Error('缺少 navigate');
      }

      const source = page.dataSources['opportunity-list'];
      const row = source?.source.type === 'query' ? (source.source.initial?.rows[0] ?? {}) : {};
      const search = new URL(
        navigationHref(action.navigate, new Map(), new Map(), row),
        'https://host.example',
      ).search;
      const params = new URLSearchParams(search);
      expect(action.navigate.href).toBe('/pages/ioc-project-detail');
      expect(params.get('opportunity-code')).toBe('OPP202604001');
      expect(params.get('mtime')).toBe('202604');
      expect(params.get('page-title')).toBe('XX 云迁移项目');
      expect(params.get('ati-status-label')).toBe('已立项');
      expect(params.get('party-number')).toBe('PN10001');
      const filterState = createFilterState();
      filterState.fromURL(search, []);
      let size = 0;
      filterState.subscribe((values): void => {
        size = values.size;
      })();
      expect(size).toBe(0);
    });
  });
});

describe('ioc-opportunity-analysis', (): void => {
  const document = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          '../../../../pages/business/dashboard/ioc/opportunity/ioc-opportunity-analysis.json',
          import.meta.url,
        ),
      ),
      'utf8',
    ),
  ) as Record<string, unknown>;

  function loadPage(): Page {
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  async function snapshotsOf(page: Page): Promise<PageDataSnapshots> {
    let snapshots: PageDataSnapshots = new Map();
    const gateway: import('../src').RuntimeDataGateway = {
      async fetchFilterCandidates(): Promise<FixtureLevelValues> {
        return {
          kind: 'values',
          candidates: [{ value: 'R', label: '合成地区部', level: 'region-dept' }],
        };
      },
      // Structural Region candidates must authorize a fresh query, even at the default scope.
      async fetchData(_query, context): Promise<FixtureBatch<DataRow>> {
        const source = page.dataSources[context?.dataSourceIds?.[0] ?? ''];
        if (source?.source.type !== 'query' || !source.source.initial) {
          throw new Error('Missing synthetic source');
        }
        const rows = source.source.initial.rows;
        return { rows, totalCount: rows.length };
      },
    };
    const stream = orchestrate(page, gateway);
    const stop = stream.subscribe((next): void => {
      for (const [id, snapshot] of next) {
        if (snapshot.status === 'ready') {
          snapshots = new Map(snapshots).set(id, snapshot);
        }
      }
    });
    try {
      await vi.waitFor((): void => expect(snapshots.get('region-analysis')?.status).toBe('ready'));
      stream.setActiveTabs({ 'opportunity-region-tabs': 'office' });
      await vi.waitFor((): void => expect(snapshots.get('office-analysis')?.status).toBe('ready'));
    } finally {
      stop();
    }
    return snapshots;
  }

  describe('ioc-opportunity-analysis 页面契约', (): void => {
    it('声明统一紧凑可操作页头和七个已下推的筛选位', (): void => {
      const page = loadPage();
      expect(page.schemaVersion).toBe('6.152');
      expect(requiredMinorVersion(document)).toBe(120);
      expect(page.layout).toBe('dashboard');
      expect(page.meta).toMatchObject({
        title: '机会点数',
        description: expect.stringContaining('合成演示数据'),
      });
      expect(page.dashboardToolbar).toBeUndefined();
      expect(iocHeaderDeclaration(page)).toMatchObject({
        presentation: { layout: 'inline', density: 'compact' },
        note: '合成演示数据，非生产口径；重点国代完整名单由集成应用接入',
      });
      expect(page.filters?.map((filter): string => filter.id)).toEqual([
        'key-office',
        'as-of-date',
        'industry',
        'region',
        'customer-category',
        'trade',
        'pre-sign-amount',
      ]);
    });

    it('页面数据源全部走受控查询，默认筛选取得完整候选后执行查询并渲染', async (): Promise<void> => {
      const page = loadPage();
      expect(Object.keys(page.dataSources)).toEqual([
        'opportunity-metrics',
        'region-analysis',
        'office-analysis',
      ]);
      expect(
        Object.values(page.dataSources).every((source): boolean => source.source.type === 'query'),
      ).toBe(true);

      const snapshots = await snapshotsOf(page);
      for (const sourceId of Object.keys(page.dataSources)) {
        expect(snapshots.get(sourceId)?.status, sourceId).toBe('ready');
      }
    });

    it('指标区按 2:2:3:3 排列四张 metricGrid，合计二十个标签值单位', (): void => {
      const page = loadPage();
      const metrics = page.sections.find((section): boolean => section.id === 'opportunity-metrics');
      expect(metrics?.container).toBe('plain');
      expect(metrics?.columnTracks).toEqual([2, 2, 3, 3]);
      expect(metrics?.components).toHaveLength(4);
      expect(
        metrics?.components.every(
          (component): boolean =>
            component.type === 'compositeCard' && component.props.variant === 'metricGrid',
        ),
      ).toBe(true);

      const cards = metrics?.components ?? [];
      for (const card of cards) {
        if (card.type !== 'compositeCard') {
          throw new Error('指标区必须全部使用 compositeCard');
        }
        expect(card.props.dividers).toBe(true);
      }
      expect(
        cards
          .slice(0, 2)
          .map((card): MetricLayout[] =>
            card.type === 'compositeCard'
              ? card.props.components.map((child): MetricLayout => [
                  child.layout.span,
                  child.type === 'metricCard' ? child.props.variant : undefined,
                ])
              : [],
          ),
      ).toEqual([
        [
          [12, 'compactStrip'],
          [12, 'compactStrip'],
        ],
        [
          [12, 'compactStrip'],
          [12, 'compactStrip'],
        ],
      ]);
      expect(
        cards
          .slice(2)
          .map((card): MetricLayout[] =>
            card.type === 'compositeCard'
              ? card.props.components.map((child): MetricLayout => [
                  child.layout.span,
                  child.type === 'metricCard' ? child.props.variant : undefined,
                ])
              : [],
          ),
      ).toEqual([
        [
          [4, 'compactStack'],
          [4, 'compactStack'],
          [4, 'compactStack'],
        ],
        [
          [4, 'compactStack'],
          [4, 'compactStack'],
          [4, 'compactStack'],
        ],
      ]);

      const rows = (metrics?.components ?? []).flatMap((component): MetricProps['rows'] =>
        component.type === 'compositeCard'
          ? component.props.components.flatMap((child): MetricProps['rows'] =>
              child.type === 'metricCard' ? child.props.rows : [],
            )
          : [],
      );
      expect(rows).toHaveLength(20);
      expect(rows.map((row): string => row.label)).toEqual([
        '机会点个数',
        '管道支撑率',
        '预签金额',
        '本年度销售预测',
        '公有云机会点数',
        '公有云管道支撑率',
        '混合云机会点数',
        '混合云管道支撑率',
        '华为云机会点',
        '管道支撑率',
        '政企机会点',
        '管道支撑率',
        '运营商机会点',
        '管道支撑率',
        '即将超期机会点',
        '预签金额',
        '超期机会点',
        '预签金额',
        '未更新机会点',
        '预签金额',
      ]);
      expect(rows.map((row): string | undefined => row.unit)).toEqual([
        '个',
        '%',
        '亿',
        '亿',
        '个',
        '%',
        '个',
        '%',
        '个',
        '%',
        '个',
        '%',
        '个',
        '%',
        '个',
        '亿',
        '个',
        '亿',
        '个',
        '亿',
      ]);
    });

    it('地区部与代表处页签均顺序声明三张表', (): void => {
      const page = loadPage();
      const tabs = page.sections.find((section): boolean => section.id === 'opportunity-regions')
        ?.components[0];
      expect(tabs?.type).toBe('tabContainer');
      if (tabs?.type !== 'tabContainer') {
        throw new Error('缺少分区 Tab');
      }
      expect(tabs.props.variant).toBe('analysisStack');
      expect(tabs.props.tabs.map((tab): string => tab.label)).toEqual(['地区部', '代表处']);
      for (const tab of tabs.props.tabs) {
        if (!('components' in tab)) {
          throw new Error(`${tab.id} 未声明多表列表`);
        }
        expect(tab.components.map((component): string | undefined => component.props.title)).toEqual([
          '机会点总览',
          '按BG类型看机会点',
          '机会点销售预测',
        ]);
      }
    });

    it('首版不声明无内容的详情弹窗或页内打开动作', (): void => {
      const page = loadPage();
      const components = flattenPageComponents(page);
      expect(components.map((component): string => component.id)).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/modal|detail-dialog/u)]),
      );
      expect(
        components.every(
          (component): boolean =>
            component.type !== 'metricCard' ||
            component.props.rows.every((row): boolean => row.link !== true),
        ),
      ).toBe(true);
    });
  });
});

describe('ioc-customer-finance', (): void => {
  // Report customer-detail B3/B4/C3. Target missing-match behavior follows the
  // confirmed user decision; this does not verify the REST adapter or the whole page.
  const operators: ComputeOperator[] = [
    {
      op: 'joinAggregate',
      source: 'forecast',
      keys: [
        { local: 'party_number', foreign: 'party_number' },
        { local: 'mtime', foreign: 'mtime' },
      ],
      values: [
        { field: 'annual_target_amt_sum', output: 'annual_target_amt_sum', aggregate: 'unique' },
        {
          field: 'stock_forecast_revenue_amt_sum',
          output: 'stock_forecast_revenue_amt_sum',
          aggregate: 'unique',
        },
      ],
      onMissing: 'null',
    },
    {
      op: 'sumFields',
      fields: ['rev_ytd_amt', 'stock_forecast_revenue_amt_sum'],
      output: 'annual_forecast_revenue',
      onMissing: 'null',
    },
    {
      op: 'delta',
      minuend: 'annual_forecast_revenue',
      subtrahend: 'annual_target_amt_sum',
      output: 'forecast_target_gap',
    },
    {
      op: 'ratio',
      numerator: 'rev_ytd_amt',
      denominator: 'annual_target_amt_sum',
      output: 'target_completion_rate',
      onZeroDenominator: 'null',
      scale: 100,
    },
    {
      op: 'ratio',
      numerator: 'sgp_ytd_amt',
      denominator: 'rev_ytd_amt',
      output: 'gross_profit_rate',
      onZeroDenominator: 'null',
      scale: 100,
    },
  ];

  describe('客户详情：经营进展消费者契约', (): void => {
    it.each(fixture.expected)(
      '$party_number：按客户与月份关联，保留负收入和缺匹配行',
      (expected): void => {
        const rows = applyComputation(
          operators,
          fixture.finance,
          new Map([['forecast', fixture.forecast]]),
        );
        expect(rows).toHaveLength(fixture.finance.length);
        expect(rows.find((row): boolean => row.party_number === expected.party_number)).toMatchObject(
          expected,
        );
      },
    );
  });
});
