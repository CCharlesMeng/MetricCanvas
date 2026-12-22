import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  RawComponentPage,
  RawPageFixture,
  RawSourceFixture,
  RawSectionFixture,
} from './fixtures/raw-page';
import { describe, expect, it } from 'vitest';
import { validate, parsePage } from '../src/validate';
import { lintPageTables } from '../src/lint/table-linter';
import { requiredMinorVersion, versionPolicy } from '../src/version';
import { upgradePageDocument } from '../src/upgrade/upgrade-document';
import { legacyTableCandidateSearch } from '../src/table/candidate-search';
import queryDefaults from '../fixtures/contract-valid/table-header-filter-defaults-query.json';
import local from '../fixtures/contract-valid/table-header-filter-defaults.json';
import localDefaults from '../fixtures/contract-valid/table-header-filter-defaults.json';
import join from '../fixtures/contract-valid/paged-join-query-page.json';
import joinSample from '../fixtures/contract-valid/paged-join-query-page.json';
import { resolvePageParams } from '../src/params/resolve-page-params';
import { extractPageParams, applyPageParamSelection } from '../src/params/extract-page-params';
import { columnDefaultPaths, columnConditionPaths } from '../src/table/columns';
import { requiredFixture } from './fixtures/required-fixture';

interface ExpansionColumn {
  field: string | { field: string };
  arrowRule?: unknown;
  absoluteDisplayLimit?: number;
}
type ExpansionInput = RawPageFixture<
  Record<string, unknown>,
  RawSectionFixture<{
    rowExpansion: { table: { columns: ExpansionColumn[] } };
  }>
>;
type DefaultsInput = RawComponentPage<{ columns: Array<{ filterable: Record<string, unknown> }> }>;

