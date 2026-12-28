import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parsePage, type Page } from '@metriccanvas/page';
import {
  type NavigationTarget,
  type DataRow,
  type FieldBinding,
  type Component,
  type FieldValue,
  type TableColumnNode,
  requiredMinorVersion,
  sectionBackdrop,
  flattenPageComponents,
  type Row,
} from '@metriccanvas/page/internal';
import {
  createFilterState,
  navigationHref,
  initialFilterValues,
  orchestrate,
  initializePageParams,
  resolvePageParams,
  type RuntimeDataGateway,
  type PageDataSnapshots,
  type FilterValues,
} from '../src';
import { type PageDataSnapshots as __m_PageDataSnapshots_2 } from '../src/orchestrator';
import { applyComputation } from '@metriccanvas/data-execution/runtime';
import { formatValue } from '../../widgets/src/shared/formatting/value-format';
import { pageFilesById } from '../../../../tools/scripts/page-files.mjs';
import { type FixtureBatch, type FixtureLevelValues, requiredFixture } from './required-fixture';

type CompositeProps = Extract<Component, { type: 'compositeCard' }>['props'];
type CompositeChild = CompositeProps['components'][number];
type ChildVariant = NonNullable<
  Extract<CompositeChild['props'], { variant?: string }>['variant']
> | null;
type FieldTextVariant = Extract<Component, { type: 'fieldText' }>['props']['variant'];

