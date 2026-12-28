import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { runPageDryRun } from '../metriccanvas-authoring/core/page/dry-run';
import {
  GOVERNANCE_OPERATIONS,
  runGovernanceOperation,
} from '../metriccanvas-authoring/core/page/governance-operations';
import type { PageIntentCheck } from '../metriccanvas-authoring/core/page/intent-lint';
import {
  scaffoldTablePage,
  type TableScaffoldKind,
} from '../metriccanvas-authoring/core/page/table-scaffold';
import { walkDocumentComponents } from '../packages/page/src/components/component-walk';
import { parsePage } from '../packages/page/src/index';
import { lintPageTables } from '../packages/page/src/lint/table-linter';

const repoRoot = resolve(import.meta.dirname, '..');
const authoringSchema: typeof import('../contracts/metriccanvas/page/schema.authoring.json') =
  JSON.parse(
    readFileSync(resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json'), 'utf8'),
  );
const validateAuthoring = new Ajv({ allErrors: true, strict: false }).compile(authoringSchema);

describe('deterministic table.scaffold builder (Phase 2)', (): void => {
  const kinds: TableScaffoldKind[] = [
    'multi-metric-paged-join',
    'multi-metric-record-join',
    'multi-object-paged-union',
    'pinned-summary',
  ];

  for (const kind of kinds) {
    it(`generates a valid 6.143 canonical page with zero linter warnings for ${kind}`, (): void => {
      const doc = scaffoldTablePage({
        kind,
        pageId: `scaffold-${kind}`,
        title: `脚手架测试：${kind}`,
      });

      const parsed = parsePage(doc);
      expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
      expect(validateAuthoring(doc), JSON.stringify(validateAuthoring.errors)).toBe(true);

      const lint = lintPageTables(doc);
      expect(lint.warnings).toEqual([]);
      expect(lint.ok).toBe(true);
    });
  }

  it('prevents non-page-selecting supplement columns from becoming sortable in records mode', (): void => {
    const doc = scaffoldTablePage({
      kind: 'multi-metric-record-join',
      pageId: 'scaffold-records-safe',
      title: '记录模式安全排序',
      columns: [
        {
          field: 'approve-time',
          title: '审批时间',
          queryField: '审批时间',
          sortable: true,
          member: 'main',
        },
        {
          field: 'owner',
          title: '责任人',
          queryField: '责任人',
          sortable: true,
          member: 'supplement',
        },
      ],
    });
    expect(parsePage(doc).ok).toBe(true);
    expect(lintPageTables(doc).warnings).toEqual([]);
  });
});

interface ScaffoldReceiptData {
  ok: boolean;
  archetype: string;
  document: Record<string, unknown>;
  pendingSlots: Array<{ slotId: string; componentId: string; componentType: string }>;
  intentSummary: PageIntentCheck;
  warnings: Array<{ code: string; path: string }>;
}

function collectTypes(doc: Record<string, unknown>): Set<string> {
  const types = new Set<string>();
  walkDocumentComponents(doc, (comp): void => {
    if (typeof comp.type === 'string') {
      types.add(comp.type);
    }
  });
  return types;
}

function assertCleanScaffold(input: Record<string, unknown>): ScaffoldReceiptData {
  const receipt = runGovernanceOperation('page.scaffold', input);
  expect(receipt.status, JSON.stringify(receipt.diagnostics)).toBe('ok');
  const data = receipt.data as unknown as ScaffoldReceiptData;
  expect(data.ok).toBe(true);
  expect(data.warnings).toEqual([]);

  const parsed = parsePage(data.document, {
    evaluation: { instant: '2026-10-19T00:00:00Z', timeZone: 'Asia/Shanghai' },
  });
  expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
  expect(validateAuthoring(data.document), JSON.stringify(validateAuthoring.errors)).toBe(true);

  const linted = runGovernanceOperation('page.lint', {
    document: data.document,
    intentCheck: data.intentSummary,
  });
  if (data.pendingSlots.length === 0) {
    expect(linted.status, JSON.stringify(linted.diagnostics)).toBe('ok');
    expect(linted.data.ok).toBe(true);
    expect(linted.data.warnings).toEqual([]);
  }
  return data;
}

describe('page.scaffold 4-archetype compiler and page.lint(intentCheck)', (): void => {
  it('compiles all 13 active Dashboard components in one shot with zero pendingSlots and zero errors/warnings', (): void => {
    expect(GOVERNANCE_OPERATIONS['page.scaffold']).toBeDefined();

    const data = assertCleanScaffold({
      archetype: 'custom',
      pageId: 'all-13-dashboard-components',
      title: '13 活跃组件全覆盖看板',
      notice: '统计口径：全量实时 DQE 查询',
      header: { filters: ['region', 'keyOffice', 'currency', 'period', 'monthPoint'] },
      sections: [
        {
          id: 'sec-kpi',
          container: 'plain',
          components: [
            {
              type: 'metricCard',
              title: '签约额',
              metric: '签约额',
              progressMetric: '签约达成率',
              extraMetrics: [{ label: '同比', metric: '签约额同比' }],
            },
          ],
        },
        {
          id: 'sec-geo-pie',
          components: [
            { type: 'mapChart', title: '区域热力', map: 'china', dim: '省份', metric: '签约额' },
            { type: 'pieChart', title: '行业占比', donut: true, dim: '行业', metric: '签约额' },
          ],
        },
        {
          id: 'sec-charts',
          container: 'card',
          components: [
            {
              type: 'barChart',
              title: '区域双轴对比',
              dim: '地区部',
              metrics: [
                { label: '签约额', metric: '签约额', kind: 'bar', axis: 'primary', unit: '万元' },
                {
                  label: '达成率',
                  metric: '签约达成率',
                  kind: 'line',
                  axis: 'secondary',
                  unit: '%',
                },
              ],
            },
            {
              type: 'lineChart',
              title: '月度双轴趋势',
              dim: '统计月份',
              dualAxis: true,
              metrics: [
                { label: '签约额', metric: '签约额', unit: '万元' },
                { label: '回款率', metric: '回款率', unit: '%' },
              ],
            },
          ],
        },
        {
          id: 'sec-composite-and-actions',
          container: 'plain',
          components: [
            {
              type: 'compositeCard',
              title: '口径切换分析',
              components: [
                {
                  type: 'filterGroup',
                  title: '统计口径',
                  dim: '统计口径',
                  options: [
                    { value: 'signed', label: '签约口径' },
                    { value: 'revenue', label: '收入口径' },
                  ],
                },
                { type: 'barChart', dim: '产品线', metric: '签约额' },
              ],
            },
            { type: 'button', title: '下钻明细' },
          ],
        },
        {
          id: 'sec-tabs',
          container: 'plain',
          components: [
            {
              type: 'tabContainer',
              tabs: [
                {
                  label: '区域明细',
                  components: [
                    {
                      type: 'table',
                      title: '明细表',
                      dims: ['地区部'],
                      metrics: ['签约额', '回款率'],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          id: 'sec-narrative',
          container: 'plain',
          components: [
            { type: 'text', body: '业务备注说明', variant: 'plain' },
            {
              type: 'fieldText',
              title: '进展摘要',
              dim: '项目进展说明',
              variant: 'narrativeShort',
            },
          ],
        },
      ],
    });

    expect(data.pendingSlots).toEqual([]);
    expect(JSON.stringify(data.document)).not.toContain('__PENDING_');

    const active13 = [
      'barChart',
      'button',
      'compositeCard',
      'fieldText',
      'filterGroup',
      'iocHeader',
      'lineChart',
      'mapChart',
      'metricCard',
      'pieChart',
      'tabContainer',
      'table',
      'text',
    ];
    expect([...collectTypes(data.document)].sort()).toEqual(active13);
  });

  function buildOverviewBenchmarkSpec(): Record<string, unknown> {
    return {
      archetype: 'overview',
      pageId: 'ioc-overview-benchmark',
      title: '经营总览标杆页',
      slots: {
        kpiStrip: [
          {
            type: 'metricCard',
            title: '累计签约额',
            variant: 'primaryDetail',
            metric: '签约额',
            progressMetric: '签约达成率',
          },
          {
            type: 'metricCard',
            title: '重点签约构成',
            variant: 'compactStrip',
            metric: '签约额',
            extraMetrics: [{ label: '重点签约额', metric: '重点签约额' }],
          },
          {
            type: 'metricCard',
            title: '回款概览',
            variant: 'compactStack',
            metric: '回款额',
            extraMetrics: [{ label: '签约达成率', metric: '签约达成率' }],
          },
        ],
        primarySplit: {
          left: {
            type: 'mapChart',
            title: '中国区域热力',
            map: 'china',
            dim: '省份',
            metric: '签约额',
          },
          right: {
            type: 'table',
            title: '地区部排名',
            dims: ['地区部'],
            metrics: ['签约额', '签约达成率'],
          },
        },
        tabs: [
          {
            label: '区域明细',
            components: [
              { type: 'table', dims: ['地区部', '代表处'], metrics: ['签约额', '回款额'] },
            ],
          },
        ],
      },
    };
  }

  it('merges multi-card kpiStrip into ds-kpi-strip and deduplicates repeated metrics', (): void => {
    const data = assertCleanScaffold(buildOverviewBenchmarkSpec());

    expect(data.pendingSlots).toEqual([]);
    const sections = data.document.sections as Array<{
      id: string;
      container?: string;
      components: Array<{
        type: string;
        layout?: { span: number };
        data?: { main: string };
        props: Record<string, unknown>;
      }>;
    }>;

    // Header isomorphism: overview -> back:false + IOC filter order [keyOffice, period, region]
    const header = sections[0]?.components[0];
    expect(header?.type).toBe('iocHeader');
    expect(header?.props.back).toBe(false);
    const headerFilterTypes = (header?.props.components as Array<{ type: string }>).map(
      (c): string => c.type,
    );
    expect(headerFilterTypes).toEqual(['keyOfficeFilter', 'periodFilter', 'regionFilter']);

    // kpiStrip merges into single ds-kpi-strip with metric deduplication
    const kpiSection = sections.find((s): boolean => s.id === 'kpi-strip-section');
    expect(kpiSection?.container).toBe('plain');
    expect(kpiSection?.components).toHaveLength(3);
    for (const card of kpiSection?.components ?? []) {
      expect(card.data?.main).toBe('ds-kpi-strip');
    }
    const sources = data.document.dataSources as Record<
      string,
      {
        fields: Record<string, { queryField: string }>;
        source: { query: { body: { dsl_list: Array<{ output_metrics: string[] }> } } };
      }
    >;
    const kpiSource = sources['ds-kpi-strip'];
    expect(kpiSource).toBeDefined();
    expect(kpiSource.source.query.body.dsl_list[0]?.output_metrics).toEqual([
      '签约额',
      '签约达成率',
      '重点签约额',
      '回款额',
    ]);
    // Card 1 and Card 2 share the exact deduplicated field ID for '签约额'
    const card1Rows = kpiSection?.components[0]?.props.rows as Array<{ valueField: string }>;
    const card2Rows = kpiSection?.components[1]?.props.rows as Array<{ valueField: string }>;
    expect(card1Rows[0]?.valueField).toBe(card2Rows[0]?.valueField);

    // primarySplit 8:4 + plain tabContainer
    const splitSection = sections.find((s): boolean => s.id === 'primary-split-section');
    expect(splitSection?.components.map((c): number | undefined => c.layout?.span)).toEqual([8, 4]);
    const tabSection = sections.find((s): boolean => s.id === 'detail-tabs-section');
    expect(tabSection?.container).toBe('plain');
  });

  it.each([
    {
      archetype: 'topic' as const,
      pageId: 'ioc-topic-benchmark',
      title: '行权治理专题页',
      expectedBack: 'auto',
      expectedFilters: ['keyOfficeFilter', 'periodFilter', 'regionFilter'],
      slots: {
        kpiStrip: [
          { type: 'metricCard', title: '规范率', metric: '商务申请规范率' },
          { type: 'metricCard', title: '及时率', metric: '审批及时率' },
        ],
        charts: [
          {
            type: 'barChart',
            title: '地区部对比',
            dim: '地区部',
            metrics: [
              {
                label: '规范率',
                metric: '商务申请规范率',
                kind: 'bar',
                axis: 'primary',
                unit: '%',
              },
              {
                label: '平均耗时',
                metric: '平均耗时',
                kind: 'line',
                axis: 'secondary',
                unit: '天',
              },
            ],
          },
        ],
        tables: [
          { type: 'table', title: '治理明细', dims: ['地区部'], metrics: ['商务申请规范率'] },
        ],
      },
    },
    {
      archetype: 'detail' as const,
      pageId: 'ioc-detail-benchmark',
      title: '代表处下钻详情页',
      expectedBack: 'auto',
      expectedFilters: ['periodFilter'],
      slots: {
        kpiStrip: [{ type: 'metricCard', title: '单量', metric: '合同单量' }],
        tables: [
          {
            type: 'table',
            title: '代表处合同明细',
            pagination: 'query',
            dims: ['合同编号', '代表处'],
            metrics: ['签约额'],
          },
        ],
      },
    },
    {
      archetype: 'profile' as const,
      pageId: 'ioc-profile-benchmark',
      title: '项目全貌档案页',
      expectedBack: 'auto',
      expectedFilters: [],
      slots: {
        kpiStrip: [{ type: 'metricCard', title: '项目金额', metric: '项目金额' }],
        narratives: [{ type: 'fieldText', title: '项目背景', dim: '项目背景描述' }],
        tables: [{ type: 'table', title: '里程碑列表', dims: ['里程碑'], metrics: ['完成进度'] }],
      },
    },
  ])(
    'produces structurally isomorphic IOC benchmark page for $archetype archetype',
    ({ archetype, pageId, title, expectedBack, expectedFilters, slots }): void => {
      const data = assertCleanScaffold({ archetype, pageId, title, slots });
      expect(data.archetype).toBe(archetype);
      expect(data.pendingSlots).toEqual([]);

      const sections = data.document.sections as Array<{
        id: string;
        components: Array<{ type: string; props: Record<string, unknown> }>;
      }>;
      const header = sections[0]?.components[0];
      expect(header?.type).toBe('iocHeader');
      expect(header?.props.back).toBe(expectedBack);
      const headerComps = (header?.props.components as Array<{ type: string }> | undefined) ?? [];
      expect(headerComps.map((c): string => c.type)).toEqual(expectedFilters);

      if (archetype === 'profile') {
        expect((header?.props.identity as { title: unknown }).title).toEqual({
          param: 'project-name',
        });
        const params = data.document.params as {
          query: { dimensions: Array<{ id: string }> };
          display: Array<{ id: string }>;
        };
        expect(params.query.dimensions[0]?.id).toBe('entity-id');
        expect(params.display[0]?.id).toBe('project-name');
      }
    },
  );

  it.each(['rankingCard', 'rankingDetailCard', 'aiSummary', 'reportHeader'])(
    'fail-closes forbidden Dashboard component %s both at top-level and nested slots',
    (forbiddenType): void => {
      const topRes = runGovernanceOperation('page.scaffold', {
        archetype: 'overview',
        pageId: `forbid-${forbiddenType.toLowerCase()}`,
        title: '非法组件拦截测试',
        slots: {
          kpiStrip: [{ type: forbiddenType, title: '非法组件' }],
        },
      });
      expect(topRes.status).toBe('error');
      expect(topRes.data.document).toBeUndefined();
      expect(topRes.diagnostics[0]?.code).toBe('INVALID_REQUEST');

      const nestedRes = runGovernanceOperation('page.scaffold', {
        archetype: 'overview',
        pageId: `forbid-nested-${forbiddenType.toLowerCase()}`,
        title: '嵌套非法组件拦截测试',
        slots: {
          tabs: [{ label: '页签1', components: [{ type: forbiddenType }] }],
        },
      });
      expect(nestedRes.status).toBe('error');
      expect(nestedRes.diagnostics[0]?.code).toBe('INVALID_REQUEST');
    },
  );

  it('enforces all 3 page.lint(intentCheck) gates with positive and negative cases', (): void => {
    const clean = assertCleanScaffold({
      archetype: 'topic',
      pageId: 'intent-lint-clean',
      title: '意图门禁测试页',
      slots: {
        charts: [{ type: 'pieChart', title: '占比', dim: '分类', metric: '签约额' }],
        tables: [{ type: 'table', title: '明细', dims: ['地区部'], metrics: ['签约额'] }],
      },
    });

    // 1. INTENT_MISSING_COMPONENT (negative)
    const missingRes = runGovernanceOperation('page.lint', {
      document: clean.document,
      intentCheck: {
        requiredTypes: [{ type: 'pieChart', minCount: 2 }],
      },
    });
    expect(missingRes.status).toBe('partial');
    expect(missingRes.data.ok).toBe(false);
    expect(
      (missingRes.data.warnings as Array<{ code: string }>).map((w): string => w.code),
    ).toContain('INTENT_MISSING_COMPONENT');

    // 2. INTENT_FORBIDDEN_COMPONENT (negative)
    const forbiddenRes = runGovernanceOperation('page.lint', {
      document: clean.document,
      intentCheck: {
        forbiddenTypes: ['pieChart'],
      },
    });
    expect(forbiddenRes.status).toBe('partial');
    expect(forbiddenRes.data.ok).toBe(false);
    expect(
      (forbiddenRes.data.warnings as Array<{ code: string }>).map((w): string => w.code),
    ).toContain('INTENT_FORBIDDEN_COMPONENT');

    // 3. INTENT_PENDING_SLOT_UNBOUND (negative on placeholder scaffold, positive after binding)
    const placeholder = assertCleanScaffold({
      archetype: 'detail',
      pageId: 'intent-lint-pending',
      title: '占位槽未绑定检测',
      slots: {
        kpiStrip: [{ type: 'metricCard', title: '待接数指标' }],
      },
    });
    expect(placeholder.pendingSlots.length).toBeGreaterThan(0);
    const slotId = placeholder.pendingSlots[0].slotId;

    const unboundRes = runGovernanceOperation('page.lint', {
      document: placeholder.document,
      intentCheck: placeholder.intentSummary,
    });
    expect(unboundRes.status).toBe('partial');
    expect(unboundRes.data.ok).toBe(false);
    expect(unboundRes.data.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'INTENT_PENDING_SLOT_UNBOUND',
          path: `/dataSources/${slotId}`,
        }),
      ]),
    );

    // Positive counter-example: replace placeholder queryField with real field -> passes cleanly
    const boundDoc = structuredClone(placeholder.document);
    const boundSources = boundDoc.dataSources as Record<
      string,
      { fields: Record<string, { queryField: string }> }
    >;
    for (const field of Object.values(boundSources[slotId].fields)) {
      field.queryField = '签约额';
    }
    const reboundRes = runGovernanceOperation('page.lint', {
      document: boundDoc,
      intentCheck: placeholder.intentSummary,
    });
    expect(reboundRes.status).toBe('ok');
    expect(reboundRes.data.ok).toBe(true);
    expect(reboundRes.data.warnings).toEqual([]);
  });

  it('fixes dataSource.build for hierarchy levelQueryFields, timePoint, monthRange, and table.scaffold key columns', (): void => {
    const built = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'ds-hierarchy-month',
      dsl: {
        output_dims: ['地区部'],
        output_metrics: ['签约额'],
        filter: { dims: [], metrics: [], time: { period: 'month', is_aggregate: 0 } },
        order: {},
      },
      filterBindings: {
        region: {
          target: 'dimension',
          levelQueryFields: { geo: 'geo_pc_code', 'region-dept': '地区部', office: '代表处' },
        },
        'month-range': { target: 'time' },
        'report-month': { target: 'timePoint', queryField: '统计月份' },
      },
    });
    expect(built.status, JSON.stringify(built.diagnostics)).toBe('ok');

    const tbl = runGovernanceOperation('table.scaffold', {
      kind: 'multi-metric-record-join',
      pageId: 'project-contract-join',
      title: '项目合同联查表',
      joinKey: { field: 'project-code', queryField: '项目编码', label: '项目编码' },
      recordKey: { field: 'contract-record-no', queryField: '合同记录号', label: '合同记录号' },
      columns: [
        { field: 'project-code', title: '项目编码', member: 'main', sortable: true },
        { field: 'contract-record-no', title: '合同记录号', member: 'main' },
        { field: 'contract-amount', title: '合同金额', type: 'money', member: 'main' },
        { field: 'project-owner', title: '项目经理', member: 'supplement' },
      ],
    });
    expect(tbl.status, JSON.stringify(tbl.diagnostics)).toBe('ok');
  });

  it('compiles expanded Wave 4 header presets, dropdowns, rich slots, sectionGroups, and i18n', (): void => {
    const rich = assertCleanScaffold({
      archetype: 'topic',
      pageId: 'wave4-rich-topic',
      title: '商业市场全景专题',
      header: {
        filters: ['keyOffice', 'currency', 'monthRange', 'region', 'numberRange'],
        dropdowns: [{ id: 'industry', label: '产业', dim: '产业' }],
        dataAsOf: '数据截至 2026-08',
        officeNavigateHref: '/pages/rep-detail',
      },
      slots: {
        kpiStrip: [
          {
            type: 'metricCard',
            title: '签约额',
            metric: '签约额',
            yoyMetric: '签约额同比',
            momMetric: '签约额环比',
            definitionTip: true,
            selectTab: { componentId: 'detail-tabs', tabId: 'tab-cust' },
          },
          {
            type: 'metricCard',
            title: '费用率',
            metric: '费用率',
            colorRule: 'inverse',
          },
          { type: 'button', title: '查看机会点', href: '/pages/opps' },
        ],
        charts: [
          {
            type: 'barChart',
            title: '区域达成对比',
            dim: '地区部',
            dualAxis: true,
            metrics: [
              { label: '签约额', metric: '签约额', kind: 'bar', axis: 'primary', unit: '万元' },
              { label: '达成率', metric: '达成率', kind: 'line', axis: 'secondary', unit: '%' },
            ],
            referenceLine: { value: 80, label: '80%达标红线', axis: 'secondary' },
          },
          {
            type: 'pieChart',
            title: '行业占比',
            dim: '行业',
            metric: '签约额',
            donut: true,
            legendTable: true,
          },
        ],
        tables: [
          {
            type: 'table',
            title: '区域明细',
            dims: ['地区部'],
            metrics: ['签约额'],
            expand: true,
            export: true,
            search: true,
            dynamicCurrencyTitle: true,
            drillHref: '/pages/region-detail',
          },
        ],
        detailArea: {
          id: 'detail-tabs',
          type: 'tabContainer',
          tabs: [
            {
              id: 'tab-cust',
              label: '客户明细',
              components: [{ type: 'table', dims: ['客户'], metrics: ['签约额'] }],
            },
            {
              id: 'tab-opp',
              label: '机会点明细',
              components: [{ type: 'table', dims: ['机会点'], metrics: ['签约额'] }],
            },
          ],
        },
      },
      sectionGroups: [
        { id: 'biz', label: '经营视角', sectionIds: ['kpi-strip-section', 'charts-section'] },
        { id: 'detail', label: '明细视角', sectionIds: ['table-section-1', 'detail-area-section'] },
      ],
      i18n: true,
    });
    expect(rich.pendingSlots).toEqual([]);
    expect(JSON.stringify(rich.document)).toContain('"filter":"currency"');
    expect(JSON.stringify(rich.document)).toContain('"sectionGroups"');
    expect(JSON.stringify(rich.document)).toContain('"showDefinition":true');
  });

  it('compiles Wave 4 timeModes, profile paramDim, detail timeModes isolation, and dry-run patch+intentCheck', (): void => {
    // Verify yearOnly, timeModes, datePoint, and profile paramDim
    const modes = assertCleanScaffold({
      archetype: 'custom',
      pageId: 'wave4-time-modes',
      title: '多模式时间看板',
      header: { filters: ['timeModes', 'region'] },
      sections: [
        {
          id: 's1',
          components: [{ type: 'lineChart', title: '走势', dim: '日期', metric: '用量' }],
        },
      ],
    });
    expect(modes.pendingSlots).toEqual([]);

    const yearProf = assertCleanScaffold({
      archetype: 'profile',
      pageId: 'wave4-profile-zero-pending',
      title: '单项目全景',
      header: { filters: [], paramDim: '项目编号' },
      slots: {
        kpiStrip: [{ type: 'metricCard', title: '预算', metric: '预算' }],
        narratives: [{ type: 'fieldText', title: '背景', dim: '项目背景' }],
      },
    });
    expect(yearProf.pendingSlots).toEqual([]);

    // Regression: detail + timeModes + paramDim must omit paramBindings (mutually exclusive with timeModes)
    const detailTimeModes = assertCleanScaffold({
      archetype: 'detail',
      pageId: 'detail-time-modes-param-dim',
      title: '多时间模式明细下钻',
      header: { filters: ['timeModes'], paramDim: '地区部' },
      slots: {
        kpiStrip: [{ type: 'metricCard', title: '签约额', metric: '签约额' }],
        tables: [{ type: 'table', title: '区域明细', dims: ['地区部'], metrics: ['签约额'] }],
      },
    });
    expect(detailTimeModes.pendingSlots).toEqual([]);
    expect(JSON.stringify(detailTimeModes.document)).not.toContain('"paramBindings"');
    expect(detailTimeModes.document.params).toBeUndefined();

    // Verify page.dry-run patch returns patched document + runs intentCheck
    const dry = runPageDryRun(
      {
        document: modes.document,
        patch: [{ op: 'replace', path: '/meta/title', value: '已修补标题' }],
        expectedLayout: 'dashboard',
        evaluation: { instant: '2026-10-19T00:00:00Z', timeZone: 'Asia/Shanghai' },
        intentCheck: modes.intentSummary,
      },
      {
        profile: 'dashboard',
        validateDocument: (doc): { errors: Array<Record<string, unknown>> } => ({
          errors: parsePage(doc, {
            evaluation: { instant: '2026-10-19T00:00:00Z', timeZone: 'Asia/Shanghai' },
          }).errors as unknown as Array<Record<string, unknown>>,
        }),
      },
    );
    expect(dry.status, JSON.stringify(dry.diagnostics)).toBe('ok');
    expect((dry.data.document as { meta?: { title?: string } })?.meta?.title).toBe('已修补标题');
  });
});

function findFieldByQueryField(
  doc: Record<string, unknown>,
  queryField: string,
): Record<string, unknown> | undefined {
  const sources = (doc.dataSources ?? {}) as Record<string, Record<string, unknown>>;
  for (const ds of Object.values(sources)) {
    const fields = (ds.fields ?? {}) as Record<string, Record<string, unknown>>;
    for (const field of Object.values(fields)) {
      if (field.queryField === queryField) {
        return field;
      }
    }
  }
  return undefined;
}

describe('page-currency money semantics across scaffolds and dataSource.build', (): void => {
  it('infers page.scaffold money fields (CNY default, USD explicit) without double-scaling', (): void => {
    const cnyPage = assertCleanScaffold({
      archetype: 'overview',
      pageId: 'money-default-cny-test',
      title: '金额默认人民币',
      slots: {
        kpiStrip: [
          { type: 'metricCard', title: '签约金额', metric: '签约金额', yoyMetric: '签约金额同比' },
          { type: 'metricCard', title: '签约笔数', metric: '签约笔数' },
        ],
        charts: [
          {
            type: 'barChart',
            title: '区域签约额与达标率',
            dim: '地区部',
            dualAxis: true,
            metrics: [
              { metric: '签约金额', axis: 'primary', kind: 'bar' },
              { metric: '达标率', axis: 'secondary', kind: 'line' },
            ],
            referenceLine: { value: 1000000, label: '目标线', axis: 'primary' },
          },
        ],
        tables: [
          {
            type: 'table',
            title: '明细',
            dims: ['地区部'],
            metrics: ['签约金额', '合同金额(万元)', '收入占比'],
          },
        ],
      },
    });
    expect(findFieldByQueryField(cnyPage.document, '签约金额')).toMatchObject({
      type: 'money',
      currency: 'CNY',
    });
    expect(findFieldByQueryField(cnyPage.document, '签约金额同比')).toMatchObject({
      type: 'number',
      defaultFormat: 'percent-adaptive-signed',
    });
    expect(findFieldByQueryField(cnyPage.document, '签约笔数')?.type).toBe('number');
    expect(findFieldByQueryField(cnyPage.document, '合同金额(万元)')?.type).toBe('number');
    expect(findFieldByQueryField(cnyPage.document, '收入占比')).toMatchObject({
      type: 'number',
      defaultFormat: 'percent-1',
    });

    const usdPage = assertCleanScaffold({
      archetype: 'overview',
      pageId: 'money-explicit-usd-test',
      title: '海外收入概览',
      currency: 'USD',
      slots: {
        kpiStrip: [{ type: 'metricCard', title: '合同金额', metric: '合同金额' }],
      },
    });
    expect(findFieldByQueryField(usdPage.document, '合同金额')).toMatchObject({
      type: 'money',
      currency: 'USD',
    });
  });
});

describe('page-currency money semantics in dataSource.build and table.scaffold', (): void => {
  it('infers money fields in dataSource.build and table.scaffold with page currency', (): void => {
    const builtDefault = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'money-cny',
      dsl: {
        output_dims: ['区域'],
        output_metrics: ['签约金额', '合同金额(万元)'],
        filter: { dims: [], metrics: [] },
      },
    });
    expect(builtDefault.status).toBe('ok');
    const cnyFields = Object.values(
      (
        builtDefault.data.sources as Record<
          string,
          { fields: Record<string, Record<string, unknown>> }
        >
      )['money-cny'].fields,
    );
    expect(cnyFields.find((f): boolean => f.queryField === '签约金额')).toMatchObject({
      type: 'money',
      currency: 'CNY',
    });
    expect(cnyFields.find((f): boolean => f.queryField === '合同金额(万元)')?.type).toBe('number');

    const builtUsd = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'money-usd',
      currency: 'USD',
      dsl: {
        output_dims: ['Region'],
        output_metrics: ['Contract Revenue'],
        filter: { dims: [], metrics: [] },
      },
    });
    expect(builtUsd.status).toBe('ok');
    const usdFields = Object.values(
      (
        builtUsd.data.sources as Record<string, { fields: Record<string, Record<string, unknown>> }>
      )['money-usd'].fields,
    );
    expect(usdFields.find((f): boolean => f.queryField === 'Contract Revenue')).toMatchObject({
      type: 'money',
      currency: 'USD',
    });

    const pinnedUsd = scaffoldTablePage({
      kind: 'pinned-summary',
      pageId: 'pinned-usd-test',
      title: '美元置顶汇总',
      currency: 'USD',
    });
    expect(parsePage(pinnedUsd).ok).toBe(true);
    expect(findFieldByQueryField(pinnedUsd, 'amount')).toMatchObject({
      type: 'money',
      currency: 'USD',
    });
  });
});