describe('table-presentation', (): void => {
  const forecastSource = (overrides: Record<string, unknown> = {}): RawSourceFixture => ({
    fields: {
      'business-type': { type: 'string', role: 'dimension' },
      'row-kind': { type: 'string', role: 'dimension', nullable: true },
      jan: { type: 'number', role: 'measure', collapsible: true, nullable: true },
    },
    compute: [
      {
        op: 'groupSubtotal',
        groupBy: 'business-type',
        measures: ['jan'],
        rowKind: { field: 'row-kind', value: 'subtotal' },
        labelSuffix: '合计',
      },
    ],
    source: { type: 'inline', rows: [{ 'business-type': '类型A', jan: 100 }] },
    ...overrides,
  });

  const page = (
    tableProps: Record<string, unknown>,
    source = forecastSource(),
  ): RawPageFixture => ({
    schemaVersion: '6.5',
    id: 'forecast',
    dataSources: { forecast: source },
    sections: [
      {
        id: 'body',
        components: [
          {
            id: 'grid',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'forecast' },
            props: { columns: [{ field: 'business-type' }, { field: 'jan' }], ...tableProps },
          },
        ],
      },
    ],
  });

  describe('表格呈现能力', (): void => {
    it('行类别字段 + 首列合并的表格通过校验', (): void => {
      expect(validate(page({ rowKindField: 'row-kind', mergeBy: 'business-type' }))).toEqual([]);
    });

    it('行类别字段必须确由折叠算子写入：跨层契约两侧同时校验', (): void => {
      const errors = validate(page({ rowKindField: 'business-type' }));

      expect(errors.map((error): string => error.message)).toContain(
        '行类别字段 business-type 没有任何折叠算子写入；小计与合计由计算阶段产出，表格只识别不计算',
      );
    });

    it('行类别字段不在数据源中被拒绝', (): void => {
      const errors = validate(page({ rowKindField: 'typo' }));
      expect(errors.map((error): string => error.message)).toContain(
        '行类别字段 typo 不在数据源 forecast 中',
      );
    });

    it('mergeBy 必须是表格已声明的列字段', (): void => {
      const errors = validate(page({ mergeBy: 'row-kind' }));
      expect(errors.map((error): string => error.message)).toContain(
        'mergeBy 必须是表格已声明的列字段:row-kind',
      );
    });
  });

  describe('信息面板与字段长文本', (): void => {
    const infoPage = (components: unknown[]): RawPageFixture => ({
      schemaVersion: '6.5',
      id: 'detail',
      dataSources: {
        info: {
          fields: {
            owner: { type: 'string', role: 'dimension' },
            background: { type: 'string', role: 'dimension', nullable: true },
            notes: {
              type: 'recordList',
              role: 'detail',
              items: { fields: { a: { type: 'string', role: 'dimension' } } },
            },
          },
          source: { type: 'inline', rows: [{ owner: '张三', background: '项目背景…', notes: [] }] },
        },
      },
      sections: [{ id: 'body', components }],
    });

    it('两个组件都通过校验', (): void => {
      expect(
        validate(
          infoPage([
            {
              id: 'panel',
              type: 'keyValuePanel',
              layout: { span: 12 },
              data: { main: 'info' },
              props: {
                title: '项目基本信息',
                columns: 3,
                items: [{ label: 'Owner', field: 'owner' }],
              },
            },
            {
              id: 'background',
              type: 'fieldText',
              layout: { span: 12 },
              data: { main: 'info' },
              props: { title: '项目背景', field: 'background' },
            },
          ]),
        ),
      ).toEqual([]);
    });

    it('信息面板不得绑定嵌套明细字段', (): void => {
      const errors = validate(
        infoPage([
          {
            id: 'panel',
            type: 'keyValuePanel',
            layout: { span: 12 },
            data: { main: 'info' },
            props: { items: [{ label: '备注', field: 'notes' }] },
          },
        ]),
      );

      expect(errors.map((error): string => error.path)).toContain(
        '/sections/0/components/0/props/items/0/field',
      );
    });

    it('长文本引用未知字段被拒绝', (): void => {
      const errors = validate(
        infoPage([
          {
            id: 'background',
            type: 'fieldText',
            layout: { span: 12 },
            data: { main: 'info' },
            props: { field: 'typo' },
          },
        ]),
      );

      expect(errors.map((error): string => error.message)).toContain(
        '字段 typo 不在数据槽 main 的数据源 info 中',
      );
    });
  });

  describe('6.144 置顶汇总联动与分页合并源按成员汇总', (): void => {
    const querySource = (
      dims: string[],
      metrics: string[],
      fields: Record<string, unknown>,
      complete = true,
    ): RawSourceFixture => ({
      fields,
      source: {
        type: 'query',
        ...(complete ? { resultScope: 'complete' } : {}),
        query: {
          language: 'dqe',
          body: { dsl_list: [{ output_dims: dims, output_metrics: metrics }] },
        },
      },
    });

    const unionPinnedDataSources = (): Record<string, unknown> => ({
      biz: querySource(
        ['商务审批人'],
        ['决策次数', '有效次数', '有效占比'],
        {
          approver: {
            type: 'string',
            role: 'dimension',
            nullable: false,
            queryField: '商务审批人',
          },
          total: { type: 'number', role: 'measure', queryField: '决策次数' },
          valid: { type: 'number', role: 'measure', queryField: '有效次数' },
          rate: { type: 'number', role: 'measure', queryField: '有效占比' },
        },
        false,
      ),
      contract: querySource(
        ['合同审批人'],
        ['合同决策次数', '合同有效次数', '合同有效占比'],
        {
          approver: {
            type: 'string',
            role: 'dimension',
            nullable: false,
            queryField: '合同审批人',
          },
          total: { type: 'number', role: 'measure', queryField: '合同决策次数' },
          valid: { type: 'number', role: 'measure', queryField: '合同有效次数' },
          rate: { type: 'number', role: 'measure', queryField: '合同有效占比' },
        },
        false,
      ),
      'biz-sum': querySource([], ['决策次数', '有效次数'], {
        total: { type: 'number', role: 'measure', queryField: '决策次数' },
        valid: { type: 'number', role: 'measure', queryField: '有效次数' },
      }),
      'contract-sum': querySource([], ['合同决策次数', '合同有效次数'], {
        total: { type: 'number', role: 'measure', queryField: '合同决策次数' },
        valid: { type: 'number', role: 'measure', queryField: '合同有效次数' },
      }),
      merged: {
        fields: {
          'row-id': { type: 'string', role: 'dimension', nullable: false },
          'source-id': { type: 'string', role: 'dimension', nullable: false },
          approver: { type: 'string', role: 'dimension' },
          bizType: { type: 'string', role: 'dimension' },
          total: { type: 'number', role: 'measure' },
          valid: { type: 'number', role: 'measure' },
          rate: { type: 'number', role: 'measure' },
        },
        source: {
          type: 'pagedUnion',
          rowKey: 'row-id',
          sourceField: 'source-id',
          members: {
            commercial: {
              source: 'biz',
              rowKey: 'approver',
              projection: {
                approver: { field: 'approver' },
                bizType: { value: '商务' },
                total: { field: 'total' },
                valid: { field: 'valid' },
                rate: { field: 'rate' },
              },
            },
            contract: {
              source: 'contract',
              rowKey: 'approver',
              projection: {
                approver: { field: 'approver' },
                bizType: { value: '合同' },
                total: { field: 'total' },
                valid: { field: 'valid' },
                rate: { field: 'rate' },
              },
            },
          },
          ordering: {
            default: [{ field: 'total', direction: 'desc' }],
            sortableFields: ['total'],
            nulls: 'last',
          },
          pagination: { pageSize: 20 },
        },
      },
    });

    const makeUnionPinnedDoc = (
      schemaVersion = '6.144',
      pinnedTop: Record<string, unknown> = {
        byMember: { commercial: 'biz-summary', contract: 'contract-summary' },
        followFilters: true,
      },
      columns?: unknown[],
    ): RawPageFixture => ({
      schemaVersion,
      id: 'union-pinned-top-test',
      dataSources: unionPinnedDataSources(),
      sections: [
        {
          id: 'body',
          components: [
            {
              id: 'union-table',
              type: 'table',
              layout: { span: 12 },
              data: {
                main: 'merged',
                'biz-summary': 'biz-sum',
                'contract-summary': 'contract-sum',
              },
              props: {
                rowKey: 'row-id',
                pagination: { mode: 'query' },
                pinnedTop,
                columns: columns ?? [
                  { field: 'approver', title: '审批人', pinnedTop: { text: '合计' } },
                  { field: 'bizType', title: '类型', filterable: { mode: 'select' } },
                  { field: 'total', title: '决策总次数', pinnedTop: { sum: true } },
                  { field: 'valid', title: '有效意见数', pinnedTop: { sum: 'valid' } },
                  {
                    field: 'rate',
                    title: '有效意见占比',
                    pinnedTop: { ratio: ['valid', 'total'] },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    it('合法的 byMember + followFilters + sum/ratio 声明在 6.144 通过并在 6.143 报错', (): void => {
      expect(validate(makeUnionPinnedDoc('6.144'))).toEqual([]);
      expect(validate(makeUnionPinnedDoc('6.143')).some((e): boolean => e.message.includes('6.144'))).toBe(
        true,
      );
    });

    it('拒绝 byMember 缺少或未知成员、在 byMember 中使用 field、以及缺字段的 sum/ratio', (): void => {
      expect(
        validate(
          makeUnionPinnedDoc('6.144', {
            byMember: { commercial: 'biz-summary', unknown: 'contract-summary' },
            followFilters: true,
          }),
        ).some((e): boolean => e.path === '/sections/0/components/0/props/pinnedTop/byMember/unknown'),
      ).toBe(true);

      expect(
        validate(
          makeUnionPinnedDoc('6.144', undefined, [
            { field: 'approver', title: '审批人', pinnedTop: { text: '合计' } },
            {
              field: 'total',
              title: '决策总次数',
              pinnedTop: { field: { data: 'biz-summary', field: 'total' } },
            },
          ]),
        ).some((e): boolean => e.message.includes('byMember 置顶汇总列仅支持')),
      ).toBe(true);

      expect(
        validate(
          makeUnionPinnedDoc('6.144', undefined, [
            { field: 'approver', title: '审批人', pinnedTop: { text: '合计' } },
            { field: 'total', title: '决策总次数', pinnedTop: { sum: 'missing-field' } },
            {
              field: 'rate',
              title: '有效意见占比',
              pinnedTop: { ratio: ['valid', 'missing-den'] },
            },
          ]),
        ).map((e): string => e.path),
      ).toEqual(
        expect.arrayContaining([
          '/sections/0/components/0/props/columns/1/pinnedTop/sum',
          '/sections/0/components/0/props/columns/2/pinnedTop/ratio',
        ]),
      );
    });
  });
});

describe('table-linter', (): void => {
  const repoRoot = resolve(import.meta.dirname, '../../..');

  function readGolden(rel: string): Record<string, unknown> {
    return JSON.parse(readFileSync(resolve(repoRoot, rel), 'utf8'));
  }

  describe('Table Capability Linter (Phase 2)', (): void => {
    it('emits zero static warnings on all 4 multi-source table L1 golden examples', (): void => {
      for (const file of [
        'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
        'tools/authoring-governance/dashboard/examples/golden-multi-metric-record-join.json',
        'tools/authoring-governance/dashboard/examples/golden-multi-object-paged-union.json',
        'tools/authoring-governance/dashboard/examples/golden-multi-slot-pinned-table.json',
      ]) {
        const report = lintPageTables(readGolden(file));
        expect(report.warnings, file).toEqual([]);
        expect(report.ok, file).toBe(true);
      }
    });

    function requireItem<T>(label: string, value?: T): T {
      if (value === undefined) {
        throw new Error(`Expected ${label} to be defined`);
      }
      return value;
    }

    it('flags defaultSort under query pagination with relatedPaths and fixOptions', (): void => {
      const doc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
      );
      const sections = doc.sections as Array<{
        components: Array<{ type?: string; props: Record<string, unknown> }>;
      }>;
      const table = requireItem(
        'table component',
        sections.flatMap((s) => s.components).find((c) => c.type === 'table'),
      );
      table.props.defaultSort = [{ field: 'contract-code', direction: 'desc' }];

      const report = lintPageTables(doc);
      expect(report.ok).toBe(false);
      const finding = report.warnings.find(
        (w): boolean => w.code === 'TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION',
      );
      expect(finding).toBeDefined();
      expect(finding?.relatedPaths).toContain('/dataSources/contract-joined/source');
      expect(finding?.fixOptions?.length).toBeGreaterThan(0);
    });

    it('flags sortable columns missing from ordering.sortableFields or on non-page-selecting members', (): void => {
      const doc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-multi-metric-record-join.json',
      );
      const sections = doc.sections as Array<{
        components: Array<{
          type?: string;
          props: { columns: Array<Record<string, unknown>> };
        }>;
      }>;
      const table = requireItem(
        'table component',
        sections.flatMap((s) => s.components).find((c) => c.type === 'table'),
      );
      const flatCols = table.props.columns.flatMap((c) =>
        Array.isArray(c.children) ? (c.children as Array<Record<string, unknown>>) : [c],
      );
      // owner-name belongs to basic member (canSelectPage: false) and is not in sortableFields
      const ownerCol = requireItem(
        'owner-name column',
        flatCols.find((c) => c.field === 'owner-name'),
      );
      ownerCol.sortable = true;

      const report = lintPageTables(doc);
      expect(report.warnings.map((w): string => w.code)).toEqual(
        expect.arrayContaining([
          'TABLE_SORTABLE_NOT_IN_ORDERING',
          'TABLE_SORTABLE_NON_PAGE_SELECTING_MEMBER',
        ]),
      );
    });

    it('separates external multi-field OR gateway requirement into runtimePreconditions (not warnings)', (): void => {
      const doc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
      );
      const sections = doc.sections as Array<{
        components: Array<{ type?: string; props: { toolbar: { search: { fields: string[] } } } }>;
      }>;
      const table = requireItem(
        'table component',
        sections.flatMap((s) => s.components).find((c) => c.type === 'table'),
      );
      table.props.toolbar.search.fields = ['contract-code', 'owner-name'];

      const report = lintPageTables(doc);
      expect(report.warnings).toEqual([]);
      expect(report.runtimePreconditions.map((p): string => p.code)).toContain(
        'GATEWAY_MULTI_FIELD_OR_SEARCH_REQUIRED',
      );
    });

    it('flags asymmetric filterBindings on standard pagedJoin and suggests records + notApplicableFilters', (): void => {
      const doc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
      );
      const dataSources = doc.dataSources as Record<
        string,
        { source: { query?: Record<string, unknown> } }
      >;
      delete dataSources['contract-basic'].source.query?.filterBindings;

      const report = lintPageTables(doc);
      const finding = report.warnings.find((w): boolean => w.code === 'PAGED_JOIN_ASYMMETRIC_FILTERS');
      expect(finding).toBeDefined();
      expect(finding?.fixOptions?.[0]).toContain('notApplicableFilters');
    });

    it('emits zero static warnings across all 12 dashboard + report L1 golden examples', (): void => {
      for (const file of [
        'tools/authoring-governance/dashboard/examples/golden-dashboard-charts-and-filters.json',
        'tools/authoring-governance/dashboard/examples/golden-dashboard-detail-table.json',
        'tools/authoring-governance/dashboard/examples/golden-dashboard-ioc-overview.json',
        'tools/authoring-governance/dashboard/examples/golden-dashboard-line-gauge-kv.json',
        'tools/authoring-governance/dashboard/examples/golden-dashboard-map-and-ranking.json',
        'tools/authoring-governance/dashboard/examples/golden-dashboard-period-comparison.json',
        'tools/authoring-governance/report/examples/golden-report-business-overview.json',
        'tools/authoring-governance/report/examples/golden-report-comparison-ranking.json',
      ]) {
        const report = lintPageTables(readGolden(file));
        expect(report.warnings, file).toEqual([]);
        expect(report.ok, file).toBe(true);
      }
    });

    it('flags cross-node barChart dualAxis+order conflict and missing unit with relatedPaths', (): void => {
      const doc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-ioc-governance-efficiency-board.json',
      );
      const sections = doc.sections as Array<{
        components: Array<{
          type?: string;
          props: Record<string, unknown>;
        }>;
      }>;
      const composite = requireItem(
        'compositeCard component',
        sections.flatMap((s) => s.components).find((c) => c.type === 'compositeCard'),
      );
      const bar = requireItem(
        'barChart component',
        (
          composite.props.components as Array<{ type?: string; props: Record<string, unknown> }>
        ).find((c) => c.type === 'barChart'),
      );
      bar.props.order = { field: 'orders', direction: 'desc' };
      const ds = (
        doc.dataSources as Record<string, { fields: Record<string, Record<string, unknown>> }>
      )['rep-caliber-efficiency'];
      delete ds.fields.orders.unit;
      const series = bar.props.series as Array<Record<string, unknown>>;
      delete series[0].unit;

      const report = lintPageTables(doc);
      expect(report.warnings.map((w): string => w.code)).toEqual(
        expect.arrayContaining(['BAR_DUAL_AXIS_CONFLICT_ORDER', 'CHART_DUAL_AXIS_MISSING_UNIT']),
      );
    });

    it('flags categoryBreakdown swatches without paired pieChart and filterGroup without query consumer', (): void => {
      const doc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-dashboard-map-and-ranking.json',
      );
      const sections = doc.sections as Array<{
        components: Array<Record<string, unknown>>;
      }>;
      sections[1].components.push({
        id: 'legacy-province-breakdown',
        type: 'categoryBreakdown',
        layout: { span: 5 },
        data: { main: 'province-metrics' },
        props: {
          title: '省市收入拆解',
          categoryField: 'province',
          valueField: { field: 'revenue', format: 'cny-adaptive' },
          swatches: true,
        },
      });
      const ds = (
        doc.dataSources as Record<string, { source: { query: Record<string, unknown> } }>
      )['province-metrics'];
      ds.source.query.filterBindings = {};

      const report = lintPageTables(doc);
      expect(report.warnings.map((w): string => w.code)).toEqual(
        expect.arrayContaining([
          'CATEGORY_BREAKDOWN_SWATCHES_WITHOUT_PIE',
          'FILTER_GROUP_NO_QUERY_CONSUMER',
        ]),
      );
    });

    it('flags rowExpansion + toolbar.export conflict and undeclared conditional column filter', (): void => {
      const doc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-dashboard-detail-table.json',
      );
      const sections = doc.sections as Array<{
        components: Array<{ type?: string; props: Record<string, unknown> }>;
      }>;
      const tableProps = requireItem(
        'table component',
        sections.flatMap((s) => s.components).find((c) => c.type === 'table'),
      ).props;
      tableProps.rowExpansion = {
        mode: 'single',
        data: { type: 'recordList', field: 'stage' },
        table: { columns: [{ field: 'stage', title: '阶段' }] },
      };
      const cols = tableProps.columns as Array<Record<string, unknown>>;
      cols[3].visibleWhen = { filter: 'nonexistent-filter', part: 'value', op: 'eq', value: true };

      const report = lintPageTables(doc);
      expect(report.warnings.map((w): string => w.code)).toEqual(
        expect.arrayContaining([
          'TABLE_ROW_EXPANSION_EXPORT_CONFLICT',
          'TABLE_ROW_EXPANSION_FIELD_MISMATCH',
          'TABLE_COLUMN_CONDITIONAL_MISSING_FILTER',
        ]),
      );
    });

    it('flags invalid iocHeader filterIds, mapChart hierarchyFilter, tabContainer defaultTab, and aiSummary refs', (): void => {
      const dashDoc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-dashboard-ioc-overview.json',
      );
      const dashSections = dashDoc.sections as Array<{
        components: Array<{ props: Record<string, unknown> }>;
      }>;
      dashSections[0].components[0].props.filterIds = ['missing-filter'];
      dashSections[1].components[0].props.defaultTab = 'missing-tab';
      const dashReport = lintPageTables(dashDoc);
      expect(dashReport.warnings.map((w): string => w.code)).toEqual(
        expect.arrayContaining(['IOC_HEADER_FILTER_NOT_DECLARED', 'TAB_DEFAULT_NOT_FOUND']),
      );

      const mapDoc = readGolden(
        'tools/authoring-governance/dashboard/examples/golden-dashboard-map-and-ranking.json',
      );
      const mapSections = mapDoc.sections as Array<{
        components: Array<{ props: Record<string, unknown> }>;
      }>;
      mapSections[1].components[0].props.hierarchyFilter = 'biz-domain';
      expect(lintPageTables(mapDoc).warnings.map((w): string => w.code)).toContain(
        'MAP_HIERARCHY_FILTER_MISMATCH',
      );

      const reportDoc = readGolden(
        'tools/authoring-governance/report/examples/golden-report-business-overview.json',
      );
      const repSections = reportDoc.sections as Array<{
        components: Array<{ props: Record<string, unknown> }>;
      }>;
      repSections[1].components[0].props.relatedDataSources = ['ghost-ds'];
      repSections[1].components[0].props.relatedSections = ['ghost-sec'];
      expect(lintPageTables(reportDoc).warnings.map((w): string => w.code)).toEqual(
        expect.arrayContaining([
          'AI_SUMMARY_RELATED_SOURCE_MISSING',
          'AI_SUMMARY_RELATED_SECTION_MISSING',
        ]),
      );
    });

    it('flags metricCard change visibleWhen missing filter, secondaryRows change misuse, and bare change cards while panorama stays clean', (): void => {
      const panorama = readGolden('pages/capabilities/metric-card/metric-card-panorama.json');
      expect(parsePage(panorama).ok).toBe(true);
      expect(lintPageTables(panorama).warnings).toEqual([]);

      const doc = {
        filters: [{ id: 'period', type: 'timeRange', display: 'period', precision: 'month' }],
        dataSources: {
          kpi: {
            fields: {
              revenue: { type: 'money', role: 'measure', currency: 'CNY' },
              yoy: { type: 'number', role: 'measure', defaultFormat: 'yoy-p-signed' },
            },
            source: { type: 'inline', rows: [{ revenue: 100, yoy: 5.2 }] },
          },
        },
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'rev-card',
                type: 'metricCard',
                layout: { span: 6 },
                data: { main: 'kpi' },
                props: {
                  variant: 'primaryDetail',
                  rows: [
                    {
                      label: '累计收入',
                      valueField: 'revenue',
                      changes: [
                        {
                          label: '同比',
                          field: 'yoy',
                          visibleWhen: {
                            filter: 'ghost-period',
                            part: 'mode',
                            op: 'eq',
                            value: 'month',
                          },
                        },
                      ],
                    },
                  ],
                  secondaryRows: [{ label: '同比变化', valueField: 'yoy' }],
                },
              },
              {
                id: 'bare-yoy-card',
                type: 'metricCard',
                layout: { span: 6 },
                data: { main: 'kpi' },
                props: {
                  variant: 'primaryDetail',
                  rows: [{ label: '同比增速', valueField: 'yoy' }],
                },
              },
            ],
          },
        ],
      };

      const report = lintPageTables(doc);
      expect(report.warnings.map((w): string => w.code)).toEqual(
        expect.arrayContaining([
          'METRIC_CHANGE_CONDITIONAL_MISSING_FILTER',
          'METRIC_SECONDARY_ROW_CHANGE_FIELD',
          'METRIC_BARE_CHANGE_CARD',
        ]),
      );
    });

    const singleRowReportFixture = (): Record<string, unknown> => ({
      layout: 'report',
      dataSources: {
        summary: {
          fields: {
            region: { type: 'string', role: 'dimension' },
            revenue: { type: 'number', role: 'measure' },
          },
          source: { type: 'inline', rows: [{ region: '全国合计', revenue: 1200 }] },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 't1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'summary' },
              props: { columns: [{ field: 'region' }, { field: 'revenue' }] },
            },
          ],
        },
      ],
    });

    const tinyNarrowReportFixture = (): {
      layout: string;
      dataSources: Record<string, unknown>;
      sections: Array<{ id: string; components: Array<Record<string, unknown>> }>;
    } => ({
      layout: 'report',
      dataSources: {
        region: {
          fields: {
            region: { type: 'string', role: 'dimension' },
            revenue: { type: 'number', role: 'measure' },
            orders: { type: 'number', role: 'measure' },
          },
          source: {
            type: 'inline',
            rows: [
              { region: '华东', revenue: 540, orders: 24 },
              { region: '华南', revenue: 390, orders: 18 },
              { region: '华北', revenue: 270, orders: 12 },
            ],
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 't1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'region' },
              props: {
                columns: [{ field: 'region' }, { field: 'revenue' }, { field: 'orders' }],
              },
            },
          ],
        },
      ],
    });

    const timeSeriesOnlyReportFixture = (): Record<string, unknown> => ({
      layout: 'report',
      dataSources: {
        monthly: {
          fields: {
            month: {
              type: 'string',
              role: 'dimension',
              queryField: '统计周期(month)',
              label: '统计月份',
            },
            revenue: { type: 'number', role: 'measure', queryField: '流水', label: '流水' },
          },
          source: {
            type: 'inline',
            rows: [
              { month: '2026-03', revenue: 100 },
              { month: '2026-04', revenue: 120 },
              { month: '2026-05', revenue: 140 },
              { month: '2026-06', revenue: 160 },
            ],
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 't1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'monthly' },
              props: { columns: [{ field: 'month' }, { field: 'revenue' }] },
            },
          ],
        },
      ],
    });

    const dynamicDashboardFixture = (): Record<string, unknown> => ({
      layout: 'dashboard',
      dataSources: {
        orders: {
          fields: {
            orderId: { type: 'string', role: 'dimension', queryField: '订单号' },
            amount: { type: 'number', role: 'measure', queryField: '金额' },
          },
          source: {
            type: 'query',
            query: { language: 'dqe', body: {} },
            initial: { capturedAt: '2026-08-31T00:00:00Z', rows: [{ 订单号: 'O-1', 金额: 100 }] },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 't1',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'orders' },
              props: { columns: [{ field: 'orderId' }, { field: 'amount' }] },
            },
          ],
        },
      ],
    });

    it('flags report table restraint anti-patterns while allowing wide tables, companion tables, and dynamic dashboard queries', (): void => {
      const warningCodes = (doc: Record<string, unknown>): string[] =>
        lintPageTables(doc).warnings.map((w): string => w.code);

      expect(warningCodes(singleRowReportFixture())).toContain('TABLE_SINGLE_ROW_SNAPSHOT');

      const tinyNarrowReport = tinyNarrowReportFixture();
      expect(warningCodes(tinyNarrowReport)).toContain('TABLE_TINY_NARROW_SNAPSHOT');

      // Companion barChart on same source silences TABLE_TINY_NARROW_SNAPSHOT (chart + table reconciliation)
      const companionReport = structuredClone(tinyNarrowReport);
      companionReport.sections[0].components.unshift({
        id: 'b1',
        type: 'barChart',
        layout: { span: 12 },
        data: { main: 'region' },
        props: { categoryField: 'region', series: [{ field: 'revenue' }] },
      });
      expect(warningCodes(companionReport)).not.toContain('TABLE_TINY_NARROW_SNAPSHOT');

      // Report pure time-series table without a chart triggers TABLE_TIME_SERIES_WITHOUT_CHART
      expect(warningCodes(timeSeriesOnlyReportFixture())).toContain(
        'TABLE_TIME_SERIES_WITHOUT_CHART',
      );

      // Dashboard dynamic query table with 1 row must NOT trigger report snapshot warnings
      expect(warningCodes(dynamicDashboardFixture())).not.toContain('TABLE_SINGLE_ROW_SNAPSHOT');
    });

    it('flags INITIAL_ROW_SCALAR_TYPE_MISMATCH when query initial.rows mismatch declared scalar field type (e.g. date receiving YYYY-MM)', (): void => {
      const doc = {
        dataSources: {
          monthly: {
            fields: {
              month: { type: 'date', role: 'dimension', queryField: '周期(month)' },
              revenue: { type: 'number', role: 'measure', queryField: '收入' },
            },
            source: {
              type: 'query',
              query: { language: 'dqe', body: {} },
              initial: {
                capturedAt: '2026-04-30T00:00:00Z',
                rows: [
                  { '周期(month)': '2026-03', 收入: 100 },
                  { '周期(month)': '2026-04', 收入: 120 },
                ],
              },
            },
          },
          grouped: {
            fields: {
              dimensions: {
                quarter: { type: 'date', queryField: '季度' },
              },
              measures: {
                total: { type: 'number', queryField: '总额' },
              },
            },
            source: {
              type: 'query',
              query: { language: 'dqe', body: {} },
              initial: {
                capturedAt: '2026-04-30T00:00:00Z',
                rows: [{ 季度: '2026-Q1', 总额: 500 }],
              },
            },
          },
          validDaily: {
            fields: {
              day: { type: 'date', role: 'dimension', queryField: '日期' },
              revenue: { type: 'number', role: 'measure', queryField: '收入' },
            },
            source: {
              type: 'query',
              query: { language: 'dqe', body: {} },
              initial: {
                capturedAt: '2026-04-30T00:00:00Z',
                rows: [{ 日期: '2026-04-30', 收入: 88 }],
              },
            },
          },
        },
        sections: [],
      };

      const report = lintPageTables(doc);
      expect(report.ok).toBe(false);
      const findings = report.warnings.filter((w): boolean => w.code === 'INITIAL_ROW_SCALAR_TYPE_MISMATCH');
      expect(findings).toHaveLength(2);
      expect(findings[0]).toMatchObject({
        path: '/dataSources/monthly/source/initial/rows',
        relatedPaths: ['/dataSources/monthly/fields/month'],
      });
      expect(findings[0]?.fixOptions?.[0]).toContain('"string"');
      expect(findings[1]).toMatchObject({
        path: '/dataSources/grouped/source/initial/rows',
        relatedPaths: ['/dataSources/grouped/fields/quarter'],
      });
    });
  });
});