describe('ioc-project-overview', (): void => {
  const document = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          '../../../../pages/business/dashboard/ioc/project/ioc-project-overview.json',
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

  describe('ioc-project-overview 骨架', (): void => {
    it('统一页头按当前能力下限声明，保留唯一指标值入口', (): void => {
      const page = loadPage();
      expect(page.schemaVersion).toBe('6.155');
      expect(requiredMinorVersion(document)).toBe(120);
    });

    it('五个可见筛选按设计顺序声明，跨页 mtime 仍以 month 隐藏保留', (): void => {
      const page = loadPage();
      const filters = page.filters ?? [];
      expect(
        filters
          .filter((filter): boolean => filter.visible !== false)
          .map((filter): string => filter.id),
      ).toEqual(['key-office', 'as-of-date', 'region', 'project-level', 'industry-type']);

      expect(filters.find((filter): boolean => filter.id === 'mtime')).toMatchObject({
        type: 'timePoint',
        granularity: 'month',
        initialParam: 'report-month',
        visible: false,
      });
      expect(filters.find((filter): boolean => filter.id === 'as-of-date')).toMatchObject({
        type: 'timePoint',
        granularity: 'date',
        initialParam: 'report-as-of-date',
      });
      expect(filters.find((filter): boolean => filter.id === 'project-level')).toMatchObject({
        // 项目等级取公司特级/公司级/… 那套词汇；按机会点的立项级别 L1–L4 是另一个维度。
        type: 'dimension',
        dimension: 'project-level',
        emptyLabel: '全部项目等级',
      });
      expect(filters.find((filter): boolean => filter.id === 'industry-type')).toMatchObject({
        type: 'dimension',
        dimension: 'cloud-class',
        emptyLabel: '全部产业',
      });
      expect(filters.find((filter): boolean => filter.id === 'region')).toMatchObject({
        type: 'dimension',
        display: 'tree',
        treeSelection: 'level',
        selection: { mode: 'single' },
        defaultLevel: 'geo',
        emptyLabel: '区域',
      });

      expect(filters.find((filter): boolean => filter.id === 'region')).not.toHaveProperty(
        'hierarchyPicker',
      );

      const candidateDimensions = new Set<string>();
      for (const filter of filters) {
        if (filter.type !== 'dimension') {
          continue;
        }
        candidateDimensions.add(filter.dimension);
        for (const level of filter.hierarchy ?? []) {
          candidateDimensions.add(level.dimension);
        }
      }
      expect([...candidateDimensions].sort()).toEqual([
        'cloud-class',
        'geo-pc-code',
        'project-level',
        'region-dept-name',
        'rep-office-name',
      ]);
    });

    it('声明看板布局形态，三张组合卡与 Tab 叠放在作为 backdrop 的地图之上', (): void => {
      const page = loadPage();
      expect(page.layout).toBe('dashboard');
      expect(page.meta?.title).toBe('全球/区域作战地图');
      expect(page.sections.flatMap((section): Component[] => section.components)).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ type: 'reportHeader' })]),
      );

      const board = page.sections.find((section): boolean => section.id === 'map-board');
      if (!board) {
        throw new Error('缺少地图分区');
      }
      // 叠放要求分区没有自己的外壳，否则铺满的组件会被壳裁掉。
      expect(board.container).toBe('plain');
      expect(board.columnTracks).toEqual([29, 29, 22]);

      const backdrop = sectionBackdrop(board);
      expect(backdrop?.id).toBe('region-map');
      expect(backdrop?.type).toBe('mapChart');

      const overlaid = board.components
        .filter((component): boolean => component.layout.layer === undefined)
        .map((component): string => component.id);
      expect(overlaid).toEqual([
        'kpi-opportunity-outline',
        'kpi-initiation-management',
        'kpi-review',
        'overview-tabs',
      ]);

      const composites = board.components.filter(
        (component): component is Extract<typeof component, { type: 'compositeCard' }> =>
          component.type === 'compositeCard',
      );
      expect(
        composites.map((component): Array<string | number> => [
          component.id,
          component.layout.span,
        ]),
      ).toEqual([
        ['kpi-opportunity-outline', 1],
        ['kpi-initiation-management', 1],
        ['kpi-review', 1],
      ]);
      expect(
        board.components.find((component): boolean => component.id === 'overview-tabs')?.layout
          .span,
      ).toBe(1);
      expect(
        composites.map(
          (component): 'compact' | 'projectNorms' | 'metricGrid' | undefined =>
            component.props.variant,
        ),
      ).toEqual(['compact', 'compact', 'compact']);
      expect(
        composites.map(
          (component): 'opportunity' | 'tieredManagement' | 'review' | undefined =>
            component.props.titleIcon,
        ),
      ).toEqual(['opportunity', 'tieredManagement', 'review']);
      const childType = (child: CompositeChild): CompositeChild['type'] => child.type;
      const childVariant = (child: CompositeChild): ChildVariant =>
        'variant' in child.props ? (child.props.variant ?? null) : null;
      expect(
        composites.map((component): CompositeChild['type'][] =>
          component.props.components.map(childType),
        ),
      ).toEqual([
        ['metricCard', 'pieChart', 'categoryBreakdown', 'gauge'],
        ['metricCard', 'pieChart', 'categoryBreakdown', 'metricCard'],
        ['metricCard', 'keyValuePanel'],
      ]);
      expect(
        composites.map((component): ChildVariant[] => component.props.components.map(childVariant)),
      ).toEqual([
        ['compactStrip', 'compactRing', 'compactList', 'mini'],
        ['compactStack', 'compactRing', 'compactList', 'compactStrip'],
        ['compactStrip', 'counterStrip'],
      ]);
    });

    function findById<T extends { id?: string; type: string }, K extends T['type']>(
      list: readonly T[],
      id: string,
      expectedType: K,
      label: string,
    ): Extract<T, { type: K }> {
      const found = list.find((item): boolean => item.id === id);
      if (!found || found.type !== expectedType) {
        throw new Error(label);
      }
      return found as Extract<T, { type: K }>;
    }

    function findFirstByType<T extends { type: string }, K extends T['type']>(
      list: readonly T[],
      expectedType: K,
      label: string,
    ): Extract<T, { type: K }> {
      const found = list.find((item): boolean => item.type === expectedType);
      if (!found) {
        throw new Error(label);
      }
      return found as Extract<T, { type: K }>;
    }

    function requireNavigateAction(
      label: string,
      actions?: readonly Record<string, unknown>[],
    ): Parameters<typeof navigationHref>[0] {
      const action = actions?.[0];
      if (!action || !('navigate' in action) || !action.navigate) {
        throw new Error(label);
      }
      return (action as { navigate: Parameters<typeof navigationHref>[0] }).navigate;
    }

    function verifyManagementCard(components: Page['sections'][number]['components']): void {
      const management = findById(
        components,
        'kpi-initiation-management',
        'compositeCard',
        '缺少分级管理卡',
      );
      const summary = findById(
        management.props.components,
        'initiation-summary',
        'metricCard',
        '缺少分级管理指标',
      );
      const rates = findById(
        management.props.components,
        'project-rates',
        'metricCard',
        '缺少分级管理指标',
      );
      expect(summary.props.rows).toHaveLength(1);
      expect(summary.props.rows[0]).toMatchObject({
        label: '已立项',
        valueField: { field: 'initiated-cnt', format: 'number-grouped' },
        unit: '个',
      });
      expect(summary.props.rows[0]?.changes?.[0]).toMatchObject({
        label: '预签金额',
        tone: 'neutral',
        field: { field: 'initiated-amount', format: 'cny-adaptive' },
      });
      expect(rates.props.rows[1]).toMatchObject({
        label: '项目分析会召开率',
        context: '近60天',
      });
      const projectLevelRing = findById(
        management.props.components,
        'project-level-ring',
        'pieChart',
        '缺少项目分级环图',
      );
      expect(projectLevelRing).toMatchObject({
        layout: { span: 3 },
        data: { main: 'project-levels' },
        props: {
          variant: 'compactRing',
          categoryField: 'level-name',
          valueField: 'level-cnt',
          ring: '60%',
          labelLine: false,
        },
      });
    }

    it('紧凑呈现配方由显式闭集声明，不依赖页面 id 或业务标题分支', (): void => {
      const page = loadPage();
      const board = page.sections.find((section): boolean => section.id === 'map-board');
      if (!board) {
        throw new Error('缺少地图分区');
      }

      const opportunity = findById(
        board.components,
        'kpi-opportunity-outline',
        'compositeCard',
        '缺少机会点卡',
      );
      const opportunityMetrics = findById(
        opportunity.props.components,
        'opportunity-summary-metrics',
        'metricCard',
        '缺少机会点指标',
      );
      expect(
        opportunityMetrics.props.rows.map((row): Array<string | number | undefined> => [
          row.label,
          row.unit,
          row.changes?.length ?? 0,
        ]),
      ).toEqual([
        ['机会点数', '个', 1],
        ['总预签金额', undefined, 1],
        ['年度销售预测', undefined, 0],
      ]);
      expect(opportunityMetrics.props.rows.map((row): boolean | undefined => row.link)).toEqual([
        true,
        undefined,
        undefined,
      ]);
      expect(opportunityMetrics.props.actions).toEqual([
        { on: 'click', navigate: { href: '/pages/ioc-opportunity-analysis' } },
      ]);
      expect(opportunityMetrics.props.rows[0]?.changes?.[0]).toMatchObject({
        label: '较上月',
        unit: '个',
        field: { field: 'opportunity-cnt-mom', format: 'number' },
      });
      expect(opportunityMetrics.props.rows[1]?.changes?.[0]).toMatchObject({
        label: '较上月',
        field: { field: 'bidding-amount-mom', format: 'cny-adaptive' },
      });
      const opportunityRing = findById(
        opportunity.props.components,
        'opportunity-tier-ring',
        'pieChart',
        '缺少机会点分层环图',
      );
      expect(opportunityRing).toMatchObject({
        layout: { span: 3 },
        data: { main: 'opportunity-tiers' },
        props: {
          variant: 'compactRing',
          categoryField: 'tier-name',
          valueField: 'tier-cnt',
          ring: '60%',
          labelLine: false,
        },
      });

      verifyManagementCard(board.components);

      const gauge = findFirstByType(opportunity.props.components, 'gauge', '缺少管道支撑率');
      expect(gauge.props).toMatchObject({
        variant: 'mini',
        label: '年度管道\n支撑率',
        unit: '%',
        valueField: { field: 'pipeline-support-rate', format: 'number-1' },
      });

      const review = findById(board.components, 'kpi-review', 'compositeCard', '缺少复盘卡');
      const medals = findById(
        review.props.components,
        'review-medals',
        'keyValuePanel',
        '缺少奖牌计数',
      );
      expect(medals.props.titleIcon).toBe('reward');
      expect(
        medals.props.items.map(
          (item): 'goldMedal' | 'silverMedal' | 'redCard' | 'yellowCard' | undefined => item.icon,
        ),
      ).toEqual(['goldMedal', 'silverMedal', 'redCard', 'yellowCard']);
      expect(medals.props.items.map((item): string | undefined => item.unit)).toEqual([
        '个',
        '个',
        '个',
        '个',
      ]);
    });

    it('四个比率由 ratio.scale 计算，管道支撑率仍是预计算字段', (): void => {
      const page = loadPage();
      const kpi = page.dataSources['kpi-summary'];
      expect(kpi?.compute).toEqual([
        expect.objectContaining({
          op: 'ratio',
          output: 'project-initiation-rate',
          scale: 100,
          onZeroDenominator: 'null',
        }),
        expect.objectContaining({
          op: 'ratio',
          output: 'analysis-meeting-rate',
          scale: 100,
          onZeroDenominator: 'null',
        }),
        expect.objectContaining({
          op: 'ratio',
          output: 'win-rate',
          scale: 100,
          onZeroDenominator: 'null',
        }),
        expect.objectContaining({
          op: 'ratio',
          output: 'review-rate',
          scale: 100,
          onZeroDenominator: 'null',
        }),
      ]);
      expect(kpi?.source.type).toBe('query');
      expect(kpi?.fields['pipeline-support-rate']?.type).toBe('number');
      for (const source of Object.values(page.dataSources)) {
        expect(source.source.type).toBe('query');
        expect(source.compute ?? []).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ op: 'joinAggregate' })]),
        );
      }
    });

    it('完整 Region 候选授权查询后，各页签数据源就绪且比率按百分数刻度产出', async (): Promise<void> => {
      const page = loadPage();
      let snapshots: PageDataSnapshots = new Map();
      const gateway: RuntimeDataGateway = {
        async fetchFilterCandidates(): Promise<FixtureLevelValues> {
          return {
            kind: 'values',
            candidates: [{ value: 'R99', label: '合成中国', level: 'geo' }],
          };
        },
        async fetchData(_query, context): Promise<FixtureBatch<DataRow>> {
          const source = page.dataSources[context?.dataSourceIds?.[0] ?? ''];
          if (source?.source.type !== 'query' || !source.source.initial) {
            throw new Error('缺少合成数据源');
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
        await vi.waitFor((): void =>
          expect(snapshots.get('overview-by-office')?.status).toBe('ready'),
        );
        stream.setActiveTabs({ 'overview-tabs': 'pre-approval-project' });
        await vi.waitFor((): void => expect(snapshots.get('top-initiated')?.status).toBe('ready'));
        stream.setActiveTabs({ 'overview-tabs': 'lost-order-project' });
        await vi.waitFor((): void => expect(snapshots.get('lost-orders')?.status).toBe('ready'));
      } finally {
        stop();
      }
      for (const sourceId of [
        'kpi-summary',
        'map-regions',
        'overview-by-office',
        'top-initiated',
        'lost-orders',
        'opportunity-tiers',
        'project-levels',
      ]) {
        expect(snapshots.get(sourceId)?.status, sourceId).toBe('ready');
      }
      const kpi = snapshots.get('kpi-summary');
      if (kpi?.status !== 'ready') {
        throw new Error('KPI 未就绪');
      }
      expect(kpi.rows[0]).toMatchObject({
        'project-initiation-rate': 42.857142857142854,
        'analysis-meeting-rate': 86.25,
        'win-rate': 61.53846153846154,
        'review-rate': 64.58333333333334,
        'pipeline-support-rate': 98.2,
      });
    });

    it('地图使用四档图例和年度销售预测 tooltip，概览表按设计结构为八列', (): void => {
      const page = loadPage();
      const board = page.sections.find((section): boolean => section.id === 'map-board');
      const map = board?.components.find(
        (component): component is Extract<typeof component, { type: 'mapChart' }> =>
          component.type === 'mapChart',
      );
      if (!map || map.type !== 'mapChart') {
        throw new Error('缺少地图');
      }
      expect(map.props.variant).toBe('regionalOverview');
      expect(map.props.pinnedSummary).toBeUndefined();
      expect(map.props.legend).toEqual({
        title: '管道支持率',
        bands: [
          { label: '0', from: 0 },
          { label: '1%~50%', from: 1 },
          { label: '51%~80%', from: 51 },
          { label: '80%以上', from: 80 },
        ],
      });
      expect(map.props.tooltipFields?.map((field): string => field.label)).toEqual([
        '机会点数',
        '预签金额',
        '年度销售预测',
      ]);

      const compositeCards = board?.components.filter(
        (component): component is Extract<typeof component, { type: 'compositeCard' }> =>
          component.type === 'compositeCard',
      );
      expect(
        compositeCards?.map((component): boolean | undefined => component.props.dividers),
      ).toEqual([false, false, false]);

      const tabs = board?.components.find(
        (component): component is Extract<typeof component, { type: 'tabContainer' }> =>
          component.type === 'tabContainer',
      );
      if (!tabs || tabs.type !== 'tabContainer') {
        throw new Error('缺少 Tab 容器');
      }
      expect(tabs.props.variant).toBe('compact');
      expect(tabs.props.tabs.map((tab): string => tab.label)).toEqual([
        '概览',
        'TOP预签项目',
        '丢单项目',
      ]);
      const overviewTab = tabs.props.tabs[0];
      const overview =
        overviewTab && 'component' in overviewTab ? overviewTab.component : undefined;
      if (!overview || overview.type !== 'table') {
        throw new Error('缺少概览表');
      }
      expect(overview.props).toMatchObject({ variant: 'embedded', bottomFade: true });
      expect(overview.props.fit).toBe('container');
      expect(overview.props.columns).toHaveLength(8);
      expect(
        overview.props.columns.map((column): string | undefined =>
          column.kind === 'group' ? column.title : column.title,
        ),
      ).toEqual([
        '排名',
        '代表处',
        '区域',
        '预签\n金额',
        '管道\n支撑率',
        '项目分析会召开率',
        '本月新\n签单',
        '立项率',
      ]);
      expect(
        overview.props.columns.every(
          (column): number | true | undefined => column.kind === 'group' || column.width,
        ),
      ).toBe(true);

      const overviewSource = page.dataSources['overview-by-office'];
      if (overviewSource?.source.type !== 'query') {
        throw new Error('概览数据必须是受控查询');
      }
      const overviewRows = overviewSource.source.initial?.rows ?? [];
      expect(overviewRows).toHaveLength(8);
      expect(overviewRows.map((row): FieldValue => row.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      const officeCodes = overviewRows.map((row): FieldValue => row['rep-office-code']);
      expect(new Set(officeCodes).size).toBe(8);
      expect(officeCodes).toEqual([
        'SH-01',
        'BJ-01',
        'GD-01',
        'SZ-01',
        'HZ-01',
        'CD-01',
        'SG-01',
        'TJ-01',
      ]);
    });

    it('地图末级 navigate 携带普通筛选参数，TOP 表 query 带 party-number', (): void => {
      const page = loadPage();
      const allComponents = page.sections.flatMap((section): Component[] => section.components);
      const map = findFirstByType(allComponents, 'mapChart', '缺少地图');
      const mapNavigate = requireNavigateAction('缺少地图 navigate', map.props.actions);

      const instance = instantiate(page);
      const filters = createFilterState(initialFilterValues(instance.filters ?? []));
      filters.write('region', {
        type: 'dimension',
        dimension: 'rep-office-name',
        values: ['北京代表处'],
        level: 'office',
      });
      let current = new Map();
      filters.subscribe((next): void => {
        current = new Map(next);
      })();
      const listSearch = new URL(
        navigationHref(mapNavigate, current, new Map()),
        'https://host.example',
      ).search;
      const listParams = new URLSearchParams(listSearch);
      expect(listParams.get('mtime')).toBe('2026-04');
      expect(listParams.get('region')).toBe('北京代表处');
      expect(listParams.has('as-of-date')).toBe(false);
      expect(listParams.has('project-level')).toBe(false);
      expect(listSearch).not.toContain('p:');

      const restored = createFilterState();
      restored.fromURL(listSearch, instance.filters ?? []);
      let restoredValues = new Map();
      restored.subscribe((next): void => {
        restoredValues = new Map(next);
      })();
      expect(restoredValues.get('mtime')).toEqual({
        type: 'timePoint',
        granularity: 'month',
        value: '2026-04',
      });
      expect(restoredValues.has('as-of-date')).toBe(false);
      expect(restoredValues.has('project-level')).toBe(false);

      const tabs = findFirstByType(allComponents, 'tabContainer', '缺少 Tab 容器');
      const initiatedTab = tabs.props.tabs.find(
        (tab): boolean => tab.id === 'pre-approval-project',
      );
      const initiated =
        initiatedTab && 'component' in initiatedTab ? initiatedTab.component : undefined;
      if (!initiated || initiated.type !== 'table') {
        throw new Error('缺少 TOP 表');
      }
      const topNavigate = requireNavigateAction('缺少 TOP navigate', initiated.props.actions);
      const topInitiated = page.dataSources['top-initiated'];
      const row =
        topInitiated?.source.type === 'query' ? (topInitiated.source.initial?.rows[0] ?? {}) : {};
      const search = new URL(
        navigationHref(topNavigate, new Map(), new Map(), row),
        'https://host.example',
      ).search;
      const params = new URLSearchParams(search);
      expect(new URL(topNavigate.href, 'https://host.example').pathname).toBe(
        '/pages/ioc-project-detail',
      );
      expect(params.get('party-number')).toBe('PN10001');
      expect(params.get('opportunity-code')).toBe('OPP202604001');
    });
  });
});

