import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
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

  const parsed = parsePage(data.document);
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
                { label: '达成率', metric: '签约达成率', kind: 'line', axis: 'secondary', unit: '%' },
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
                    { type: 'table', title: '明细表', dims: ['地区部'], metrics: ['签约额', '回款率'] },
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
            { type: 'fieldText', title: '进展摘要', dim: '项目进展说明', variant: 'narrativeShort' },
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

  it('merges multi-card kpiStrip into ds-kpi-strip and deduplicates repeated metrics', (): void => {
    const data = assertCleanScaffold({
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
          left: { type: 'mapChart', title: '中国区域热力', map: 'china', dim: '省份', metric: '签约额' },
          right: { type: 'table', title: '地区部排名', dims: ['地区部'], metrics: ['签约额', '签约达成率'] },
        },
        tabs: [
          {
            label: '区域明细',
            components: [{ type: 'table', dims: ['地区部', '代表处'], metrics: ['签约额', '回款额'] }],
          },
        ],
      },
    });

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
              { label: '规范率', metric: '商务申请规范率', kind: 'bar', axis: 'primary', unit: '%' },
              { label: '平均耗时', metric: '平均耗时', kind: 'line', axis: 'secondary', unit: '天' },
            ],
          },
        ],
        tables: [{ type: 'table', title: '治理明细', dims: ['地区部'], metrics: ['商务申请规范率'] }],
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
});