describe('table-trend-arrows', (): void => {
  interface ArrowColumn {
    children: ArrowColumn[];
    arrowRule?: Record<string, unknown>;
    showTrendArrows?: unknown;
  }
  const sample = (): RawComponentPage<{ columns: ArrowColumn[] }, { sample: RawSourceFixture }> =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/table-trend-arrows.json', 'utf8'),
    );
  const path = '/sections/0/components/0/props/columns/1/children/0/arrowRule';

  it('accepts independent arrows, colors and units without mutating the authored page', (): void => {
    const page = sample();
    const before = structuredClone(page);
    const parsed = parsePage(page);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    expect(requiredMinorVersion(page)).toBe(99);
    expect(page).toEqual(before);
  });
  it('allows arrows for money fields', (): void => {
    const page = sample();
    page.dataSources.sample.fields.growth = {
      type: 'money',
      role: 'measure',
      currency: 'CNY',
      nullable: true,
    };
    expect(parsePage(page).ok).toBe(true);
  });

  it.each(['before', 'after'])(
    'accepts %s in both arrow rule modes without changing authored input',
    (position): void => {
      const page = sample();
      const columns = page.sections[0].components[0].props.columns;
      requiredFixture(columns[1].children[0].arrowRule, 'arrowRule').position = position;
      requiredFixture(columns[2].arrowRule, 'arrowRule').position = position;
      const before = structuredClone(page);
      expect(parsePage(page).ok).toBe(true);
      expect(page).toEqual(before);
    },
  );

  it.each(['left', '', null, 1])('rejects invalid arrow positions %j in both modes', (position): void => {
    for (const rule of [
      { mode: 'fixed', arrow: 'up' },
      { mode: 'sign', positive: 'down', negative: 'up' },
    ]) {
      const page = sample();
      page.sections[0].components[0].props.columns[1].children[0].arrowRule = { ...rule, position };
      const parsed = parsePage(page);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.errors).toContainEqual(expect.objectContaining({ path: `${path}/position` }));
      }
    }
  });

  it.each(['6.97', '6.98', '5.4'])(
    'rejects arrow declarations in %s at the nested column',
    (version): void => {
      const page = sample();
      page.schemaVersion = version;
      const parsed = parsePage(page);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.errors).toContainEqual(expect.objectContaining({ path }));
      }
    },
  );

  it.each([
    ['yes', path, 'TYPE_MISMATCH'],
    [null, path, 'TYPE_MISMATCH'],
    [1, path, 'TYPE_MISMATCH'],
    [true, path, 'TYPE_MISMATCH'],
    [false, path, 'TYPE_MISMATCH'],
    [{}, `${path}/mode`, 'MISSING_REQUIRED_FIELD'],
    [{ mode: 'sign', positive: 'up' }, `${path}/negative`, 'MISSING_REQUIRED_FIELD'],
    [{ mode: 'sign', positive: 'up', negative: 'left' }, `${path}/negative`, 'INVALID_ENUM'],
    [{ mode: 'fixed' }, `${path}/arrow`, 'MISSING_REQUIRED_FIELD'],
    [{ mode: 'fixed', arrow: 'up', positive: 'down' }, `${path}/positive`, 'UNKNOWN_FIELD'],
  ] as const)('rejects invalid arrow rules %j', (setting, expectedPath, expectedCode): void => {
    const page = sample();
    (
      page.sections[0].components[0].props.columns[1].children[0] as { arrowRule?: unknown }
    ).arrowRule = setting;
    const parsed = parsePage(page);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.errors).toContainEqual(
        expect.objectContaining({ path: expectedPath, code: expectedCode }),
      );
    }
  });

  it.each([
    { mode: 'sign', positive: 'down', negative: 'up' },
    { mode: 'fixed', arrow: 'none' },
  ])('rejects arrows on a text field with %j', (rule): void => {
    const page = sample();
    page.sections[0].components[0].props.columns[0].arrowRule = rule;
    const parsed = parsePage(page);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.errors).toContainEqual(
        expect.objectContaining({
          path: path.replace('1/children/0', '0'),
          message: 'arrowRule 只支持 number 或 money 字段',
        }),
      );
    }
  });

  it('retains old pages when rules are omitted and gates explicitly hidden rules', (): void => {
    const page = sample();
    page.schemaVersion = '6.94';
    for (const section of page.sections) {
      for (const table of section.components) {
        for (const column of table.props.columns) {
          delete column.arrowRule;
          for (const child of column.children ?? []) {
            delete child.arrowRule;
          }
        }
      }
    }
    expect(parsePage(page).ok).toBe(true);
    page.sections[0].components[0].props.columns[1].children[0].arrowRule = {
      mode: 'fixed',
      arrow: 'none',
    };
    const parsed = parsePage(page);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.errors).toContainEqual(expect.objectContaining({ path }));
    }
  });

  it('validates expanded child columns and enforces their version boundary', (): void => {
    const page: ExpansionInput = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/table-row-expansion-inline.json', 'utf8'),
    );
    const table = page.sections[0].components.find(
      (component: { type: string }): boolean => component.type === 'table',
    );
    const columns = requiredFixture(table, 'table').props.rowExpansion.table.columns;
    const index = columns.findIndex(
      (column: { field: string | { field: string } }): boolean =>
        typeof column.field === 'object' && column.field.field === 'amount',
    );
    columns[index].arrowRule = { mode: 'sign', positive: 'down', negative: 'up' };
    page.schemaVersion = '6.99';
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '6.98';
    const parsed = parsePage(page);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(
        parsed.errors.some((error): boolean =>
          error.path.endsWith(`/props/rowExpansion/table/columns/${index}/arrowRule`),
        ),
      ).toBe(true);
    }
  });

  it('rejects the discarded table boolean switch', (): void => {
    const page = sample();
    page.sections[0].components[0].props.columns[1].children[0].showTrendArrows = true;
    const parsed = parsePage(page);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.errors).toContainEqual(
        expect.objectContaining({ path: path.replace('/arrowRule', '/showTrendArrows') }),
      );
    }
  });
});