describe('ioc-project-detail', (): void => {
  type PageDataSnapshots = __m_PageDataSnapshots_2;
  /**
   * IOC 项目详情页骨架的回归:页面文档 + 计算阶段 + 页面参数三者合起来
   * 是否真的产出可渲染的内容。`pnpm validate` 只证明结构与不变式成立,
   * 证明不了「小计行真的算出来了」。
   */
  const document = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          '../../../../pages/business/dashboard/ioc/project/ioc-project-detail.json',
          import.meta.url,
        ),
      ),
      'utf8',
    ),
  ) as Record<string, unknown>;

  function loadPage(search: string): Page {
    const declared = parsePage(document);
    if (!declared.ok) {
      throw new Error(JSON.stringify(declared.errors));
    }
    const params = resolvePageParams(search, declared.page.params ?? []);
    expect(params.missing).toEqual([]);
    const parsed = parsePage(document, { textValues: { values: params.values } });
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  function snapshotsOf(page: Page): PageDataSnapshots {
    let snapshots: PageDataSnapshots = new Map();
    orchestrate(page, {
      // 默认筛选下编排器直接用 source.initial 的内嵌行，不发请求。
      async fetchData(): Promise<never> {
        throw new Error('默认筛选下不应发起查询');
      },
    }).subscribe((next): void => {
      snapshots = next;
    });
    return snapshots;
  }

  function readyRows(snapshots: PageDataSnapshots, sourceId: string): Row[] {
    const snapshot = snapshots.get(sourceId);
    if (snapshot?.status !== 'ready') {
      throw new Error(`数据源 ${sourceId} 未就绪:${snapshot?.status}`);
    }
    return snapshot.rows;
  }

  describe('ioc-project-detail 骨架', (): void => {
    it('声明 5.3 看板形态并关闭统一工具栏，基本信息与项目规范性按冻结轨道并排', (): void => {
      const page = loadPage('');
      // 详情页保留6.12全空策略与6.144标准看板无顶部工具栏声明，由首节 reportHeader 承担页头。
      expect(page.schemaVersion).toBe('6.155');
      // 预测汇总显式使用6.12全空策略，旧版本不得静默忽略。
      expect(requiredMinorVersion(document)).toBe(12);
      expect(page.layout).toBe('dashboard');
      expect(page.dashboardToolbar).toBeUndefined();
      expect(page.sections.map((section): string => section.id)).toEqual([
        'page-header',
        'project-profile',
        'sales-forecast',
        'project-narrative',
      ]);

      const profile = page.sections.find((section): boolean => section.id === 'project-profile');
      expect(profile?.container).toBe('plain');
      expect(profile?.title).toBeUndefined();
      expect(profile?.columnTracks).toEqual([225, 583]);
      expect(
        profile?.components.map((component): Array<string | number | undefined> => [
          component.id,
          component.layout.span,
          component.props.title,
        ]),
      ).toEqual([
        ['basics-panel', 1, '项目基本信息'],
        ['project-norms', 1, '项目规范性'],
      ]);

      const norms = profile?.components.find(
        (component): boolean => component.id === 'project-norms',
      );
      expect(norms?.type).toBe('compositeCard');
      expect(norms?.type === 'compositeCard' ? norms.props.variant : undefined).toBe(
        'projectNorms',
      );
      const basics = profile?.components.find(
        (component): boolean => component.id === 'basics-panel',
      );
      expect(basics?.type === 'keyValuePanel' ? basics.props.variant : undefined).toBe(
        'detailSummary',
      );
      expect(
        basics?.type === 'keyValuePanel'
          ? basics.props.items.map((item): string => item.label)
          : undefined,
      ).toEqual([
        '地区部/代表处',
        '最终客户',
        'Owner/BD',
        '主要竞争对手',
        '预签日期',
        '销售状态',
        '销售伙伴',
        '解决方案伙伴',
      ]);
      expect(
        norms?.type === 'compositeCard'
          ? norms.props.components.map((component): Array<string | number | undefined> => [
              component.id,
              component.type,
              component.layout.span,
              'title' in component.props ? component.props.title : undefined,
            ])
          : undefined,
      ).toEqual([
        ['operation-norm-panel', 'keyValuePanel', 12, '项目运作规范性'],
        ['customer-relation-panel', 'keyValuePanel', 12, '客户关系规范性'],
      ]);

      const narrative = page.sections.find(
        (section): boolean => section.id === 'project-narrative',
      );
      expect(narrative?.container).toBe('plain');
      expect(narrative?.components.map((component): string => component.id)).toEqual([
        'project-background',
        'project-objectives',
        'competitor-update',
        'latest-analysis-meeting',
        'risk-management',
        'project-progress',
      ]);
      expect(
        narrative?.components.every((component): boolean => component.layout.span === 12),
      ).toBe(true);
      expect(
        narrative?.components.map((component): FieldTextVariant =>
          component.type === 'fieldText' ? component.props.variant : undefined,
        ),
      ).toEqual([
        'narrativeShort',
        'narrativeShort',
        'narrativeShort',
        'narrativeMeeting',
        'narrativeRisk',
        'narrativeProgress',
      ]);

      const forecast = page.sections.find((section): boolean => section.id === 'sales-forecast')
        ?.components[0];
      expect(forecast?.type).toBe('table');
      if (forecast?.type === 'table') {
        expect(forecast.props).toMatchObject({
          title: '销售预测',
          variant: 'forecastMatrix',
          fit: 'container',
          rowKindField: 'row-kind',
          mergeBy: 'business-type',
        });
        expect(forecast.props.columns).toHaveLength(14);
      }
    });

    it('页面参数默认值让页面独立可渲染，URL 取值覆盖默认值', (): void => {
      const header = loadPage('').sections[0].components[0];
      expect(header.props).toMatchObject({
        title: 'XX 云迁移项目',
        variant: 'projectDetail',
        badge: 'OPP202604001',
        asOf: { label: '数据月份', value: '202604' },
        tags: ['运营商', 'L1', '已立项', '战略客户'],
      });

      const overridden = loadPage('page-title=%E8%BF%81%E7%A7%BB%E4%B8%80%E6%9C%9F').sections[0]
        .components[0];
      expect(overridden.props).toMatchObject({ title: '迁移一期' });
    });

    it('销售预测表按业务类型产出小计行，并在末尾产出全局合计行', (): void => {
      const rows = readyRows(snapshotsOf(loadPage('')), 'sales-forecast');

      expect(rows.map((row): FieldValue[] => [row['business-type'], row['row-kind']])).toEqual([
        ['CORE', null],
        ['CORE', null],
        ['CORE', null],
        ['CORE', null],
        ['CORE', null],
        ['CORE', null],
        ['CORE合计', 'subtotal'],
        ['云通信', null],
        ['云通信', null],
        ['云通信合计', 'subtotal'],
        ['合计', 'total'],
      ]);

      const details = rows.filter((row): boolean => row['row-kind'] === null);
      const total = requiredFixture(rows.at(-1), 'last row');
      expect(total['object-forecast-jan']).toBe(
        details.reduce((sum, row): number => sum + Number(row['object-forecast-jan']), 0),
      );
    });

    it('客户关系规范性行转列为一行，专题交流缺失时取技术交流', (): void => {
      const rows = readyRows(snapshotsOf(loadPage('')), 'customer-relation');

      expect(rows).toEqual([
        {
          'high-level-visit-count': 5,
          'company-visit-count': 3,
          'workshop-exchange-count': 2,
          'summit-meeting-count': null,
          'circle-activities-count': 4,
        },
      ]);
    });

    it('基本信息与长文本来自同一条记录', (): void => {
      const rows = readyRows(snapshotsOf(loadPage('')), 'project-detail');

      expect(rows).toHaveLength(1);
      expect(rows[0]['party-company-name']).toBe('XX 科技有限公司');
      expect(rows[0]['region-office-display']).toBe('欧洲地区部 / 德国代表处');
      expect(rows[0]['owner-bd-display']).toBe('张三 / 李四');
      expect(String(rows[0]['project-risks'])).toContain('迁移窗口审批');
      for (const field of [
        'project-background',
        'project-objectives',
        'project-help-required',
        'competitor-update',
        'project-risks',
        'project-progress',
        'latest-analysis-meeting-topic',
        'latest-analysis-meeting-conclusion',
      ]) {
        expect(rows[0]).toHaveProperty(field);
      }
      expect(String(rows[0]['latest-analysis-meeting-display'])).toContain('2026-04-10');
      expect(String(rows[0]['risk-management-display'])).toContain('困难求助');
    });
  });
});

