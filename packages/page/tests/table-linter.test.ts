import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintPageTables } from '../src/lint/table-linter';

const repoRoot = resolve(import.meta.dirname, '../../..');

function readGolden(rel: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(repoRoot, rel), 'utf8'));
}

describe('Table Capability Linter (Phase 2)', () => {
  it('emits zero static warnings on all 4 multi-source table L1 golden examples', () => {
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

  it('flags defaultSort under query pagination with relatedPaths and fixOptions', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
    );
    const sections = doc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    sections[0].components[1].props.defaultSort = [{ field: 'contract-code', direction: 'desc' }];

    const report = lintPageTables(doc);
    expect(report.ok).toBe(false);
    const finding = report.warnings.find((w) => w.code === 'TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION');
    expect(finding).toBeDefined();
    expect(finding?.relatedPaths).toContain('/dataSources/contract-joined/source');
    expect(finding?.fixOptions?.length).toBeGreaterThan(0);
  });

  it('flags sortable columns missing from ordering.sortableFields or on non-page-selecting members', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-record-join.json',
    );
    const sections = doc.sections as Array<{
      components: Array<{ props: { columns: Array<Record<string, unknown>> } }>;
    }>;
    // owner-name belongs to basic member (canSelectPage: false) and is not in sortableFields
    sections[0].components[1].props.columns[1].sortable = true;

    const report = lintPageTables(doc);
    expect(report.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'TABLE_SORTABLE_NOT_IN_ORDERING',
        'TABLE_SORTABLE_NON_PAGE_SELECTING_MEMBER',
      ]),
    );
  });

  it('separates external multi-field OR gateway requirement into runtimePreconditions (not warnings)', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
    );
    const sections = doc.sections as Array<{
      components: Array<{ props: { toolbar: { search: { fields: string[] } } } }>;
    }>;
    sections[0].components[1].props.toolbar.search.fields = ['contract-code', 'owner-name'];

    const report = lintPageTables(doc);
    expect(report.warnings).toEqual([]);
    expect(report.runtimePreconditions.map((p) => p.code)).toContain(
      'GATEWAY_MULTI_FIELD_OR_SEARCH_REQUIRED',
    );
  });

  it('flags asymmetric filterBindings on standard pagedJoin and suggests records + notApplicableFilters', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
    );
    const dataSources = doc.dataSources as Record<string, { source: { query?: Record<string, unknown> } }>;
    delete dataSources['contract-basic'].source.query?.filterBindings;

    const report = lintPageTables(doc);
    const finding = report.warnings.find((w) => w.code === 'PAGED_JOIN_ASYMMETRIC_FILTERS');
    expect(finding).toBeDefined();
    expect(finding?.fixOptions?.[0]).toContain('notApplicableFilters');
  });

  it('emits zero static warnings across all 12 dashboard + report L1 golden examples', () => {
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

  it('flags cross-node barChart dualAxis+order conflict and missing unit with relatedPaths', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-dashboard-charts-and-filters.json',
    );
    const sections = doc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    sections[0].components[1].props.order = { field: 'orders', direction: 'desc' };
    const ds = (doc.dataSources as Record<string, { fields: Record<string, Record<string, unknown>> }>)['line-summary'];
    delete ds.fields.orders.unit;
    const series = sections[0].components[1].props.series as Array<Record<string, unknown>>;
    delete series[0].unit;

    const report = lintPageTables(doc);
    expect(report.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['BAR_DUAL_AXIS_CONFLICT_ORDER', 'CHART_DUAL_AXIS_MISSING_UNIT']),
    );
  });

  it('flags categoryBreakdown swatches without paired pieChart and filterGroup without query consumer', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-dashboard-map-and-ranking.json',
    );
    const sections = doc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    sections[1].components[1].props.swatches = true;
    const ds = (doc.dataSources as Record<string, { source: { query: Record<string, unknown> } }>)['province-metrics'];
    ds.source.query.filterBindings = {};

    const report = lintPageTables(doc);
    expect(report.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'CATEGORY_BREAKDOWN_SWATCHES_WITHOUT_PIE',
        'FILTER_GROUP_NO_QUERY_CONSUMER',
      ]),
    );
  });

  it('flags rowExpansion + toolbar.export conflict and undeclared conditional column filter', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-dashboard-detail-table.json',
    );
    const sections = doc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    const tableProps = sections[0].components[1].props;
    tableProps.rowExpansion = {
      mode: 'single',
      data: { type: 'recordList', field: 'stage' },
      table: { columns: [{ field: 'stage', title: '阶段' }] },
    };
    const cols = tableProps.columns as Array<Record<string, unknown>>;
    cols[3].visibleWhen = { filter: 'nonexistent-filter', part: 'value', op: 'eq', value: true };

    const report = lintPageTables(doc);
    expect(report.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'TABLE_ROW_EXPANSION_EXPORT_CONFLICT',
        'TABLE_ROW_EXPANSION_FIELD_MISMATCH',
        'TABLE_COLUMN_CONDITIONAL_MISSING_FILTER',
      ]),
    );
  });

  it('flags invalid iocHeader filterIds, mapChart hierarchyFilter, tabContainer defaultTab, and aiSummary refs', () => {
    const dashDoc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-dashboard-ioc-overview.json',
    );
    const dashSections = dashDoc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    dashSections[0].components[0].props.filterIds = ['missing-filter'];
    dashSections[1].components[0].props.defaultTab = 'missing-tab';
    const dashReport = lintPageTables(dashDoc);
    expect(dashReport.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['IOC_HEADER_FILTER_NOT_DECLARED', 'TAB_DEFAULT_NOT_FOUND']),
    );

    const mapDoc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-dashboard-map-and-ranking.json',
    );
    const mapSections = mapDoc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    mapSections[1].components[0].props.hierarchyFilter = 'biz-domain';
    expect(lintPageTables(mapDoc).warnings.map((w) => w.code)).toContain('MAP_HIERARCHY_FILTER_MISMATCH');

    const reportDoc = readGolden(
      'tools/authoring-governance/report/examples/golden-report-business-overview.json',
    );
    const repSections = reportDoc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    repSections[1].components[0].props.relatedDataSources = ['ghost-ds'];
    repSections[1].components[0].props.relatedSections = ['ghost-sec'];
    expect(lintPageTables(reportDoc).warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['AI_SUMMARY_RELATED_SOURCE_MISSING', 'AI_SUMMARY_RELATED_SECTION_MISSING']),
    );
  });

  it('flags orphan iocHeader filters, flat dimensions without candidates/options, and hierarchy filters missing levelQueryFields', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-ioc-contract-business-overview.json',
    );
    const filters = doc.filters as Array<Record<string, unknown>>;
    filters.push({
      id: 'orphan-region',
      type: 'dimension',
      dimension: 'orphan_region',
      label: '未联动地区',
    });
    const sections = doc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    const headerFilterIds = sections[0]!.components[0]!.props.filterIds as string[];
    headerFilterIds.push('orphan-region');

    const dataSources = doc.dataSources as Record<
      string,
      { source: { query: { filterBindings?: Record<string, Record<string, unknown>> } } }
    >;
    const firstKey = Object.keys(dataSources)[0]!;
    dataSources[firstKey]!.source.query.filterBindings!.region = {
      target: 'dimension',
      queryField: '地理PC编码',
    };

    const report = lintPageTables(doc);
    expect(report.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'IOC_HEADER_FILTER_NO_CONSUMER',
        'IOC_HEADER_DIMENSION_NO_CANDIDATES',
        'HIERARCHY_FILTER_MISSING_LEVEL_BINDING',
      ]),
    );
  });

  it('accepts a valid dimension filter with hierarchy in mapChart.props.hierarchyFilter', () => {
    const mapDoc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-dashboard-map-and-ranking.json',
    );
    const filters = mapDoc.filters as Array<Record<string, unknown>>;
    filters.push({
      id: 'org-hier',
      type: 'dimension',
      dimension: 'org_hier',
      label: '区域层级',
      hierarchy: [
        { id: 'geo', dimension: 'geo_dept', label: '地区部' },
        { id: 'office', dimension: 'rep_office', label: '代表处' },
      ],
      defaultLevel: 'geo',
    });
    const mapSections = mapDoc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    mapSections[1]!.components[0]!.props.hierarchyFilter = 'org-hier';
    expect(lintPageTables(mapDoc).warnings.map((w) => w.code)).not.toContain(
      'MAP_HIERARCHY_FILTER_MISMATCH',
    );
  });

  it('warns when filterRows empties primary header row, multiple inline selects lack emptyLabel, or plain dashboard section holds bare charts', () => {
    const doc = {
      schemaVersion: '6.144',
      id: 'header-layout-and-bare-chart',
      layout: 'dashboard',
      filters: [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'region',
          label: '区域',
          display: 'select',
          options: [{ value: 'cn', label: '中国区' }],
        },
        {
          id: 'service',
          type: 'dimension',
          dimension: 'service',
          label: '云服务',
          display: 'select',
          options: [{ value: 'ecs', label: '弹性计算' }],
        },
      ],
      dataSources: {
        summary: {
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: {
                region: { target: 'dimension', queryField: '区域' },
                service: { target: 'dimension', queryField: '云服务' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'header',
          container: 'plain',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              props: {
                identity: { title: '总览' },
                filterIds: ['region', 'service'],
                filterRows: [{ title: '筛选', filterIds: ['region', 'service'] }],
                presentation: { layout: 'inline', collapse: 'none' },
              },
            },
          ],
        },
        {
          id: 'charts',
          container: 'plain',
          components: [
            { id: 'c1', type: 'barChart', data: { main: 'summary' }, props: {} },
          ],
        },
      ],
    };
    const codes = lintPageTables(doc).warnings.map((w) => w.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY',
        'IOC_HEADER_AMBIGUOUS_SELECT_LABELS',
        'PLAIN_SECTION_BARE_CHART',
      ]),
    );

    const badOrderDoc = {
      schemaVersion: '6.144',
      id: 'header-bad-order',
      layout: 'dashboard',
      filters: [
        { id: 'region', type: 'dimension', dimension: 'region', label: '区域', emptyLabel: '全部区域', options: [{ value: 'cn', label: '中国区' }] },
        { id: 'period', type: 'timeRange', display: 'period', precision: 'month', label: '统计期间', default: { mode: 'month' } },
        { id: 'key-only', type: 'boolean', label: '仅看重点国代', default: false },
      ],
      dataSources: {
        s: {
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: {
                region: { target: 'dimension', queryField: '区域' },
                period: { target: 'time' },
                'key-only': { target: 'boolean', queryField: '是否重点国代', whenTrue: ['是'] },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'h',
          container: 'plain',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              props: {
                identity: { title: '顺序反例' },
                filterIds: ['region', 'period', 'key-only'],
                presentation: { layout: 'inline', collapse: 'none' },
              },
            },
          ],
        },
      ],
    };
    expect(lintPageTables(badOrderDoc).warnings.map((w) => w.code)).toContain(
      'IOC_HEADER_FILTER_ORDER_MISMATCH',
    );
  });

  it('recognizes IOC key-national-only host bridge and queryModes consumers without false warnings', () => {
    const doc = {
      schemaVersion: '6.144',
      id: 'ioc-norms-querymodes-ok',
      layout: 'dashboard',
      filters: [
        { id: 'key-national-only', type: 'boolean', label: '重点国代' },
        { id: 'mtime', type: 'timeRange', display: 'period', precision: 'month', label: '统计期间', required: true, default: { mode: 'month' } },
        {
          id: 'region',
          type: 'dimension',
          dimension: 'geo-pc-code',
          label: '区域',
          emptyLabel: '区域',
          hierarchy: [
            { id: 'geo', dimension: 'geo-pc-code', label: '全球' },
            { id: 'region-dept', dimension: 'region-dept-name', label: '地区部' },
            { id: 'office', dimension: 'rep-office-name', label: '代表处' },
          ],
          defaultLevel: 'geo',
          display: 'tree',
        },
        { id: 'chart-site', type: 'dimension', dimension: 'data-site-type', label: '站点', default: ['国内'] },
        { id: 'chart-mode', type: 'dimension', dimension: 'business-mode', label: '口径', default: ['商务'] },
      ],
      dataSources: {
        chart: {
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              queryModes: {
                filterId: 'chart-mode',
                cases: {
                  商务: {
                    filterBindings: {
                      mtime: { target: 'time' },
                      'chart-site': { target: 'dimension', queryField: '国内或海外' },
                      region: { target: 'dimension', levelQueryFields: { geo: 'geo_pc_code', 'region-dept': '地区部', office: '代表处' } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'hdr',
          container: 'plain',
          components: [
            {
              id: 'h',
              type: 'iocHeader',
              props: { identity: { title: '行权规范情况' }, filterIds: ['key-national-only', 'mtime', 'region'], presentation: { layout: 'inline', collapse: 'none' } },
            },
          ],
        },
        {
          id: 'chart-sec',
          container: 'card',
          components: [
            {
              id: 'fg1',
              type: 'filterGroup',
              props: { filterId: 'chart-site', options: [{ label: '中国区', value: '国内' }, { label: '海外', value: '海外' }] },
            },
            {
              id: 'fg2',
              type: 'filterGroup',
              props: { filterId: 'chart-mode', display: 'select', options: [{ label: '商务', value: '商务' }, { label: '合同', value: '合同' }] },
            },
          ],
        },
      ],
    };
    const codes = lintPageTables(doc).warnings.map((w) => w.code);
    expect(codes).not.toContain('IOC_HEADER_FILTER_NO_CONSUMER');
    expect(codes).not.toContain('IOC_HEADER_FILTER_ORDER_MISMATCH');
    expect(codes).not.toContain('FILTER_GROUP_NO_QUERY_CONSUMER');
    expect(codes).not.toContain('HIERARCHY_FILTER_MISSING_LEVEL_BINDING');
  });
});