describe('table-filter-search', (): void => {
  interface SearchColumn {
    filterable: { mode: string; showSearch?: unknown };
  }
  function fixture(version = '6.112'): RawComponentPage<{ columns: SearchColumn[] }> {
    const document: RawPageFixture<
      Record<string, unknown>,
      RawSectionFixture<{ columns: SearchColumn[] }>
    > = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/table-header-select-all.json', 'utf8'),
    );
    document.schemaVersion = version;
    document.sections = [document.sections[0]];
    document.sections[0].components = document.sections[0].components
      .filter((component: { type: string }): boolean => component.type === 'table')
      .slice(0, 2);
    return document;
  }

  it.each([true, false, undefined])(
    'accepts explicit search %s and omission for static and dynamic candidates',
    (value): void => {
      const document = fixture();
      for (const table of document.sections[0].components) {
        if (value !== undefined) {
          table.props.columns[1].filterable.showSearch = value;
        }
      }
      expect(parsePage(document).errors).toEqual([]);
      if (value !== undefined) {
        expect(requiredMinorVersion(document)).toBe(112);
      }
    },
  );

  it.each([true, false])(
    'gates explicit search %s in old versions, including nested columns',
    (value): void => {
      const document = fixture('6.111');
      const table = document.sections[0].components[0];
      const column = table.props.columns[1];
      column.filterable.showSearch = value;
      (table.props as { columns: unknown[] }).columns = [
        { kind: 'group', id: 'group', title: '状态', children: [column] },
      ];
      expect(parsePage(document)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/0/props/columns/0/children/0/filterable/showSearch',
            message: expect.stringContaining('6.112'),
          }),
        ]),
      });
    },
  );

  it.each(['yes', 1, {}, null])('rejects non-boolean search %j', (value): void => {
    const document = fixture();
    document.sections[0].components[0].props.columns[1].filterable.showSearch = value;
    expect(parsePage(document).ok).toBe(false);
  });

  it.each(['dateRange', 'numberRange'])('rejects search on %s controls', (mode): void => {
    const document = fixture();
    document.sections[0].components[0].props.columns[1].filterable = { mode, showSearch: true };
    expect(parsePage(document).ok).toBe(false);
  });

  it.each(['6.98', '6.109', '6.110', '6.111', '6.112'])(
    'keeps the default after parsing and normalizing %s',
    (version): void => {
      const document = fixture(version);
      const parsed = parsePage(document);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(legacyTableCandidateSearch(parsed.page.schemaVersion)).toBe(version !== '6.112');
      expect(parsePage(parsed.page).ok).toBe(true);
    },
  );

  it('upgrades old pages without hiding dynamic search or adding search to static enums', (): void => {
    const document = fixture('6.111');
    const original = JSON.stringify(document);
    const result = upgradePageDocument(document);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw Error(JSON.stringify(result.errors));
    }
    const tables = result.document.sections[0].components;
    expect(tables[0].type === 'table' && tables[0].props.columns[1]).toMatchObject({
      filterable: { mode: 'select' },
    });
    expect(JSON.stringify(tables[0].type === 'table' && tables[0].props.columns[1])).not.toContain(
      'showSearch',
    );
    expect(tables[1].type === 'table' && tables[1].props.columns[1]).toMatchObject({
      filterable: { showSearch: true },
    });
    expect(result.changes).toContainEqual(expect.objectContaining({ rule: 'table-filter-search' }));
    expect(JSON.stringify(document)).toBe(original);
    expect(parsePage(result.document).ok).toBe(true);
    expect(upgradePageDocument(result.document)).toMatchObject({ ok: true, changed: false });
  });

  it('preserves grouped dynamic columns inside a Tab when upgrading', (): void => {
    const document = fixture('6.111');
    const table = document.sections[0].components[1];
    (table.props as { columns: unknown[] }).columns = [
      { kind: 'group', id: 'status-group', title: '状态', children: [table.props.columns[1]] },
    ];
    (document.sections[0] as { components: unknown[] }).components = [
      {
        id: 'tabs',
        type: 'tabContainer',
        layout: { span: 12 },
        props: { tabs: [{ id: 'main', label: '主表', components: [table] }] },
      },
    ];
    const result = upgradePageDocument(document);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.changes).toContainEqual(
      expect.objectContaining({
        path: '/sections/0/components/0/props/tabs/0/components/0/props/columns/0/children/0/filterable/showSearch',
      }),
    );
    expect(parsePage(result.document).ok).toBe(true);
  });
});