describe('ioc-project-forecast', (): void => {
  const months = [
    'jan',
    'feb',
    'mar',
    'apr',
    'may',
    'jun',
    'jul',
    'aug',
    'sep',
    'oct',
    'nov',
    'dec',
  ];
  function load(): Page {
    const result = parsePage(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../../pages/business/dashboard/ioc/project/ioc-project-detail.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }
    return result.page;
  }

  describe('项目详情全年销售预测', (): void => {
    it('12个月的客观/提拉/合计全部绑定到表格，表头不误标固定万元', (): void => {
      const page = load();
      const table = page.sections.find((section): boolean => section.id === 'sales-forecast')
        ?.components[0];
      if (table?.type !== 'table') {
        throw new Error('缺少销售预测表');
      }
      const groups = table.props.columns.filter(
        (column): column is Extract<typeof column, { kind: 'group' }> => column.kind === 'group',
      );
      expect(groups.map((group): string => group.title)).toEqual(
        months.map((_, index): string => `${index + 1}月`),
      );
      for (const [index, group] of groups.entries()) {
        expect(
          group.children.map((column): FieldBinding | undefined =>
            column.kind === 'group' ? undefined : column.field,
          ),
        ).toEqual(
          ['object', 'lift', 'total'].map(
            (prefix): string => `${prefix}-forecast-${months[index]}`,
          ),
        );
      }
      expect(groups.flatMap((group): TableColumnNode[] => group.children)).toHaveLength(36);
    });

    it.each(months)('%s 小计和总计不重复累加，零值、负值及缺失明细保留', (month): void => {
      const source = load().dataSources['sales-forecast'];
      const measures = ['object', 'lift', 'total'].map(
        (prefix): string => `${prefix}-forecast-${month}`,
      );
      const inputs = [
        { 'business-type': 'A', [measures[0]]: 100, [measures[1]]: 0, [measures[2]]: 100 },
        { 'business-type': 'A', [measures[0]]: -20, [measures[1]]: null, [measures[2]]: -20 },
        { 'business-type': 'B', [measures[0]]: 40, [measures[1]]: 10, [measures[2]]: 50 },
      ];
      const frozen = structuredClone(inputs);
      const rows = applyComputation(source.compute ?? [], inputs);
      expect(inputs).toEqual(frozen);
      expect(rows.filter((row): boolean => row['row-kind'] === 'subtotal')).toHaveLength(2);
      expect(rows.find((row): boolean => row['row-kind'] === 'subtotal')).toMatchObject({
        [measures[0]]: 80,
        [measures[1]]: 0,
        [measures[2]]: 80,
      });
      expect(rows.at(-1)).toMatchObject({
        'row-kind': 'total',
        [measures[0]]: 120,
        [measures[1]]: 10,
        [measures[2]]: 130,
      });
      expect(rows[1]?.[measures[1]]).toBeNull();
    });

    it('沿用金额契约的自适应单位，显示不修改元计量的原始值', (): void => {
      const source = load().dataSources['sales-forecast'];
      const field = source.fields['object-forecast-dec'];
      if (field.type !== 'money') {
        throw new Error('预测字段必须为金额');
      }
      const format = field.defaultFormat;
      expect(format).toBe('cny-adaptive');
      expect(formatValue(5000000, format)).toBe('500万');
      expect(formatValue(100000000, format)).toBe('1亿');
      expect(formatValue(0, format)).toBe('0元');
      expect(formatValue(null, format)).toBe('—');
    });
    it('实际预测页面显式采用全空汇总为零，明细仍为空', (): void => {
      const source = load().dataSources['sales-forecast'];
      const rows = applyComputation(source.compute ?? [], [
        { 'business-type': 'A', 'object-forecast-jan': null },
      ]);
      expect(rows[0]?.['object-forecast-jan']).toBeNull();
      expect(
        rows
          .filter((row): boolean => row['row-kind'] != null)
          .map((row): FieldValue => row['object-forecast-jan']),
      ).toEqual([0, 0]);
    });
  });
});

