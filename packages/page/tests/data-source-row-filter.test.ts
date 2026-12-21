import type { RawPageFixture, RawSectionFixture, RawSourceFixture } from './fixtures/raw-page';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  lintPageTables,
  parsePage,
  suggestBuiltinNamedSetId,
} from '../src/internal';

function baseIocPage(
  overrides: Record<string, unknown> = {},
): RawPageFixture<
  { regions: RawSourceFixture & { rowFilter: Array<{ field: string; in: string }> } },
  RawSectionFixture
> {
  return {
    schemaVersion: '6.151',
    id: 'row-filter-contract-demo',
    layout: 'dashboard',
    meta: { title: '行过滤契约测试' },
    dataSources: {
      regions: {
        fields: {
          'org-key': { type: 'string', role: 'dimension', label: '地区部' },
          discount: { type: 'number', role: 'measure', label: '净商务折扣' },
        },
        source: {
          type: 'inline',
          rows: [
            { 'org-key': '中国地区部', discount: 31.2 },
            { 'org-key': '历史已撤并地区部', discount: 51.0 },
          ],
        },
        rowFilter: [{ field: 'org-key', in: 'region-dept' }],
      },
    },
    sections: [
      {
        id: 'header',
        components: [
          {
            id: 'ioc-header',
            type: 'iocHeader',
            layout: { span: 12 },
            props: {
              identity: { title: '测试页' },
              components: [{ id: 'region-ctrl', type: 'regionFilter' }],
            },
          },
        ],
      },
      {
        id: 'content',
        components: [
          {
            id: 'region-table',
            type: 'table',
            layout: { span: 6 },
            data: { main: 'regions' },
            props: {
              rowKey: 'org-key',
              columns: [{ field: 'org-key' }, { field: 'discount' }],
            },
          },
          {
            id: 'region-map',
            type: 'mapChart',
            layout: { span: 6 },
            data: { main: 'regions' },
            props: {
              map: 'world',
              nameField: 'org-key',
              valueField: 'discount',
            },
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('dataSource.rowFilter (6.151) schema, validator, and linter', (): void => {
  it('accepts valid 6.151 rowFilter on inline and complete query sources and enforces capability floor', (): void => {
    expect(parsePage(baseIocPage()).ok).toBe(true);

    const floorBlocked = parsePage(baseIocPage({ schemaVersion: '6.150' }));
    expect(floorBlocked.ok).toBe(false);
    expect(
      !floorBlocked.ok &&
        floorBlocked.errors.some((err): boolean => err.path === '/dataSources/regions/rowFilter'),
    ).toBe(true);

    const completeQuery = baseIocPage({
      dataSources: {
        regions: {
          fields: {
            'org-key': { type: 'string', role: 'dimension', queryField: '地区部' },
            discount: { type: 'number', role: 'measure', queryField: '净商务折扣' },
          },
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['地区部'],
                    output_metrics: ['净商务折扣'],
                    filter: { time: { period: 'month', is_aggregate: true }, dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
            },
          },
          rowFilter: [{ field: 'org-key', in: 'region-dept' }],
        },
      },
    });
    expect(parsePage(completeQuery).ok).toBe(true);
  });

  it('rejects non-complete query sources, query-paginated tables, undeclared/non-scalar fields, and duplicate rules', (): void => {
    const incompleteQuery = baseIocPage({
      dataSources: {
        regions: {
          fields: {
            'org-key': { type: 'string', role: 'dimension', queryField: '地区部' },
            discount: { type: 'number', role: 'measure', queryField: '净商务折扣' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['地区部'],
                    output_metrics: ['净商务折扣'],
                    filter: { time: { period: 'month', is_aggregate: true }, dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
            },
          },
          rowFilter: [{ field: 'org-key', in: 'region-dept' }],
        },
      },
    });
    const incompleteResult = parsePage(incompleteQuery);
    expect(incompleteResult.ok).toBe(false);
    expect(
      !incompleteResult.ok &&
        incompleteResult.errors.some(
          (err): boolean => err.path === '/dataSources/regions/rowFilter' && err.message.includes('complete'),
        ),
    ).toBe(true);

    const queryPagedTable = baseIocPage();
    (queryPagedTable.sections[1].components[0].props as Record<string, unknown>).pagination = {
      mode: 'query',
    };
    const pagedResult = parsePage(queryPagedTable);
    expect(pagedResult.ok).toBe(false);
    expect(
      !pagedResult.ok &&
        pagedResult.errors.some((err): boolean => err.path.endsWith('/props/pagination')),
    ).toBe(true);

    const missingField = baseIocPage();
    missingField.dataSources.regions.rowFilter = [{ field: 'unknown-field', in: 'region-dept' }];
    const missingResult = parsePage(missingField);
    expect(missingResult.ok).toBe(false);
    expect(
      !missingResult.ok &&
        missingResult.errors.some((err): boolean => err.path === '/dataSources/regions/rowFilter/0/field'),
    ).toBe(true);

    const duplicate = baseIocPage();
    duplicate.dataSources.regions.rowFilter = [
      { field: 'org-key', in: 'region-dept' },
      { field: 'org-key', in: 'region-dept' },
    ];
    const dupResult = parsePage(duplicate);
    expect(dupResult.ok).toBe(false);
    expect(
      !dupResult.ok &&
        dupResult.errors.some((err): boolean => err.path === '/dataSources/regions/rowFilter/1'),
    ).toBe(true);
  });

  it('rejects misspellings and non-canonical aliases for built-in IOC named sets in validator and defaultSort', (): void => {
    expect(suggestBuiltinNamedSetId('region-dept')).toBeUndefined();
    expect(suggestBuiltinNamedSetId('rep-office')).toBeUndefined();
    expect(suggestBuiltinNamedSetId('active-product-lines')).toBeUndefined();
    expect(suggestBuiltinNamedSetId('region-depts')).toBe('region-dept');
    expect(suggestBuiltinNamedSetId('regin-dept')).toBe('region-dept');
    expect(suggestBuiltinNamedSetId('department')).toBe('region-dept');
    expect(suggestBuiltinNamedSetId('office')).toBe('rep-office');
    expect(suggestBuiltinNamedSetId('rep-offices')).toBe('rep-office');
    expect(suggestBuiltinNamedSetId('repoffice')).toBe('rep-office');

    for (const badId of ['region-depts', 'department', 'office', 'rep-offices', 'regin-dept']) {
      const page = baseIocPage();
      page.dataSources.regions.rowFilter = [{ field: 'org-key', in: badId }];
      const result = parsePage(page);
      expect(result.ok).toBe(false);
      expect(
        !result.ok &&
          result.errors.some(
            (err): boolean => err.path === '/dataSources/regions/rowFilter/0/in' && err.message.includes('标准内建标识'),
          ),
      ).toBe(true);
    }

    // Genuine custom host valueSet IDs remain allowed by the validator.
    const customPage = baseIocPage();
    customPage.dataSources.regions.rowFilter = [{ field: 'org-key', in: 'active-product-lines' }];
    expect(parsePage(customPage).ok).toBe(true);

    // Table defaultSort[].order gets the same spelling guard.
    const badSortPage = baseIocPage();
    (badSortPage.sections[1].components[0].props as Record<string, unknown>).defaultSort = [
      { field: 'org-key', order: 'region-depts' },
    ];
    const badSortResult = parsePage(badSortPage);
    expect(badSortResult.ok).toBe(false);
    expect(
      !badSortResult.ok &&
        badSortResult.errors.some(
          (err): boolean =>
            err.path.endsWith('/props/defaultSort/0/order') && err.message.includes('region-dept'),
        ),
    ).toBe(true);
  });

  it('emits structured lint findings for typos, custom valueSets, and missing IOC region header', (): void => {
    // Clean IOC page with built-in region-dept emits zero rowFilter warnings.
    const cleanReport = lintPageTables(baseIocPage());
    expect(
      cleanReport.warnings.filter((w): boolean => w.code.startsWith('DATASOURCE_ROW_FILTER_')),
    ).toEqual([]);

    // Typo emits DATASOURCE_ROW_FILTER_TYPO_SET_ID.
    const typoPage = baseIocPage();
    typoPage.dataSources.regions.rowFilter = [{ field: 'org-key', in: 'regin-dept' }];
    expect(lintPageTables(typoPage).warnings.some((w): boolean => w.code === 'DATASOURCE_ROW_FILTER_TYPO_SET_ID')).toBe(true);

    // Custom ID emits DATASOURCE_ROW_FILTER_CUSTOM_NAMED_SET reminder.
    const customPage = baseIocPage();
    customPage.dataSources.regions.rowFilter = [{ field: 'org-key', in: 'active-product-lines' }];
    expect(
      lintPageTables(customPage).warnings.some((w): boolean => w.code === 'DATASOURCE_ROW_FILTER_CUSTOM_NAMED_SET'),
    ).toBe(true);

    // Built-in ID on a page without IOC region header emits DATASOURCE_ROW_FILTER_MISSING_IOC_REGION.
    const noHeaderPage = baseIocPage({ sections: [baseIocPage().sections[1]] });
    expect(
      lintPageTables(noHeaderPage).warnings.some((w): boolean => w.code === 'DATASOURCE_ROW_FILTER_MISSING_IOC_REGION'),
    ).toBe(true);
  });

  it('validates all updated IOC pages and L2 capability demo without rowFilter lint warnings', (): void => {
    const repoRoot = resolve(import.meta.dirname, '../../..');
    const targetPages = [
      'pages/business/dashboard/ioc/commercial/contract-business-overview.json',
      'pages/business/dashboard/ioc/commercial/business-result-metrics.json',
      'pages/business/dashboard/ioc/commercial/governance-compliance.json',
      'pages/business/dashboard/ioc/approval/authorization-norms.json',
      'pages/business/dashboard/ioc/approval/region-authorization-norms.json',
      'pages/capabilities/ioc-header/ioc-header-controls-and-map.json',
    ];
    for (const rel of targetPages) {
      const doc = JSON.parse(readFileSync(resolve(repoRoot, rel), 'utf8')) as Record<string, unknown>;
      const parsed = parsePage(doc);
      expect(parsed.ok, `${rel} failed validation: ${!parsed.ok ? JSON.stringify(parsed.errors) : ''}`).toBe(true);
      const lint = lintPageTables(doc);
      expect(
        lint.warnings.filter((w): boolean => w.code.startsWith('DATASOURCE_ROW_FILTER_')),
        `${rel} produced unexpected rowFilter lint warnings`,
      ).toEqual([]);
    }

    const expectedRowFilters: ReadonlyArray<{
      path: string;
      sourceId: string;
      field: string;
      namedSet: 'region-dept' | 'rep-office';
    }> = [
      {
        path: 'pages/business/dashboard/ioc/approval/region-authorization-norms.json',
        sourceId: 'rep-office-norms',
        field: 'rep-office-name',
        namedSet: 'rep-office',
      },
      {
        path: 'pages/business/dashboard/ioc/commercial/business-result-metrics.json',
        sourceId: 'rep-office-metrics',
        field: 'rep-office-name',
        namedSet: 'rep-office',
      },
      {
        path: 'pages/business/dashboard/ioc/commercial/governance-compliance.json',
        sourceId: 'region-dept-norms',
        field: 'region-dept-name',
        namedSet: 'region-dept',
      },
      {
        path: 'pages/business/dashboard/ioc/commercial/governance-compliance.json',
        sourceId: 'rep-office-norms',
        field: 'rep-office-name',
        namedSet: 'rep-office',
      },
    ];
    for (const check of expectedRowFilters) {
      const doc = JSON.parse(readFileSync(resolve(repoRoot, check.path), 'utf8')) as {
        dataSources: Record<string, { rowFilter?: Array<{ field: string; in: string }> }>;
      };
      expect(doc.dataSources[check.sourceId]?.rowFilter).toContainEqual({
        field: check.field,
        in: check.namedSet,
      });
    }
  });
});