describe('table-header-params', (): void => {
  function fixture(): typeof queryDefaults {
    return structuredClone(queryDefaults);
  }
  type HeaderProps = (typeof queryDefaults.sections)[number]['components'][number]['props'];
  type HeaderColumn = Extract<HeaderProps, { columns: unknown[] }>['columns'][number];
  const target = (raw: ReturnType<typeof fixture>): HeaderColumn => {
    const props = raw.sections[1].components[0].props;
    if (!('columns' in props)) {
      throw Error('parameter table fixture');
    }
    return props.columns[2];
  };
  it('accepts exactly the confirmed select contract and capability paths', (): void => {
    expect(parsePage(queryDefaults).ok).toBe(true);
    expect(parsePage(local).ok).toBe(true);
    const raw = fixture();
    expect(target(raw).filterable).toEqual({
      mode: 'select',
      initialParam: 'region-input',
      allBehavior: 'unrestricted',
    });
    expect(columnDefaultPaths(raw, ['initialParam', 'allBehavior'])).toEqual([
      '/sections/1/components/0/props/columns/2/filterable/initialParam',
      '/sections/1/components/0/props/columns/2/filterable/allBehavior',
    ]);
    raw.schemaVersion = '6.84';
    expect(parsePage(raw)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('6.85') }),
      ]),
    });
  });
  it.each([
    { initialParam: 'missing' },
    { defaultValues: ['东区'] },
    { initialParam: '' },
    { allBehavior: 'all' },
  ])('rejects invalid same-level contract %j', (patch): void => {
    const raw = fixture();
    Object.assign(requiredFixture(target(raw).filterable, 'filterable'), patch);
    expect(parsePage(raw).ok).toBe(false);
  });
  it('requires explicit enum for unrestricted and rejects non-select, non-main and numeric initialization', (): void => {
    const raw = fixture();
    const column = target(raw);
    Reflect.deleteProperty(column, 'enumValues');
    expect(parsePage(raw)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ path: expect.stringContaining('/allBehavior') }),
      ]),
    });
    const paths = [
      { filterable: { mode: 'numberRange', initialParam: 'region-input' } },
      { field: { data: 'other', field: 'region' } },
      { field: { byFilter: { filterId: 'region', cases: { east: 'region' } } } },
      { field: 'amount' },
    ];
    for (const patch of paths) {
      const patched = fixture();
      Object.assign(target(patched), patch);
      expect(parsePage(patched).ok).toBe(false);
    }
  });
  it('requires dimension declaration and verifies dim_name against actual query mapping', (): void => {
    const raw = fixture();
    raw.params.query.dimensions[0].dim_name = 'wrong';
    expect(parsePage(raw)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: '维度参数 dim_name 必须与查询目标一致' }),
      ]),
    });
    Object.assign(raw.params, {
      query: {},
      display: [{ id: 'region-input', type: 'string', required: false }],
    });
    expect(parsePage(raw).ok).toBe(false);
  });
  it('rejects fixed bindings, in-place references and hidden filter control of the same target', (): void => {
    const raw = fixture();
    const query = raw.dataSources['param-records'].source.query;
    Object.assign(query, {
      paramBindings: { 'region-input': { target: 'dimension', queryField: '区域' } },
    });
    expect(parsePage(raw).ok).toBe(false);
    Reflect.deleteProperty(query, 'paramBindings');
    raw.params.query.dimensions[0].required = true;
    Object.assign(query.body.dsl_list[0].filter, {
      fields: [{ field_name: '区域', operator: '=', value_list: { param: 'region-input' } }],
    });
    expect(parsePage(raw).ok).toBe(false);
    query.body.dsl_list[0].filter.fields = [];
    Object.assign(raw, {
      filters: [
        {
          id: 'hidden-region',
          type: 'dimension',
          dimension: '区域',
          visible: false,
          initialParam: 'region-input',
        },
      ],
    });
    Object.assign(query, {
      paramBindings: { 'region-input': { target: 'dimension', queryField: '区域' } },
      filterBindings: { 'hidden-region': { target: 'dimension', queryField: '区域' } },
    });
    expect(parsePage(raw).ok).toBe(false);
  });
  it('keeps optional absence distinct from explicit invalid values and checks saved dictionary values', (): void => {
    expect(resolvePageParams(queryDefaults).ok).toBe(true);
    for (const value of [[], ['东区', '东区'], ['unknown'], [1], ['["东区"]']]) {
      expect(resolvePageParams(queryDefaults, { 'region-input': value })).toMatchObject({
        ok: false,
      });
    }
    const raw = fixture();
    Object.assign(raw.params.query.dimensions[0], { dim_value_list: ['unknown'] });
    expect(parsePage(raw).ok).toBe(false);
    const required = fixture();
    required.params.query.dimensions[0].required = true;
    expect(resolvePageParams(required)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([expect.objectContaining({ code: 'MISSING_INPUT' })]),
    });
  });
  it('preserves header-only declarations through parameter extraction and applying an empty selection', (): void => {
    const extracted = extractPageParams(queryDefaults, { baseline: 'test-header-params' });
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) {
      return;
    }
    const applied = applyPageParamSelection(extracted, []);
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.document.params).toEqual(queryDefaults.params);
      expect(parsePage(applied.document).ok).toBe(true);
    }
  });
  it('rejects query-paged join defaults from different members after resolving actual parameter input', (): void => {
    const raw = structuredClone(join);
    raw.schemaVersion = '6.85';
    Object.assign(raw, {
      params: {
        query: {
          dimensions: [
            {
              id: 'project-name',
              dim_name: '项目名称',
              dim_value_list: ['项目甲'],
              required: false,
            },
          ],
        },
      },
    });
    const column = raw.sections[0].components[0].props.columns[1];
    Object.assign(requiredFixture(column.filterable, 'filterable'), {
      initialParam: 'project-name',
    });
    const parsed = parsePage(raw);
    expect(parsed.ok).toBe(true);
    const other = raw.sections[0].components[0].props.columns[3];
    Object.assign(requiredFixture(other.filterable, 'filterable'), { defaultValues: ['进行中'] });
    expect(parsePage(raw).ok).toBe(false);
  });
  it('keeps ordinary detail tables read-only and rejects header initialization there', (): void => {
    const raw = structuredClone(local);
    const table = structuredClone(raw.sections[1].components[0]);
    table.id = 'detail-param-table';
    Object.assign(raw, {
      detailViews: [{ id: 'read-only-detail', mode: 'snapshot', components: [table] }],
    });
    expect(parsePage(raw)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          path: '/detailViews/0/components/0',
          message: '详情表格只支持展示、排序与本地分页',
        }),
      ]),
    });
  });
});