describe('ioc-project-navigation', (): void => {
  function load(name: string): Page {
    const document: unknown = JSON.parse(
      readFileSync(
        requiredFixture(
          pageFilesById(fileURLToPath(new URL('../../../../pages', import.meta.url))).get(name),
          'page path',
        ),
        'utf8',
      ),
    );
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  function component(page: Page, id: string): Component {
    const result = flattenPageComponents(page).find((value): boolean => value.id === id);
    if (!result) {
      throw new Error(`缺少组件 ${id}`);
    }
    return result;
  }

  function detailURL(page: Page, id: string, filters: FilterValues, detailRow: Row): URL {
    const table = component(page, id);
    if (table.type !== 'table') {
      throw new Error('不是表格');
    }
    const action = table.props.actions?.find(
      (candidate): candidate is Extract<typeof candidate, { navigate: NavigationTarget }> =>
        'navigate' in candidate,
    );
    if (!action || !('navigate' in action)) {
      throw new Error(`缺少详情导航 ${id}`);
    }
    return new URL(
      navigationHref(action.navigate, filters, new Map(), detailRow),
      'https://example.test',
    );
  }

  const row: Row = {
    'page-title': '不应采用的通用标题',
    'project-initiation-name': '匿名立项项目',
    'opportunity-name': '匿名丢单机会点',
    'opportunity-code': 'OPP-ONE',
    mtime: '202603',
    'ati-status-label': '无需立项',
    'party-number': 'CUSTOMER-ONE',
    'project-initiation-level': 'L3',
    'public-cloud-na-level-name': '普通客户',
    'sub-industry-level1-name': '互联网',
  };

  // Source report project-overview D7/D8/E3/E4 and opportunity-list E.
  // Deliberately different page/row periods; no production query assertions.
  describe('IOC 项目导航：按真实消费者区分日期与目标', (): void => {
    it.each(['initiated-table', 'lost-table'])(
      '%s 使用当前页面月份，目标参数可解析',
      (id): void => {
        const page = load('ioc-project-overview');
        const instance = initializePageParams(
          page,
          resolvePageParams('', page.params ?? []).values,
        );
        const filters = initialFilterValues(instance.filters ?? []);
        filters.set('mtime', { type: 'timePoint', granularity: 'month', value: '2026-04' });
        const target = detailURL(page, id, filters, row);
        expect(target.pathname).toBe('/pages/ioc-project-detail');
        expect(target.searchParams.get('mtime')).toBe('2026-04');
        expect(target.searchParams.get('opportunity-code')).toBe('OPP-ONE');
        expect(target.searchParams.get('party-number')).toBe('CUSTOMER-ONE');
        expect(target.searchParams.get('page-title')).toBe(
          id === 'initiated-table' ? '匿名立项项目' : '匿名丢单机会点',
        );
        expect(target.searchParams.get('ati-status-label')).toBe(
          id === 'initiated-table' ? '已立项' : '无需立项',
        );
        const destination = load('ioc-project-detail');
        const resolved = resolvePageParams(target.search, destination.params ?? []);
        expect(resolved.missing).toEqual([]);
        expect(resolved.values.get('mtime')).toBe('2026-04');
        expect(resolved.values.get('opportunity-code')).toBe('OPP-ONE');

        // Selection after opening must use the new filter, not the saved report-month.
        filters.set('mtime', { type: 'timePoint', granularity: 'month', value: '2026-05' });
        expect(detailURL(page, id, filters, row).searchParams.get('mtime')).toBe('2026-05');
      },
    );

    it('清单到详情仍使用行月份，页面月份不同也不覆盖', (): void => {
      const filters: FilterValues = new Map([
        ['mtime', { type: 'timePoint', granularity: 'month', value: '2026-04' }],
      ]);
      const target = detailURL(load('ioc-opportunity-list'), 'opportunity-table', filters, row);
      expect(target.searchParams.get('mtime')).toBe('202603');
      expect(target.searchParams.get('opportunity-code')).toBe('OPP-ONE');
    });

    it('已立项数量和预签金额分别绑定对应口径，不能显示全部机会点金额', (): void => {
      const card = component(load('ioc-project-overview'), 'initiation-summary');
      if (card.type !== 'metricCard') {
        throw new Error('不是指标卡');
      }
      expect(card.props.rows[0]).toMatchObject({
        label: '已立项',
        unit: '个',
        valueField: { field: 'initiated-cnt', format: 'number-grouped' },
        changes: [
          { label: '预签金额', field: { field: 'initiated-amount', format: 'cny-adaptive' } },
        ],
      });
    });
  });
});