describe('table-column-visibility', (): void => {
  type VisibilityInput = RawComponentPage<
    {
      columns: Array<Record<string, unknown>>;
      toolbar?: { search: { fields: string[] } };
      pagination?: unknown;
    },
    { records: RawSourceFixture<Record<string, unknown>> }
  > & { filters: unknown[] };
  const input = (): VisibilityInput =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/table-column-visibility.json', import.meta.url),
        'utf8',
      ),
    );
  it('accepts the observable dashboard and leaves its input intact', (): void => {
    const page = input();
    const before = structuredClone(page);
    const result = parsePage(page);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(page).toEqual(before);
  });
  it.each(['5.4', '6.35', '6.59', '6.60', '6.61'])(
    'rejects column conditions below their own capability floor: %s',
    (version): void => {
      const page = input();
      page.schemaVersion = version;
      expect(
        parsePage(page).errors.some(
          (error): boolean => error.path === '/sections/0/components/0/props/columns/0/visibleWhen',
        ),
      ).toBe(true);
    },
  );
  it('rejects row context on a column and unowned search fields only for opted-in tables', (): void => {
    const page = input();
    const table = page.sections[0].components[0];
    table.props.columns[0].visibleWhen = { row: 'name', op: 'eq', value: 'A' };
    expect(
      parsePage(page).errors.some((error): boolean => error.path.endsWith('/columns/0/visibleWhen')),
    ).toBe(true);
    const copy = input();
    const props = copy.sections[0].components[0].props;
    requiredFixture(props.toolbar, 'toolbar').search.fields = ['id'];
    expect(
      parsePage(copy).errors.some(
        (error): boolean => error.path.endsWith('/search/fields/0') && error.message.includes('已声明列'),
      ),
    ).toBe(true);
    props.columns = [{ field: 'name' }];
    expect(parsePage(copy).ok).toBe(true);
  });
  it('finds nested group and expanded-template capability positions without interpreting raw data', (): void => {
    const document = {
      schemaVersion: versionPolicy.current,
      sections: [
        {
          components: [
            {
              type: 'table',
              props: {
                columns: [
                  { kind: 'group', children: [{ field: 'a', visibleWhen: { permission: 'a' } }] },
                ],
                rowExpansion: {
                  table: { columns: [{ field: 'b', visibleWhen: { permission: 'b' } }] },
                },
              },
            },
          ],
        },
      ],
      dataSources: { raw: { source: { rows: [{ visibleWhen: true }] } } },
    };
    expect(columnConditionPaths(document)).toEqual([
      '/sections/0/components/0/props/columns/0/children/0/visibleWhen',
      '/sections/0/components/0/props/rowExpansion/table/columns/0/visibleWhen',
    ]);
  });
  it('requires remote ownership only for tables with column conditions', (): void => {
    const page = input();
    for (const [id, field] of Object.entries<Record<string, unknown>>(
      page.dataSources.records.fields,
    )) {
      field.queryField = id;
    }
    page.dataSources.records.source = {
      type: 'query',
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: ['id', 'name', 'project', 'owner'],
              output_metrics: ['amount'],
              filter: { dims: [], metrics: [] },
              order: {},
            },
          ],
        },
      },
    };
    for (const section of page.sections) {
      const props = section.components[0].props;
      props.pagination = { mode: 'none' };
      delete props.toolbar;
    }
    expect(parsePage(page).errors.some((error): boolean => error.message.includes('独占页面数据源'))).toBe(
      true,
    );
    for (const section of page.sections) {
      section.components[0].props.columns = [{ field: 'name', sortable: true }];
    }
    expect(parsePage(page).errors).toEqual([]);
  });
  it('rejects cross-scope private filter reads at the exact column declaration', (): void => {
    const page = input();
    page.filters.push({
      id: 'detail-private',
      type: 'dimension',
      dimension: 'private',
      visible: false,
    });
    page.detailViews = [
      {
        id: 'private-view',
        mode: 'query',
        filters: ['detail-private'],
        components: [
          { id: 'private-note', type: 'text', layout: { span: 12 }, props: { body: '私有作用域' } },
        ],
      },
    ];
    page.sections[0].components[0].props.columns[0].visibleWhen = {
      filter: 'detail-private',
      part: 'values',
      op: 'isNotEmpty',
    };
    expect(parsePage(page).errors).toContainEqual({
      type: 'SCHEMA_ERROR',
      path: '/sections/0/components/0/props/columns/0/visibleWhen',
      message: '列条件不能读取其他作用域的私有筛选输入',
    });
  });

  it('preserves raw array indices and skips malformed nodes in capability inspection', (): void => {
    const document = {
      sections: [
        {
          components: [
            {
              type: 'table',
              props: {
                columns: [
                  null,
                  {
                    kind: 'group',
                    children: [false, { field: 'a', visibleWhen: { permission: 'read' } }],
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(columnConditionPaths(document)).toEqual([
      '/sections/0/components/0/props/columns/1/children/1/visibleWhen',
    ]);
  });
});

describe('table-search-options', (): void => {
  interface SearchInput extends Record<string, unknown> {
    options: Array<Record<string, unknown>>;
  }
  type SearchPage = RawComponentPage<
    { toolbar: { search: SearchInput } },
    { queried: { fields: { owner: { queryField?: string } } } }
  >;
  const fixture = (): SearchPage =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/table-search-options-page.json', import.meta.url),
        'utf8',
      ),
    );
  const search = (page: ReturnType<typeof fixture>): SearchInput =>
    page.sections[0].components[0].props.toolbar.search;

  it('accepts static options and gates the capability at 6.42', (): void => {
    const page = fixture();
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '6.41';
    expect(parsePage(page).ok).toBe(false);
  });
  it('retains toolbar conditions and rejects the legacy-version bypass for static search options', (): void => {
    const page = fixture();
    search(page).enabledWhen = { permission: 'search' };
    search(page).visibleWhen = { permission: 'visible' };
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '5.4';
    expect(parsePage(page).ok).toBe(false);
  });
  it.each(['empty', 'duplicate', 'default', 'numeric', 'missing', 'both', 'operator'])(
    'rejects malformed option configuration: %s',
    (kind): void => {
      const page = fixture();
      const config = search(page);
      if (kind === 'empty') {
        config.options = [];
      }
      if (kind === 'duplicate') {
        config.options[1].value = config.options[0].value;
      }
      if (kind === 'default') {
        config.defaultValue = 'missing';
      }
      if (kind === 'numeric') {
        config.options[1].field = 'amount';
      }
      if (kind === 'missing') {
        config.options[1].field = 'missing';
      }
      if (kind === 'both') {
        config.fields = ['name'];
      }
      if (kind === 'operator') {
        config.options[1].match = 'contains';
      }
      expect(parsePage(page).ok).toBe(false);
    },
  );
  it('validates query mappings for every option, including non-default ones', (): void => {
    const page = fixture();
    delete page.dataSources.queried.fields.owner.queryField;
    expect(parsePage(page).ok).toBe(false);
  });

  it('gates equality in serialized joined views and validates its single-field invariant', (): void => {
    const page: RawPageFixture<{
      'office-overview': {
        source: {
          pagination: { pageSize: number };
          ordering: { default: unknown };
          initial?: {
            capturedAt: string;
            rows: unknown[];
            totalCount: number;
            view: Record<string, unknown> & {
              search: { fields: string[]; query: string; match: string };
            };
          };
        };
      };
    }> = JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/paged-join-page.json', import.meta.url),
        'utf8',
      ),
    );
    page.schemaVersion = '6.42';
    const source = page.dataSources['office-overview'].source;
    source.initial = {
      capturedAt: '2026-10-20T00:00:00Z',
      rows: [],
      totalCount: 0,
      view: {
        pageIndex: 0,
        pageSize: source.pagination.pageSize,
        sort: source.ordering.default,
        predicates: [],
        search: { fields: ['rep-office-name'], query: '', match: 'equals' },
      },
    };
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '6.41';
    expect(parsePage(page).ok).toBe(false);
    page.schemaVersion = '6.42';
    source.initial.view.search.fields.push('rep-office-code');
    const result = parsePage(page);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error): boolean => error.message === '等值搜索只允许一个字段')).toBe(true);
    }
  });
});

describe('table-header-defaults', (): void => {
  it('accepts fixed defaults and enforces capability even for explicit empty arrays', (): void => {
    expect(parsePage(localDefaults).ok).toBe(true);
    const raw: DefaultsInput = JSON.parse(JSON.stringify(localDefaults));
    Object.assign(raw.sections[2].components[0].props.columns[1].filterable, { defaultValues: [] });
    expect(columnDefaultPaths(raw)).toContain(
      '/sections/2/components/0/props/columns/1/filterable/defaultValues',
    );
    raw.schemaVersion = '6.80';
    expect(parsePage(raw)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ type: 'SCHEMA_ERROR', message: expect.stringContaining('6.82') }),
      ]),
    });
  });
  it('rejects repeated, wrongly typed and out-of-dictionary values at their paths', (): void => {
    const raw: DefaultsInput = JSON.parse(JSON.stringify(localDefaults));
    const column = raw.sections[2].components[0].props.columns[1];
    for (const values of [['pending', 'pending'], [1], ['unknown']]) {
      Object.assign(column.filterable, { defaultValues: values });
      expect(parsePage(raw)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ path: expect.stringContaining('/filterable/defaultValues') }),
        ]),
      });
    }
    expect(JSON.stringify(localDefaults)).toContain('"defaultValues":["pending"]');
  });
  it('rejects references, non-select defaults and non-main field bindings', (): void => {
    const raw: DefaultsInput = JSON.parse(JSON.stringify(localDefaults));
    const column = raw.sections[2].components[0].props.columns[1];
    Object.assign(column.filterable, { defaultValues: { param: 'status' } });
    expect(parsePage(raw).ok).toBe(false);
    Object.assign(column.filterable, { mode: 'dateRange', defaultValues: ['pending'] });
    expect(parsePage(raw).ok).toBe(false);
    Object.assign(column.filterable, { mode: 'select', defaultValues: ['pending'] });
    Object.assign(column, { field: { data: 'other', field: 'status' } });
    expect(parsePage(raw)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: '默认筛选只允许静态 main 字段绑定' }),
      ]),
    });
  });
  it('finds grouped and expanded-row capability paths without accepting child filtering', (): void => {
    const raw: DefaultsInput = JSON.parse(JSON.stringify(localDefaults));
    const table = raw.sections[2].components[0];
    Object.assign(table.props, {
      columns: [{ kind: 'group', id: 'group', title: '组', children: table.props.columns }],
    });
    expect(columnDefaultPaths(raw)).toContain(
      '/sections/2/components/0/props/columns/0/children/1/filterable/defaultValues',
    );
    Object.assign(table.props, {
      rowExpansion: {
        table: {
          columns: [{ field: 'status', filterable: { mode: 'select', defaultValues: [] } }],
        },
      },
    });
    expect(columnDefaultPaths(raw)).toContain(
      '/sections/2/components/0/props/rowExpansion/table/columns/0/filterable/defaultValues',
    );
    expect(parsePage(raw).ok).toBe(false);
  });
  it('rejects cross-member defaults and default-sort conflicts rather than choosing the last column', (): void => {
    const raw: RawComponentPage<
      { columns: Array<{ filterable: { defaultValues?: string[] } }> },
      { projects: { source: { ordering: { default: unknown[] } } } }
    > = JSON.parse(JSON.stringify(joinSample));
    raw.schemaVersion = '6.82';
    const columns = raw.sections[0].components[0].props.columns;
    columns[1].filterable.defaultValues = ['项目甲'];
    expect(parsePage(raw).ok).toBe(true);
    columns[3].filterable.defaultValues = ['进行中'];
    expect(parsePage(raw)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('同一个查询成员') }),
      ]),
    });
    delete columns[1].filterable.defaultValues;
    expect(parsePage(raw).ok).toBe(false);
    raw.dataSources.projects.source.ordering.default = [
      { field: 'contract-amount', direction: 'desc' },
    ];
    expect(parsePage(raw).ok).toBe(true);
  });
});

describe('table-absolute-display-limit', (): void => {
  interface LimitColumn {
    absoluteDisplayLimit?: unknown;
    children: LimitColumn[];
  }
  type LimitPage = RawComponentPage<
    { columns: LimitColumn[] },
    { sample: { fields: Record<string, unknown> } }
  >;
  const sample = (): LimitPage =>
    JSON.parse(
      readFileSync(
        'packages/page/fixtures/contract-valid/table-absolute-display-limit.json',
        'utf8',
      ),
    );
  const path = '/sections/0/components/0/props/columns/2/children/0/absoluteDisplayLimit';
  it('accepts the agreed single-field declaration without modifying authored values', (): void => {
    const page = sample();
    const before = structuredClone(page);
    expect(page.sections[0].components[0].props.columns[2].children[0].absoluteDisplayLimit).toBe(
      500,
    );
    expect(parsePage(page).ok).toBe(true);
    expect(requiredMinorVersion(page)).toBe(119);
    expect(page).toEqual(before);
  });
  it.each([0, -1, '500', null, true, {}, Infinity, NaN])(
    'rejects invalid limits %j at the column',
    (limit): void => {
      const page = sample();
      page.sections[0].components[0].props.columns[2].children[0].absoluteDisplayLimit = limit;
      const result = parsePage(page);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(expect.objectContaining({ path }));
      }
    },
  );
  it('rejects nonnumeric columns and preserves the old arrow diagnostic', (): void => {
    const page = sample();
    page.sections[0].components[0].props.columns[0].absoluteDisplayLimit = 500;
    const result = parsePage(page);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/columns/0/absoluteDisplayLimit',
          message: 'absoluteDisplayLimit 只支持 number 或 money 字段',
        }),
      );
    }
  });
  it.each(['6.118', '5.4'])('gates the new field in %s, including nested groups', (version): void => {
    const page = sample();
    page.schemaVersion = version;
    const result = parsePage(page);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContainEqual(expect.objectContaining({ path }));
    }
  });
  it('supports money and optional omission in historical pages', (): void => {
    const page = sample();
    page.dataSources.sample.fields.change = {
      type: 'money',
      role: 'measure',
      currency: 'CNY',
      nullable: true,
    };
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '6.118';
    delete page.sections[0].components[0].props.columns[2].children[0].absoluteDisplayLimit;
    delete page.sections[1].components[0].props.columns[1].absoluteDisplayLimit;
    expect(parsePage(page).ok).toBe(true);
  });
  it('validates limits and version boundaries in expanded child tables', (): void => {
    const page: ExpansionInput = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/table-row-expansion-inline.json', 'utf8'),
    );
    const columns = requiredFixture(
      page.sections[0].components.find(
        (component: { type: string }): boolean => component.type === 'table',
      ),
      'table',
    ).props.rowExpansion.table.columns;
    const column = requiredFixture(
      columns.find(
        (candidate: { field: string | { field: string } }): boolean =>
          typeof candidate.field === 'object' && candidate.field.field === 'amount',
      ),
      'amount',
    );
    column.absoluteDisplayLimit = 500;
    page.schemaVersion = '6.119';
    expect(parsePage(page).ok).toBe(true);
    column.absoluteDisplayLimit = -1;
    expect(parsePage(page).ok).toBe(false);
    column.absoluteDisplayLimit = 500;
    page.schemaVersion = '6.118';
    const result = parsePage(page);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error): boolean => error.path.endsWith('/absoluteDisplayLimit'))).toBe(
        true,
      );
    }
  });
});

describe('nested table diagnostics on raw document input', (): void => {
  const table = {
    type: 'table',
    data: { main: 'joined' },
    props: { defaultSort: [{ field: 'id', direction: 'desc' }] },
  };
  const dataSources = { joined: { source: { type: 'pagedJoin' } } };
  const tabs = {
    type: 'tabContainer',
    props: { tabs: [{ components: [table] }, { component: table }] },
  };
  const card = { type: 'compositeCard', props: { components: [table] } };
  it('preserves order, paths and remediation in tabs, composite cards and details', (): void => {
    const report = lintPageTables({
      dataSources,
      sections: [{ components: [table, tabs, card] }],
      detailViews: [{ components: [table] }],
    });
    const paths = [
      '/sections/0/components/0',
      '/sections/0/components/1/props/tabs/0/components/0',
      '/sections/0/components/1/props/tabs/1/component',
      '/sections/0/components/2/props/components/0',
      '/detailViews/0/components/0',
    ];
    expect(report.ok).toBe(false);
    expect(report.warnings.map((item): string[] => [item.code, item.path])).toEqual(
      paths.map((path): string[] => [
        'TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION',
        `${path}/props/defaultSort`,
      ]),
    );
    expect(report.runtimePreconditions.map((item): string[] => [item.code, item.path])).toEqual(
      paths.map((path): string[] => [
        'DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED',
        `${path}/props/pagination`,
      ]),
    );
    for (const finding of [...report.warnings, ...report.runtimePreconditions]) {
      expect(finding.relatedPaths?.[0]).toMatch(/^\/dataSources\/joined\/source/);
      expect(finding.fixOptions?.length).toBeGreaterThan(0);
    }
  });

  it('retains capability checks for partial tables without props or layout and ignores inline row lookalikes', (): void => {
    const report = lintPageTables({
      dataSources,
      sections: [
        {
          components: [
            { type: 'table', data: table.data },
            { type: 'text', props: { components: [table] } },
          ],
        },
      ],
    });
    expect(report.runtimePreconditions.map((item): string => item.path)).toEqual([
      '/sections/0/components/0/props/pagination',
    ]);
    expect(report.warnings).toEqual([]);
  });
});
