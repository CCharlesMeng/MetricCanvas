import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { NumberRangeValue } from '../src/filters/filter-types';
import { describe, expect, it } from 'vitest';
import {
  parsePage as parseInternalPage,
  validate,
  flattenPageComponents,
  type Page,
  type TableComponent,
} from '../src/internal';
import queryDashboard from '../fixtures/contract-valid/legacy-layout-dashboard.json';
import dateFilterPage from '../fixtures/contract-valid/report-date-filters-page.json';
import {
  applyPageParamSelection,
  extractPageParams,
  parsePage as __m_parsePage_2,
  resolvePageParams,
  parsePage as __m_parsePage_8,
} from '../src';
import { collectFilterTextValueReferences } from '../src/filters/filter-text-value';
import { resolveTextValues } from '../src/params/text-value';
import {
  parsePage as __m_parsePage_3,
  parsePage as __m_parsePage_4,
  parsePage as __m_parsePage_5,
  parsePage as __m_parsePage_6,
  parsePage as __m_parsePage_7,
  parsePage as __m_parsePage_9,
  parsePage as __m_parsePage_10,
  parsePage as __m_parsePage_11,
  parsePage as __m_parsePage_12,
} from '../src/validate';
import { filterGroupOptions, optionalFilterGroupIds } from '../src/filters/filter-group';
import { dimensionSelectionIssue, filterScopeErrors } from '../src/filters/filter-dependencies';
import { filterOverrideErrors } from '../src/filters/filter-overrides';
import { versionPolicy } from '../src/version';
import { independentExclusionFilterIds } from '../src/filters/exclusion-filters';
import { canonicalLayoutDocument } from '../src/normalize/layout-compatibility';
import { hierarchyFixture } from '../../engine/runtime/tests/hierarchy-fixture';
import authorizationPage from '../../../pages/business/dashboard/ioc/approval/authorization-norms.json';
import __m_fixture_2 from '../../../pages/capabilities/ioc-header/ioc-header-layout-and-selection.json';
import { projectFieldSelections, fieldSelectionVariants } from '../src/fields/field-selection';
import { numberRangeIssue, rangeInBaseUnits, queryFilterIds } from '../src/filters/amount-filter';
import { requiredFixture } from './fixtures/required-fixture';
import type { RawComponentPage, RawComponentTuplePage, RawPageFixture } from './fixtures/raw-page';

describe('filter-invariants', (): void => {
  describe('筛选器不变式', (): void => {
    it('拒绝级联循环与未知上游', (): void => {
      const cycle = structuredClone(queryDashboard) as typeof queryDashboard & {
        filters?: unknown[];
      };
      cycle.schemaVersion = '6.5';
      cycle.filters = [
        { id: 'a', type: 'dimension', dimension: 'region', dependsOn: 'b' },
        { id: 'b', type: 'dimension', dimension: 'city', dependsOn: 'a' },
      ];
      expect(validate(cycle).map((error): string => error.path)).toEqual(
        expect.arrayContaining(['/filters/0/dependsOn', '/filters/1/dependsOn']),
      );

      const missing = structuredClone(queryDashboard) as typeof queryDashboard & {
        filters?: unknown[];
      };
      missing.schemaVersion = '6.5';
      missing.filters = [{ id: 'child', type: 'dimension', dimension: 'city', dependsOn: 'nope' }];
      expect(validate(missing)).toContainEqual(
        expect.objectContaining({ path: '/filters/0/dependsOn' }),
      );
    });

    it('跨作用域与覆盖诊断在多条路径指向同一上游时只报告一次', (): void => {
      const page: Page = {
        schemaVersion: versionPolicy.current,
        id: 'scope',
        dataSources: {},
        sections: [],
        detailViews: [{ id: 'detail', mode: 'query', filters: ['shared'], components: [] }],
        filters: [
          {
            id: 'target',
            type: 'dimension',
            dimension: 'target',
            clearOnChangeOf: ['left', 'right', 'missing'],
          },
          { id: 'left', type: 'dimension', dimension: 'left', dependsOn: 'shared' },
          { id: 'right', type: 'dimension', dimension: 'right', dependsOn: 'shared' },
          { id: 'shared', type: 'dimension', dimension: 'shared', dependsOn: 'toggle' },
          {
            id: 'toggle',
            type: 'boolean',
            overridesFilters: ['target'],
            clearOnChangeOf: ['target'],
          },
        ],
      };
      expect(filterScopeErrors(page).map((error): string => error.path)).toEqual([
        '/filters/0',
        '/filters/4',
      ]);
      expect(filterOverrideErrors(page)).toEqual([
        {
          type: 'SCHEMA_ERROR',
          path: '/filters/4/overridesFilters',
          message: '被覆盖筛选不能依赖覆盖它的布尔筛选，以保留原选择',
        },
      ]);
    });

    it('拒绝未知 defaultLevel', (): void => {
      const page = structuredClone(queryDashboard) as typeof queryDashboard & {
        filters?: unknown[];
      };
      page.schemaVersion = '6.5';
      page.filters = [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'geo',
          hierarchy: [
            { id: 'geo', dimension: 'geo' },
            { id: 'office', dimension: 'office' },
          ],
          defaultLevel: 'missing',
        },
      ];
      expect(validate(page)).toContainEqual(
        expect.objectContaining({ path: '/filters/0/defaultLevel' }),
      );
    });

    it('层级切换器形态只能用于声明了 hierarchy 的维度筛选器', (): void => {
      const page = structuredClone(queryDashboard) as typeof queryDashboard & {
        filters?: unknown[];
      };
      page.schemaVersion = '6.5';
      page.filters = [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'geo',
          hierarchyPicker: 'hidden',
        },
      ];
      expect(validate(page)).toContainEqual(
        expect.objectContaining({ path: '/filters/0/hierarchyPicker' }),
      );
    });

    it('隐藏层级切换器时必须由同页地图承担下钻入口', (): void => {
      const page = structuredClone(queryDashboard) as typeof queryDashboard & {
        filters?: unknown[];
      };
      page.schemaVersion = '6.5';
      page.filters = [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'geo',
          hierarchyPicker: 'hidden',
          hierarchy: [
            { id: 'geo', dimension: 'geo' },
            { id: 'office', dimension: 'office' },
          ],
        },
      ];
      expect(validate(page)).toContainEqual({
        type: 'SCHEMA_ERROR',
        path: '/filters/0/hierarchyPicker',
        message: '隐藏层级切换器要求同页地图通过 hierarchyFilter 承担下钻:region',
      });
    });
  });

  describe('ioc-project-overview 页面文档', (): void => {
    it('通过页面校验', (): void => {
      const document: unknown = JSON.parse(
        readFileSync(
          fileURLToPath(
            new URL(
              '../../../pages/business/dashboard/ioc/project/ioc-project-overview.json',
              import.meta.url,
            ),
          ),
          'utf8',
        ),
      );
      const parsed = parseInternalPage(document);
      expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
      expect(validate(document)).toEqual([]);
    });
  });

  describe('ioc-opportunity-list 页面文档', (): void => {
    it('通过页面校验', (): void => {
      const document: unknown = JSON.parse(
        readFileSync(
          fileURLToPath(
            new URL(
              '../../../pages/business/dashboard/ioc/opportunity/ioc-opportunity-list.json',
              import.meta.url,
            ),
          ),
          'utf8',
        ),
      );
      const parsed = parseInternalPage(document);
      expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
      expect(validate(document)).toEqual([]);
    });
  });
});

describe('filter-text-value', (): void => {
  const parsePage = __m_parsePage_2;
  interface FilterTextDoc {
    schemaVersion: string;
    params?: { query: { times: Array<{ start: string }> }; display?: unknown[] };
    filters: Array<Record<string, unknown>>;
    dataSources: {
      sales: {
        source: {
          initial?: unknown;
          query: { filterBindings?: unknown };
        };
      };
    };
    sections: Array<{
      components: Array<{
        props: {
          asOf: { label?: string; value: unknown };
          subtitle: unknown;
          filterIds?: unknown;
          tags?: unknown[];
        };
      }>;
    }>;
  }
  function document(): FilterTextDoc {
    const raw = structuredClone(dateFilterPage) as unknown as FilterTextDoc;
    raw.schemaVersion = '6.15';
    raw.sections[0].components[0].props.asOf = {
      label: '报告期间',
      value: { filter: 'period-filter', format: 'period' },
    };
    raw.sections[0].components[0].props.subtitle = { filter: 'period-filter', format: 'period' };
    return raw;
  }

  describe('explicit filter text and period contracts', (): void => {
    it('gates the capability at 6.15 and continues reading legacy reports', (): void => {
      expect(parsePage(document()).ok).toBe(true);
      expect(parsePage(dateFilterPage).ok).toBe(true);
      const legacy = parsePage(dateFilterPage);
      if (legacy.ok) {
        expect(legacy.page.schemaVersion).toBe('6.13');
      }
      for (const schemaVersion of ['6.13', '6.14']) {
        const raw = document();
        raw.schemaVersion = schemaVersion;
        const result = parsePage(raw);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.errors.some((error): boolean => error.message.includes('6.15'))).toBe(true);
        }
      }
    });
    it.each([
      { filter: 'missing', format: 'period' },
      { filter: 'period-filter', param: 'period', format: 'period' },
      { filter: 'period-filter', format: 'period-compact' },
      { filter: 'period-filter', rangeSeparator: '～' },
      { filter: 'period-filter', format: 'number-2' },
    ])('rejects broken or ambiguous declarations: %j', (value): void => {
      const raw = document();
      raw.sections[0].components[0].props.asOf.value = value;
      expect(parsePage(raw).ok).toBe(false);
    });
    it('allows period only on time inputs, including immutable time parameters', (): void => {
      const raw = document();
      raw.sections[0].components[0].props.subtitle = { param: 'period', format: 'period' };
      expect(parsePage(raw).ok).toBe(true);
      raw.filters[0] = { id: 'period-filter', type: 'dimension', dimension: 'region' };
      expect(parsePage(raw).ok).toBe(false);
      delete raw.params;
      delete raw.dataSources.sales.source.query.filterBindings;
      delete raw.sections[0].components[0].props.filterIds;
      raw.sections[0].components[0].props.subtitle = { filter: 'period-filter' };
      raw.sections[0].components[0].props.asOf.value = { filter: 'period-filter' };
      expect(parsePage(raw).ok).toBe(true);
    });
    it('materializes supplied parameter seeds while preserving explicit references in the document', (): void => {
      const raw = document();
      raw.sections[0].components[0].props.subtitle = { param: 'period', format: 'period' };
      const filled = resolvePageParams(raw, { period: { start: '2026-02', end: '2026-05' } });
      if (!filled.ok) {
        throw Error(JSON.stringify(filled.issues));
      }
      const header = filled.resolvedPage.sections[0].components[0];
      if (header.type !== 'reportHeader') {
        throw Error('header');
      }
      expect(header.props.asOf?.value).toBe('2026-02 至 2026-05');
      expect(header.props.subtitle).toBe('2026-02 至 2026-05');
      expect(
        (filled.document.sections[0].components[0].props as { asOf: { value: unknown } }).asOf
          .value,
      ).toEqual({ filter: 'period-filter', format: 'period' });
      expect(requiredFixture(raw.params, 'params').query.times[0].start).toBe('2026-01');
    });
    it('keeps DQE and initial business objects outside the text scope', (): void => {
      const raw = document();
      raw.dataSources.sales.source.initial = { rows: [{ filter: 'opaque', format: 'period' }] };
      expect(collectFilterTextValueReferences(raw)).toHaveLength(2);
      const resolved = resolveTextValues(raw, {
        values: new Map(),
        filterValues: new Map([['period-filter', { start: '2026-01', end: '2026-05' }]]),
      }) as FilterTextDoc;
      expect(resolved.dataSources).toBe(raw.dataSources);
      expect(resolved.sections[0].components[0].props.asOf.value).toBe('2026-01 至 2026-05');
    });
    it('keeps filter reference paths aligned when optional parameter array items disappear', (): void => {
      const raw = document();
      requiredFixture(raw.params, 'params').display = [
        { id: 'optional-tag', type: 'string', required: false },
      ];
      raw.sections[0].components[0].props.tags = [
        { param: 'optional-tag' },
        { filter: 'period-filter', format: 'period' },
      ];
      const filled = resolvePageParams(raw);
      if (!filled.ok) {
        throw Error(JSON.stringify(filled.issues));
      }
      const header = filled.resolvedPage.sections[0].components[0];
      if (header.type !== 'reportHeader') {
        throw Error('header');
      }
      expect(header.props.tags).toEqual(['2026-01 至 2026-06']);
    });
    it('adds explicit period binding after extraction without deleting authored static captions', (): void => {
      for (const staticCaption of [false, true]) {
        const raw = structuredClone(dateFilterPage) as unknown as {
          params?: unknown;
          filters?: unknown;
          dataSources: {
            sales: {
              source: {
                query: {
                  filterBindings?: unknown;
                  body: { dsl_list: Array<{ filter: { time: Record<string, unknown> } }> };
                };
              };
            };
          };
          sections: Array<{
            components: Array<{ props: { filterIds?: unknown; asOf?: unknown } }>;
          }>;
        };
        delete raw.params;
        delete raw.filters;
        delete raw.sections[0].components[0].props.filterIds;
        delete raw.dataSources.sales.source.query.filterBindings;
        Object.assign(raw.dataSources.sales.source.query.body.dsl_list[0].filter.time, {
          start: '2026-01',
          end: '2026-06',
        });
        if (staticCaption) {
          raw.sections[0].components[0].props.asOf = { label: '版本', value: '年度初稿' };
        }
        const extracted = extractPageParams(raw, { baseline: 'verified' });
        if (!extracted.ok) {
          throw Error(JSON.stringify(extracted.issues));
        }
        const applied = applyPageParamSelection(
          extracted,
          extracted.candidates.map((candidate): string => candidate.id),
        );
        if (!applied.ok) {
          throw Error(JSON.stringify(applied.issues));
        }
        const props = applied.document.sections[0].components[0].props as {
          asOf: { value: unknown };
          filterIds: string[];
        };
        expect(props.asOf.value).toEqual(
          staticCaption ? '年度初稿' : { filter: props.filterIds[0], format: 'period' },
        );
        expect(raw.filters).toBeUndefined();
      }
    });
  });
});

describe('filter-group', (): void => {
  const parsePage = __m_parsePage_3;
  interface GroupComponent {
    id: string;
    visibleWhen?: unknown;
    props: Record<string, unknown> & {
      components: GroupComponent[];
      options: Array<{ value: string; label: string }>;
    };
  }
  type GroupPage = RawPageFixture<
    Record<string, { source: { query: { filterBindings?: unknown } } }>,
    { id: string; components: GroupComponent[] }
  > & { filters: Array<Record<string, unknown> & { id: string }> };
  const original: GroupPage = JSON.parse(
    readFileSync(
      new URL(
        '../../../pages/capabilities/filters/filters-controls-exclusions-and-visibility.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const copy = (): GroupPage => structuredClone(original);
  const fgsIndex = (id: string): number =>
    original.filters.findIndex((filter): boolean => filter.id === id);
  const sectionIndex = (id: string): number =>
    original.sections.findIndex((section): boolean => section.id === id);
  const fgsSection = (): number => sectionIndex('fgs-controls');
  const viewsSection = (): number => sectionIndex('views');
  const nestedSection = (): number => sectionIndex('nested');
  const channelIdx = (): number => fgsIndex('fgs-channel');
  const cardRegionIdx = (): number => fgsIndex('card-region');

  describe('Dashboard filterGroup', (): void => {
    it('accepts shared query consumers, signed metrics, independent content gates and a nested control', (): void => {
      const parsed = parsePage(original);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect([...filterGroupOptions(parsed.page)]).toEqual(
          expect.arrayContaining([
            ['fgs-channel', ['CN', 'OVERSEAS']],
            ['card-region', ['CN', 'OVERSEAS']],
          ]),
        );
      }
    });
    it('accepts all four migrated chart kinds in existing composite cards', (): void => {
      expect(
        parsePage(
          JSON.parse(
            readFileSync(
              new URL(
                '../../../pages/capabilities/chart/charts-presentation-and-series.json',
                import.meta.url,
              ),
              'utf8',
            ),
          ),
        ).ok,
      ).toBe(true);
    });
    it('permits static or conditional hiding without deleting the filter contract', (): void => {
      const document = copy();
      document.filters[channelIdx()].visible = false;
      expect(parsePage(document).ok).toBe(true);
      delete document.filters[channelIdx()].visible;
      document.filters[channelIdx()].visibleWhen =
        document.sections[fgsSection()].components[0].visibleWhen;
      expect(parsePage(document).ok).toBe(true);
    });
    const cases: Array<[string, (d: typeof original) => void, RegExp]> = [
      [
        'version',
        (d): void => {
          d.schemaVersion = '6.44';
        },
        /由 6.45 引入/,
      ],
      [
        'report',
        (d): void => {
          d.layout = 'report';
        },
        /Dashboard/,
      ],
      [
        'missing declaration',
        (d): void => {
          d.sections[fgsSection()].components[0].props.filterId = 'missing';
        },
        /必须引用/,
      ],
      [
        'duplicate values',
        (d): void => {
          d.sections[fgsSection()].components[0].props.options[1].value = 'CN';
        },
        /不得重复/,
      ],
      [
        'multi default',
        (d): void => {
          d.filters[channelIdx()].default = ['CN', 'OVERSEAS'];
        },
        /default/,
      ],
      [
        'missing default',
        (d): void => {
          delete d.filters[channelIdx()].default;
        },
        /default/,
      ],
      [
        'invalid default',
        (d): void => {
          d.filters[channelIdx()].default = ['missing'];
        },
        /default/,
      ],
      [
        'blank label',
        (d): void => {
          d.sections[fgsSection()].components[0].props.options[0].label = ' ';
        },
        /pattern/,
      ],
      [
        'unused control',
        (d): void => {
          for (const key of ['orders-data', 'revenue-data']) {
            delete d.dataSources[key].source.query.filterBindings;
          }
        },
        /filterBindings/,
      ],
      [
        'duplicate control',
        (d): void => {
          d.sections[fgsSection()].components.push({
            ...structuredClone(d.sections[fgsSection()].components[0]),
            id: 'duplicate',
          });
        },
        /只能声明一个/,
      ],
      [
        'cascade',
        (d): void => {
          d.filters[cardRegionIdx()].dependsOn = 'fgs-channel';
        },
        /级联/,
      ],
      [
        'candidate context',
        (d): void => {
          d.filters[channelIdx()].candidateContext = { filterIds: ['scope'], reconcile: 'clear' };
        },
        /必须引用/,
      ],
      [
        'duplicate header',
        (d): void => {
          d.iocHeader = { identity: { title: '演示' }, filterIds: ['fgs-channel'] };
          d.dashboardToolbar = 'hidden';
        },
        /页头/,
      ],
      [
        'detail placement',
        (d): void => {
          d.detailViews = [
            {
              id: 'detail',
              mode: 'snapshot',
              components: [
                {
                  ...structuredClone(d.sections[fgsSection()].components[0]),
                  id: 'detail-control',
                },
              ],
            },
          ];
        },
        /Dashboard/,
      ],
      [
        'obsolete field',
        (d): void => {
          d.sections[viewsSection()].components[0].props.filter = {
            filterId: 'fgs-channel',
            options: [{ label: '直营', value: 'CN' }],
          };
        },
        /迁移为独立 filterGroup/,
      ],
    ];
    it('accepts optional empty default on fixed-option select filterGroup from 6.155 and keeps queryModes required', (): void => {
      const document = copy();
      document.schemaVersion = '6.155';
      const control = document.sections[fgsSection()].components[0];
      control.props.display = 'select';
      delete document.filters[channelIdx()].default;
      document.filters[channelIdx()].emptyLabel = '请选择渠道';
      const parsed = parsePage(document);
      expect(parsed.ok, JSON.stringify(parsed.ok ? [] : parsed.errors)).toBe(true);
      if (parsed.ok) {
        expect(optionalFilterGroupIds(parsed.page).has('fgs-channel')).toBe(true);
      }

      document.filters[channelIdx()].default = [];
      expect(parsePage(document).ok).toBe(true);

      document.schemaVersion = '6.154';
      const oldParsed = parsePage(document);
      expect(oldParsed.ok).toBe(false);
      if (!oldParsed.ok) {
        expect(oldParsed.errors.some((e): boolean => /6\.155/.test(e.message))).toBe(true);
      }
    });
    it.each(cases)('rejects %s', (_name, change, message): void => {
      const d = copy();
      change(d);
      const parsed = parsePage(d);
      expect(parsed.ok).toBe(false);
      expect(
        parsed.errors.some((e): boolean => message.test(e.message)),
        JSON.stringify(parsed.errors),
      ).toBe(true);
    });
  });

  it('has no legacy declarations left in repository pages and valid fixtures', async (): Promise<void> => {
    const { readdirSync } = await import('node:fs');
    const roots = [
      new URL('../../../pages/', import.meta.url),
      new URL('../fixtures/contract-valid/', import.meta.url),
    ];
    const { obsoleteChartFilterErrors } = await import('../src/filters/filter-group');
    for (const root of roots) {
      for (const file of readdirSync(root).filter((name): boolean => name.endsWith('.json'))) {
        const document: unknown = JSON.parse(readFileSync(new URL(file, root), 'utf8'));
        expect(obsoleteChartFilterErrors(document), file).toEqual([]);
      }
    }
  });

  it('gates newly admitted composite chart children even without a filter control', (): void => {
    const d = copy();
    d.sections = [d.sections[nestedSection()]];
    const card = d.sections[0].components[0];
    card.props.components = [structuredClone(original.sections[viewsSection()].components[0])];
    delete card.props.components[0].visibleWhen;
    d.schemaVersion = '6.44';
    const parsed = parsePage(d);
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.some((e): boolean => e.message.includes('由 6.45 引入'))).toBe(true);
  });

  it('accepts the approved dual-control page and gates both new presentation fields at 6.47', (): void => {
    const d: unknown = JSON.parse(
      readFileSync(
        new URL(
          '../../../pages/capabilities/filters/filters-controls-exclusions-and-visibility.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    expect(parsePage(d).ok).toBe(true);
    for (const props of [{ display: 'select' }, { align: 'right' }]) {
      const old = copy();
      old.schemaVersion = '6.46';
      Object.assign(old.sections[fgsSection()].components[0].props, props);
      const parsed = parsePage(old);
      expect(parsed.ok).toBe(false);
      expect(parsed.errors.some((e): boolean => e.message.includes('由 6.47 引入'))).toBe(true);
    }
  });
});

describe('business-filters', (): void => {
  const parsePage = __m_parsePage_4;
  interface BusinessFilterInput {
    schemaVersion: string;
    filters: Array<Record<string, unknown>>;
  }
  const base = (): BusinessFilterInput => ({
    ...JSON.parse(
      readFileSync(
        'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-overview-demo.json',
        'utf8',
      ),
    ),
    schemaVersion: '6.37',
  });
  const apply = (filter: object): BusinessFilterInput => {
    const page = base();
    page.filters.push({ id: 'business', type: 'dimension', dimension: 'kind', ...filter });
    return page;
  };
  describe('B2 shared business filter declarations', (): void => {
    it('accepts closed single/multiple choices and hint TextValue', (): void => {
      expect(
        parsePage(
          apply({
            selection: { mode: 'single', required: true },
            options: [
              { value: '1', label: '是' },
              { value: '0', label: '否' },
            ],
            default: ['1'],
            hint: { parts: ['期间 ', { filter: 'period', format: 'period' }] },
          }),
        ).ok,
      ).toBe(true);
    });
    it.each([
      { selection: { mode: 'single' }, default: ['1', '0'] },
      { selection: { mode: 'single', required: true }, default: [] },
      { options: [{ value: '1', label: '是', disabled: true }], default: ['1'] },
      {
        options: [
          { value: '1', label: '是' },
          { value: '1', label: '重复' },
        ],
      },
      { options: [{ value: '1', label: '是' }], dependsOn: 'region' },
      { display: 'tabs', selection: { mode: 'multiple' } },
      { selection: { mode: 'multiple', allBehavior: 'unrestricted' } },
      { treeSelection: 'level', display: 'tree' },
      { candidateContext: { filterIds: ['period', 'period'], reconcile: 'clear' } },
      { dependsOn: 'region', candidateContext: { filterIds: ['region'], reconcile: 'clear' } },
      { candidateContext: { filterIds: ['absent'], reconcile: 'intersection' } },
      { clearOnChangeOf: ['business'] },
    ])('rejects incompatible or unsafe declarations %j', (filter): void =>
      expect(parsePage(apply(filter)).ok).toBe(false),
    );
    it('detects cycles through new and old dependency fields', (): void => {
      const page = apply({ candidateContext: { filterIds: ['region'], reconcile: 'clear' } });
      requiredFixture(
        (page.filters as Array<{ id: string; clearOnChangeOf?: string[] }>).find(
          (f): boolean => f.id === 'region',
        ),
        'region',
      ).clearOnChangeOf = ['business'];
      expect(parsePage(page).ok).toBe(false);
    });
    it('registers new capabilities independently of iocHeader', (): void => {
      const page = apply({ options: [{ value: '1', label: '是' }] });
      page.schemaVersion = '6.36';
      expect(parsePage(page).ok).toBe(false);
    });
  });

  it('preserves legacy tabs initialParam arrays while explicit single selection remains strict', (): void => {
    const legacy = {
      id: 'region',
      type: 'dimension' as const,
      dimension: 'region',
      display: 'tabs' as const,
      initialParam: 'regions',
    };
    expect(dimensionSelectionIssue(legacy, ['EU', 'NA'])).toBeUndefined();
    expect(
      dimensionSelectionIssue({ ...legacy, selection: { mode: 'single' } }, ['EU', 'NA']),
    ).toBeDefined();
    expect(
      dimensionSelectionIssue({ ...legacy, initialParam: undefined }, ['EU', 'NA']),
    ).toBeDefined();
  });
});

describe('exclusion-filters', (): void => {
  const parsePage = __m_parsePage_5;
  function page(): Page {
    const parsed = parsePage(
      JSON.parse(
        readFileSync(
          'packages/page/fixtures/contract-valid/filter-exclusion-candidates.json',
          'utf8',
        ),
      ),
    );
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }
  it('derives the policy from exclusive negative bindings, without filter-name conventions', (): void => {
    const document = page();
    expect([...independentExclusionFilterIds(document)]).toEqual(['service']);
    const source = document.dataSources['chart-data'];
    if (source.source.type !== 'query') {
      throw Error('fixture');
    }
    requiredFixture(source.source.query.filterBindings, 'filterBindings').service = {
      target: 'dimension',
      queryField: '云服务',
    };
    expect(independentExclusionFilterIds(document).size).toBe(0);
  });
  it('does not relax a shared filter consumed by an include query', (): void => {
    const document = page();
    const other = structuredClone(document.dataSources['chart-data']);
    if (other.source.type !== 'query') {
      throw Error('fixture');
    }
    requiredFixture(other.source.query.filterBindings, 'filterBindings').service = {
      target: 'dimension',
      queryField: '云服务',
    };
    document.dataSources.include = other;
    expect(independentExclusionFilterIds(document).size).toBe(0);
  });
  it.each(['required', 'hierarchy', 'explicit-clear', 'intersection'])(
    'retains the original rules for %s',
    (kind): void => {
      const document = page();
      const filter = document.filters?.find((item): boolean => item.id === 'service');
      if (filter?.type !== 'dimension') {
        throw Error('fixture');
      }
      if (kind === 'required') {
        filter.selection = { mode: 'multiple', required: true };
      }
      if (kind === 'hierarchy') {
        filter.hierarchy = [{ id: 'node', dimension: 'service' }];
      }
      if (kind === 'explicit-clear') {
        filter.clearOnChangeOf = ['service-scope'];
      }
      if (kind === 'intersection') {
        requiredFixture(filter.candidateContext, 'candidateContext').reconcile = 'intersection';
      }
      expect(independentExclusionFilterIds(document).size).toBe(0);
    },
  );
  it('does not promote 6.124 into the new exclusion semantics on read', (): void => {
    const document = page();
    document.schemaVersion = '6.124';
    expect(independentExclusionFilterIds(document).size).toBe(0);
    expect(canonicalLayoutDocument(document).schemaVersion).toBe('6.124');
  });
});

describe('hierarchy-selection', (): void => {
  const parsePage = __m_parsePage_6;
  it('accepts the literal public declaration and separates row identity from parent matching', (): void => {
    const { document, page, table } = hierarchyFixture();
    expect(document.schemaVersion).toBe('6.70');
    expect(table.props.rowKey).toBe('row-id');
    expect(
      requiredFixture(table.props.rowExpansion?.selection, 'rowExpansion.selection').parentField,
    ).toBe('region-id');
    expect(page.dataSources['office-detail'].fields['region-id']).toBeUndefined();
  });
  interface HierarchyDoc {
    schemaVersion: string;
    filters: Array<{ selection: { mode: string } }>;
    dataSources: Record<
      string,
      {
        fields: Record<string, unknown>;
        source: {
          resultScope?: unknown;
          query: {
            filterBindings: Record<string, unknown>;
            body: { dsl_list: Array<{ order?: unknown }> };
          };
        };
      }
    >;
    sections: Array<{
      components: Array<
        Record<string, unknown> & {
          id?: string;
          type: string;
          props: {
            toolbar: { export: { rowExpansion: { parentFields: string[] } } };
            rowExpansion: {
              selection?: {
                parentLevel: string;
                childLevel: string;
                parentField: string;
                parentLookup?: { bindings: Record<string, unknown> };
              };
              data: { bindings: Record<string, unknown> };
            };
          };
        }
      >;
    }>;
  }
  type HierarchyComponent = HierarchyDoc['sections'][number]['components'][number];

  function mainTable(document: HierarchyDoc): HierarchyComponent {
    return requiredFixture(
      document.sections
        .flatMap((section): HierarchyComponent[] => section.components)
        .find((component): boolean => component.type === 'table'),
      'table',
    );
  }
  function selection(
    document: HierarchyDoc,
  ): NonNullable<HierarchyComponent['props']['rowExpansion']['selection']> {
    return requiredFixture(mainTable(document).props.rowExpansion.selection, 'selection');
  }

  const invalid: Record<string, (d: HierarchyDoc) => void> = {
    version: (d): void => {
      d.schemaVersion = '6.69';
    },
    reversed: (d): void => {
      const s = selection(d);
      s.parentLevel = 'office';
      s.childLevel = 'region-dept';
    },
    multiple: (d): void => {
      d.filters[0].selection.mode = 'multiple';
    },
    missingLevel: (d): void => {
      selection(d).childLevel = 'unknown';
    },
    noLookup: (d): void => {
      delete selection(d).parentLookup;
    },
    parentWindow: (d): void => {
      d.dataSources['region-summary'].source.query.body.dsl_list[0].order = { offset: 0, limit: 2 };
    },
    parentBinding: (d): void => {
      d.dataSources['region-summary'].source.query.filterBindings.region = {
        target: 'dimension',
        levelQueryFields: { 'region-dept': 'h_region', office: 'h_office' },
      };
    },
    numberMatch: (d): void => {
      selection(d).parentField = 'row-id';
    },
    lookupShared: (d): void => {
      d.sections[0].components.push({
        ...mainTable(d),
        id: 'bad',
        data: { main: 'office-region-lookup' },
        props: { columns: [{ field: 'located-region-id' }] },
      } as unknown as HierarchyComponent);
    },
    noSelectedInput: (d): void => {
      mainTable(d).props.rowExpansion.data.bindings['detail-office'] = {
        source: 'filter',
        id: 'year',
      };
    },
    noSelection: (d): void => {
      delete mainTable(d).props.rowExpansion.selection;
    },
    exportFields: (d): void => {
      mainTable(d).props.toolbar.export.rowExpansion.parentFields = ['unknown'];
    },
    duplicateFields: (d): void => {
      mainTable(d).props.toolbar.export.rowExpansion.parentFields = ['region-name', 'region-name'];
    },
    lookupWindow: (d): void => {
      d.dataSources['office-region-lookup'].source.resultScope = undefined;
    },
    lookupRow: (d): void => {
      requiredFixture(selection(d).parentLookup, 'parentLookup').bindings['lookup-office'] = {
        source: 'row',
        field: 'region-id',
      };
    },
    privateShared: (d): void => {
      d.dataSources['region-summary'].source.query.filterBindings['lookup-office'] = {
        target: 'dimension',
        queryField: 'h_office',
      };
    },
  };
  it.each(Object.entries(invalid))(
    'rejects %s with a located diagnostic',
    (_name, mutate): void => {
      const { document } = hierarchyFixture();
      mutate(document as unknown as HierarchyDoc);
      const result = parsePage(document);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.every((e): boolean => e.path.startsWith('/'))).toBe(true);
      }
    },
  );
  it('keeps old row-table capability floors and export rejection', (): void => {
    const { document } = hierarchyFixture();
    document.schemaVersion = '5.4';
    expect(parsePage(document).ok).toBe(false);
  });
});

describe('hierarchy-standard-region', (): void => {
  const parsePage = __m_parsePage_7;
  function document(): Page {
    const parsed = parsePage(authorizationPage);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }

  it('accepts the authorization page with the built-in three-level Region and no empty default', (): void => {
    const page = document();
    const region = requiredFixture(
      page.filters?.find((filter): boolean => filter.id === 'region'),
      'region',
    );
    expect(region).toMatchObject({
      defaultLevel: 'geo',
      hierarchy: [
        { id: 'geo', dimension: 'geo-pc-code' },
        { id: 'region-dept', dimension: 'region-dept-code' },
        { id: 'office', dimension: 'rep-office-code' },
      ],
    });
    expect(region.default).toBeUndefined();
  });

  it.each(['ordinary', 'extra-level', 'wrong-dimension', 'reversed', 'geo-parent'])(
    'retains hierarchy selection restrictions: %s',
    (kind): void => {
      const page = document();
      const region = requiredFixture(
        page.filters?.find((filter): boolean => filter.id === 'region'),
        'region',
      );
      if (region.type !== 'dimension') {
        throw Error('region');
      }
      const table = requiredFixture(
        flattenPageComponents(page).find(
          (component): component is TableComponent => component.type === 'table',
        ),
        'table',
      );
      if (kind === 'ordinary') {
        page.sections.shift();
      }
      if (kind === 'extra-level') {
        requiredFixture(region.hierarchy, 'hierarchy').push({ id: 'extra', dimension: 'extra' });
      }
      if (kind === 'wrong-dimension') {
        requiredFixture(region.hierarchy, 'hierarchy')[0].dimension = 'other';
      }
      if (kind === 'reversed') {
        requiredFixture(region.hierarchy, 'hierarchy').reverse();
      }
      if (kind === 'geo-parent') {
        requiredFixture(table.props.rowExpansion?.selection, 'rowExpansion.selection').parentLevel =
          'geo';
      }
      const result = parsePage(page);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(
          result.errors.some((error): boolean => error.path.endsWith('/selection/filter')),
        ).toBe(true);
      }
    },
  );
});

describe('hierarchy-binding-zero-usage', (): void => {
  /**
   * 「层级维度筛选器不许写恒定 `queryField`」是一次**收紧**(ADR-0084),按
   * ADR-0051 的例外在 6.8 行使:从未被行使的开放面可以按次版本收紧。例外的
   * 第二条判据要求零使用由测试或脚本证明、并随收紧一并落地——本文件是那份证明。
   *
   * 扫描口径按判据一:`pages/` 下的全部存量页面文档,加 `packages/*​/fixtures/`
   * 下的全部校验样例。模板引用与冻结报告指向的已发布修订当前都由这些文档
   * 承载(仓内还没有独立的修订存档),因此同一份扫描即覆盖三者。
   */
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, '../../..');
  const pagesDir = path.join(repoRoot, 'pages');
  const packagesDir = path.join(repoRoot, 'packages');

  function jsonFilesIn(dir: string): string[] {
    if (!existsDir(dir)) {
      return [];
    }
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry): string[] => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return jsonFilesIn(full);
      }
      return entry.isFile() && entry.name.endsWith('.json') ? [full] : [];
    });
  }

  function existsDir(dir: string): boolean {
    try {
      return statSync(dir).isDirectory();
    } catch {
      return false;
    }
  }

  function fixtureFiles(): string[] {
    return readdirSync(packagesDir, { withFileTypes: true })
      .filter((entry): boolean => entry.isDirectory())
      .flatMap((entry): string[] => jsonFilesIn(path.join(packagesDir, entry.name, 'fixtures')));
  }

  type Json = Record<string, unknown>;

  function record(value: unknown): Json | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Json)
      : undefined;
  }

  function isHierarchyConstantDimBinding(
    hierarchical: ReadonlySet<string>,
    filterId: string,
    binding?: Json,
  ): boolean {
    if (!hierarchical.has(filterId) || binding?.target !== 'dimension') {
      return false;
    }
    return Object.hasOwn(binding, 'queryField');
  }

  function hierarchicalFilterId(candidate: unknown): string[] {
    const filter = record(candidate);
    if (filter?.type !== 'dimension' || typeof filter.id !== 'string') {
      return [];
    }
    const hierarchy = filter.hierarchy;
    return Array.isArray(hierarchy) && hierarchy.length > 0 ? [filter.id] : [];
  }

  /** 文档里每一处「层级筛选器被恒定 queryField 绑定」的位置。 */
  function flatBindingsOnHierarchy(document: unknown): string[] {
    const page = record(document);
    if (!page) {
      return [];
    }
    const filters = Array.isArray(page.filters) ? page.filters : [];
    const hierarchical = new Set(filters.flatMap(hierarchicalFilterId));
    if (hierarchical.size === 0) {
      return [];
    }
    return Object.entries(record(page.dataSources) ?? {}).flatMap(
      ([sourceId, candidate]): string[] => {
        const bindings = record(record(record(record(candidate)?.source)?.query)?.filterBindings);
        return Object.entries(bindings ?? {}).flatMap(([filterId, rawBinding]): string[] => {
          const binding = record(rawBinding);
          return isHierarchyConstantDimBinding(hierarchical, filterId, binding)
            ? [`/dataSources/${sourceId}/source/query/filterBindings/${filterId}`]
            : [];
        });
      },
    );
  }

  function flatBindingsInFile(file: string): string[] {
    return flatBindingsOnHierarchy(JSON.parse(readFileSync(file, 'utf8'))).map(
      (pointer): string => `${path.relative(repoRoot, file)}${pointer}`,
    );
  }

  describe('层级筛选绑定收紧：ADR-0051 例外的零使用证明', (): void => {
    const scanned = [...jsonFilesIn(pagesDir), ...fixtureFiles()];

    it('扫描口径覆盖存量页面文档与全部校验样例', (): void => {
      expect(jsonFilesIn(pagesDir).length).toBeGreaterThan(0);
      expect(fixtureFiles().length).toBeGreaterThan(0);
    });

    it('没有任何文档用恒定 queryField 绑定层级维度筛选器', (): void => {
      const used = scanned.flatMap(flatBindingsInFile);
      expect(used).toEqual([]);
    });

    it('扫描口径本身有效：确实找得出这种写法', (): void => {
      expect(
        flatBindingsOnHierarchy({
          filters: [
            {
              id: 'area',
              type: 'dimension',
              dimension: 'code',
              hierarchy: [
                { id: 'province', dimension: 'code' },
                { id: 'city', dimension: 'city_code' },
              ],
            },
          ],
          dataSources: {
            regions: {
              source: {
                type: 'query',
                query: { filterBindings: { area: { target: 'dimension', queryField: 'code' } } },
              },
            },
          },
        }),
      ).toEqual(['/dataSources/regions/source/query/filterBindings/area']);
    });

    it('收紧生效：层级筛选器写恒定 queryField 不再静默通过', (): void => {
      const page = JSON.parse(
        readFileSync(
          path.join(repoRoot, 'packages/page/fixtures/contract-valid/map-page.json'),
          'utf8',
        ),
      ) as Json;
      expect(validate(page)).toEqual([]);
      const source = requiredFixture(
        record(record(record(page.dataSources)?.regions)?.source),
        'regions.source',
      );
      (requiredFixture(record(source.query), 'query').filterBindings as Json).area = {
        target: 'dimension',
        queryField: 'code',
      };
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/regions/source/query/filterBindings/area/queryField',
        }),
      );
    });
  });
});

describe('dimension-selection', (): void => {
  const fixture = __m_fixture_2;
  const parsePage = __m_parsePage_8;
  describe('dimension selection protocol', (): void => {
    it('accepts full page and gates only new declarations', (): void => {
      const result = parsePage(fixture);
      if (!result.ok) {
        throw Error(JSON.stringify(result.errors));
      }
      expect(result.ok).toBe(true);
      expect(parsePage({ ...fixture, schemaVersion: '6.42' }).ok).toBe(false);
    });
    it.each([
      { selection: { mode: 'single' }, default: ['a', 'b'] },
      { display: 'tabs', selection: { mode: 'multiple' } },
      { display: 'select', treeSelection: 'leaf' },
      { searchable: 'yes' },
    ])('rejects %j', (patch): void => {
      const page = structuredClone(fixture);
      Object.assign(page.filters[0], patch);
      expect(parsePage(page).ok).toBe(false);
    });
  });
});

describe('dimension-binding-operator', (): void => {
  const parsePage = __m_parsePage_9;

  interface OperatorLeaf {
    body: unknown;
    filterBindings: Record<string, Record<string, unknown>>;
  }
  type OperatorPage = RawPageFixture<
    Record<
      string,
      { source: { query: OperatorLeaf & { queryModes?: { cases: Record<string, OperatorLeaf> } } } }
    >
  > & { filters: unknown[] };
  const document = (): OperatorPage =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/dimension-binding-operator.json', 'utf8'),
    );
  it('accepts omitted, explicit inclusion, exclusion and hierarchical exclusion without mutating input', (): void => {
    const input = document();
    const saved = structuredClone(input);
    expect(parsePage(input)).toMatchObject({ ok: true });
    expect(input).toEqual(saved);
  });
  it.each(['in', 'notIn', '<>', 'eq', true, null])(
    'rejects unsupported dimension operator %j',
    (operator): void => {
      const input = document();
      input.dataSources.excluded.source.query.filterBindings.area.operator = operator;
      expect(parsePage(input).ok).toBe(false);
    },
  );
  it.each(['=', '!='])(
    'gates explicit %s at 6.114 while historical omission remains valid',
    (operator): void => {
      const input = document();
      input.schemaVersion = '6.113';
      for (const source of Object.values(input.dataSources) as Array<{
        source: { query: { filterBindings: Record<string, Record<string, unknown>> } };
      }>) {
        for (const binding of Object.values(source.source.query.filterBindings)) {
          delete binding.operator;
        }
      }
      expect(parsePage(input).ok).toBe(true);
      input.dataSources.hierarchy.source.query.filterBindings.organization.operator = operator;
      expect(parsePage(input)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining('6.114') }),
        ]),
      });
    },
  );
  it('checks operator in every queryModes case', (): void => {
    const input = document();
    const query = input.dataSources.excluded.source.query;
    input.filters.push({
      id: 'mode',
      type: 'dimension',
      dimension: 'mode',
      default: ['a'],
      options: [
        { label: 'A', value: 'a' },
        { label: 'B', value: 'b' },
      ],
      selection: { mode: 'single', required: true },
    });
    (input.dataSources.excluded.source as { query: unknown }).query = {
      language: 'dqe',
      queryModes: {
        filterId: 'mode',
        cases: {
          a: { body: query.body, filterBindings: query.filterBindings },
          b: structuredClone({ body: query.body, filterBindings: query.filterBindings }),
        },
      },
    };
    expect(parsePage(input).ok).toBe(true);
    requiredFixture(
      input.dataSources.excluded.source.query.queryModes,
      'queryModes',
    ).cases.b.filterBindings.area.operator = '>';
    expect(parsePage(input).ok).toBe(false);
  });
  it('does not expose dimension comparison on other binding targets', (): void => {
    const input: RawPageFixture<{
      offices: { source: { query: { filterBindings: Record<string, unknown> } } };
    }> & { filters: unknown[] } = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/filter-binding-when.json', 'utf8'),
    );
    input.schemaVersion = '6.114';
    input.filters.push({ id: 'active', type: 'boolean', label: '生效' });
    input.dataSources.offices.source.query.filterBindings.active = {
      target: 'boolean',
      queryField: 'flag',
      whenTrue: ['Y'],
      operator: '!=',
    };
    expect(parsePage(input).ok).toBe(false);
  });
  it('gates operators inside timeModes cases as well as ordinary queries', (): void => {
    const input: RawPageFixture<
      Record<
        string,
        {
          source: {
            query: { timeModes: { cases: { month: { filterBindings: Record<string, unknown> } } } };
          };
        }
      >
    > & { filters: unknown[] } = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/time-modes-page.json', 'utf8'),
    );
    input.schemaVersion = '6.114';
    input.filters.push({
      id: 'area',
      type: 'dimension',
      dimension: 'demo_area',
      default: ['北区'],
    });
    const source = input.dataSources[Object.keys(input.dataSources)[0]];
    source.source.query.timeModes.cases.month.filterBindings.area = {
      target: 'dimension',
      queryField: '区域',
      operator: '!=',
    };
    expect(parsePage(input).ok).toBe(true);
    input.schemaVersion = '6.113';
    expect(parsePage(input)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('6.114') }),
      ]),
    });
  });
});

describe('currency-selection', (): void => {
  const parsePage = __m_parsePage_10;

  interface CurrencyField extends Record<string, unknown> {
    byFilter: { cases: Record<string, Record<string, unknown>> };
  }
  type CurrencyPage = RawComponentTuplePage<
    [unknown, unknown, { columns: Array<{ field: CurrencyField }> }, ...unknown[]],
    {
      main: {
        source: {
          query: {
            filterBindings: {
              amount: { metric?: string; metricByFilter: { cases: Record<string, string> } };
            };
          };
        };
        fields: Record<string, Record<string, unknown>>;
        compute: Array<{ fields: string[] }>;
      };
    }
  > & { filters: Array<{ selection: { required: boolean } }> };
  const doc = (): CurrencyPage =>
    JSON.parse(
      readFileSync(
        'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-currency-demo.json',
        'utf8',
      ),
    );
  const load = (): Page => {
    const result = parsePage(doc());
    if (!result.ok) {
      throw Error(JSON.stringify(result.errors));
    }
    return result.page;
  };
  describe('static currency fields and amount rules', (): void => {
    it('validates real declaration and selects coherent leaves and metadata without changing static fields', (): void => {
      const page = load();
      const projection = projectFieldSelections(
        page,
        new Map([['currency', { type: 'dimension', values: ['USD'] }]]),
      );
      const table = projection.sections[0].components[2];
      if (table.type !== 'table') {
        throw Error();
      }
      expect(table.props.columns[1]).toMatchObject({
        field: { field: 'base-usd' },
        title: '预签金额（美元）',
      });
      expect(JSON.stringify(projection.sections)).not.toContain('byFilter');
      expect(page.dataSources).toEqual(projection.dataSources);
      expect([...fieldSelectionVariants(page)]).toHaveLength(2);
      expect((): Page => projectFieldSelections(page, new Map())).toThrow();
      expect(JSON.stringify(projectFieldSelections(page, new Map(), true).sections)).toContain(
        '等待合法币种选择',
      );
    });
    it('preserves explicit business context and avoids repeating adaptive money units', (): void => {
      const page = load();
      const card = page.sections[0].components[0];
      if (card.type !== 'metricCard') {
        throw Error();
      }
      const row = card.props.rows[0];
      row.label = '年累计';
      row.unit = '元';
      row.valueField = {
        byFilter: {
          filterId: 'currency',
          cases: {
            RMB: { data: 'main', field: 'total-cny', format: 'cny-adaptive' },
            USD: { data: 'main', field: 'total-usd', format: 'usd-adaptive' },
          },
        },
      };
      const selected = projectFieldSelections(
        page,
        new Map([['currency', { type: 'dimension', values: ['USD'] }]]),
      );
      const output = selected.sections[0].components[0];
      if (output.type !== 'metricCard') {
        throw Error();
      }
      expect(output.props.rows[0]).toMatchObject({
        label: '年累计',
        unit: '',
        valueField: { field: 'total-usd', format: 'usd-adaptive' },
      });
      expect(output.props.title).toBe(card.props.title);
    });
    it('does not infer new currency or selection capabilities from opaque legacy query values', (): void => {
      const page: RawPageFixture = JSON.parse(
        readFileSync(
          'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-overview-demo.json',
          'utf8',
        ),
      );
      page.schemaVersion = '6.37';
      const query = Object.values(
        page.dataSources as Record<
          string,
          {
            source: {
              type: string;
              query?: { body: { dsl_list: Array<Record<string, unknown>> } };
            };
          }
        >,
      ).find((source): boolean => source.source.type === 'query');
      requiredFixture(query?.source.query, 'query').body.dsl_list[0].opaque = {
        byFilter: '业务值',
        currency: 'USD',
        format: 'usd-adaptive',
      };
      expect(parsePage(page).ok).toBe(true);
    });
    it('ignores opaque business data and streams projections sharing unchanged sources', (): void => {
      const page = load();
      (page.dataSources as Record<string, unknown>).opaque = {
        source: { type: 'inline', rows: [{ byFilter: '业务值' }] },
        fields: {},
      };
      const variants = fieldSelectionVariants(page);
      const first: Page | undefined = variants.next().value;
      expect(requiredFixture(first, 'first page').dataSources).toBe(page.dataSources);
      expect([...variants]).toHaveLength(1);
    });
    it('rejects direct bindings with the wrong static currency format', (): void => {
      const page = doc();
      (page.sections[0].components[2].props.columns[1] as { field: unknown }).field = {
        data: 'main',
        field: 'base-usd',
        format: 'cny-adaptive',
      };
      expect(parsePage(page).ok).toBe(false);
    });
    it.each(['missing', 'extra', 'optional', 'field', 'currency', 'format', 'nested'])(
      'rejects invalid %s branch even when RMB is the default',
      (kind): void => {
        const page = doc();
        const binding = page.sections[0].components[2].props.columns[1].field;
        if (kind === 'missing') {
          delete binding.byFilter.cases.USD;
        }
        if (kind === 'extra') {
          binding.byFilter.cases.BAD = binding.byFilter.cases.USD;
        }
        if (kind === 'optional') {
          page.filters[1].selection.required = false;
        }
        if (kind === 'field') {
          binding.byFilter.cases.USD.field = 'missing';
        }
        if (kind === 'currency') {
          binding.byFilter.cases.USD.field = 'base-cny';
        }
        if (kind === 'format') {
          binding.byFilter.cases.USD.format = 'cny-adaptive';
        }
        if (kind === 'nested') {
          binding.byFilter.cases.USD = binding;
        }
        expect(parsePage(page).ok).toBe(false);
      },
    );
    it('checks simultaneous table-column conflicts in the nondefault USD assignment', (): void => {
      const page = doc();
      page.sections[0].components[2].props.columns[2].field.byFilter.cases.USD.field = 'base-usd';
      expect(parsePage(page).ok).toBe(false);
    });
    it('rejects mixed-currency compute even with equal display units', (): void => {
      const page = doc();
      page.dataSources.main.fields['fee-usd'].unit = '元';
      page.dataSources.main.compute[0].fields[1] = 'fee-usd';
      expect(parsePage(page).ok).toBe(false);
    });
    it('independently gates USD, amount ranges and selections at 6.38', (): void => {
      const page = doc();
      page.schemaVersion = '6.37';
      expect(parsePage(page).ok).toBe(false);
    });
    it('keeps legacy equality while strict amounts and overflow reject; display units multiply once', (): void => {
      const filter = requiredFixture(load().filters, 'filters')[2];
      if (filter.type !== 'numberRange') {
        throw Error();
      }
      expect(numberRangeIssue(filter, { from: 0 })).toBeUndefined();
      expect(numberRangeIssue(filter, { to: 0 })).toBeUndefined();
      for (const value of [
        { from: -1 },
        { from: 1, to: 1 },
        { from: Infinity },
        { from: NaN },
        { from: 2, to: 1 },
      ]) {
        expect(numberRangeIssue(filter, value)).toBeTruthy();
      }
      expect(
        numberRangeIssue({ ...filter, constraints: undefined }, { from: 1, to: 1 }),
      ).toBeTruthy();
      expect(
        numberRangeIssue({ id: 'old', type: 'numberRange' }, { from: 1, to: 1 }),
      ).toBeUndefined();
      expect(rangeInBaseUnits(filter, { from: 100 }, 10000)).toEqual({ from: 1000000 });
      expect((): NumberRangeValue => rangeInBaseUnits(filter, { from: 1e308 }, 10000)).toThrow();
      const source = load().dataSources.main;
      if (source.source.type !== 'query') {
        throw Error();
      }
      expect(queryFilterIds(source.source.query)).toEqual(['period', 'amount', 'currency']);
    });
    it('preserves explicit business context and avoids repeating adaptive money units', (): void => {
      const page = load();
      const card = page.sections[0].components[0];
      if (card.type !== 'metricCard') {
        throw Error();
      }
      const row = card.props.rows[0];
      row.label = '年累计';
      row.unit = '元';
      row.valueField = {
        byFilter: {
          filterId: 'currency',
          cases: {
            RMB: { data: 'main', field: 'total-cny', format: 'cny-adaptive' },
            USD: { data: 'main', field: 'total-usd', format: 'usd-adaptive' },
          },
        },
      };
      const selected = projectFieldSelections(
        page,
        new Map([['currency', { type: 'dimension', values: ['USD'] }]]),
      );
      const output = selected.sections[0].components[0];
      if (output.type !== 'metricCard') {
        throw Error();
      }
      expect(output.props.rows[0]).toMatchObject({
        label: '年累计',
        unit: '',
        valueField: { field: 'total-usd', format: 'usd-adaptive' },
      });
      expect(output.props.title).toBe(card.props.title);
    });
    it('does not infer new currency or selection capabilities from opaque legacy query values', (): void => {
      const page: RawPageFixture = JSON.parse(
        readFileSync(
          'packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-overview-demo.json',
          'utf8',
        ),
      );
      page.schemaVersion = '6.37';
      const query = Object.values(
        page.dataSources as Record<
          string,
          {
            source: {
              type: string;
              query?: { body: { dsl_list: Array<Record<string, unknown>> } };
            };
          }
        >,
      ).find((source): boolean => source.source.type === 'query');
      requiredFixture(query?.source.query, 'query').body.dsl_list[0].opaque = {
        byFilter: '业务值',
        currency: 'USD',
        format: 'usd-adaptive',
      };
      expect(parsePage(page).ok).toBe(true);
    });
    it('ignores opaque business data and streams projections sharing unchanged sources', (): void => {
      const page = load();
      (page.dataSources as Record<string, unknown>).opaque = {
        source: { type: 'inline', rows: [{ byFilter: '业务值' }] },
        fields: {},
      };
      const variants = fieldSelectionVariants(page);
      const first: Page | undefined = variants.next().value;
      expect(requiredFixture(first, 'first page').dataSources).toBe(page.dataSources);
      expect([...variants]).toHaveLength(1);
    });
    it('rejects direct bindings with the wrong static currency format', (): void => {
      const page = doc();
      (page.sections[0].components[2].props.columns[1] as { field: unknown }).field = {
        data: 'main',
        field: 'base-usd',
        format: 'cny-adaptive',
      };
      expect(parsePage(page).ok).toBe(false);
    });
    it.each(['missing', 'wrong', 'both'])('rejects %s metric selection contracts', (kind): void => {
      const page = doc();
      const binding = page.dataSources.main.source.query.filterBindings.amount;
      if (kind === 'missing') {
        delete binding.metricByFilter.cases.USD;
      }
      if (kind === 'wrong') {
        binding.metricByFilter.cases.USD = 'ioc_amount_base_cny';
      }
      if (kind === 'both') {
        binding.metric = 'ioc_amount_base_cny';
      }
      expect(parsePage(page).ok).toBe(false);
    });
  });
});

describe('composite-filter-toolbar', (): void => {
  const parsePage = __m_parsePage_11;
  it('accepts the real toolbar page and rejects its declaration before the capability version', (): void => {
    const page: RawComponentPage<{ filterLayout?: unknown }> = JSON.parse(
      readFileSync(
        'packages/page/fixtures/contract-valid/filter-group-parallel-selects.json',
        'utf8',
      ),
    );
    expect(parsePage(page).ok).toBe(true);
    expect(parsePage({ ...page, schemaVersion: '6.62' }).ok).toBe(false);
    page.sections[0].components[0].props.filterLayout = 'implicit';
    expect(parsePage(page).ok).toBe(false);
  });
});

describe('source-candidates', (): void => {
  const parsePage = __m_parsePage_12;
  const original: SourceCandidatesDoc = JSON.parse(
    readFileSync(
      new URL('../fixtures/contract-valid/filter-source-candidates.json', import.meta.url),
      'utf8',
    ),
  );
  it('accepts source-backed inline trees and a paginated query output without duplicate header controls', (): void => {
    const result = parsePage(original);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });
  interface SourceCandidatesDoc {
    schemaVersion: string;
    filters: Array<Record<string, unknown> & { candidates?: Record<string, unknown> }>;
    dataSources: Record<string, { source: { query: { filterBindings: Record<string, unknown> } } }>;
  }
  it.each<readonly [string, (page: SourceCandidatesDoc) => void, RegExp]>([
    [
      'old version',
      (page): void => {
        page.schemaVersion = '6.89';
      },
      /6.90/,
    ],
    [
      'unknown source',
      (page): void => {
        requiredFixture(page.filters[0].candidates, 'candidates').dataSource = 'missing';
      },
      /已声明/,
    ],
    [
      'unknown output',
      (page): void => {
        requiredFixture(page.filters[0].candidates, 'candidates').valueField = 'missing';
      },
      /标量输出/,
    ],
    [
      'missing parent',
      (page): void => {
        delete requiredFixture(page.filters[0].candidates, 'candidates').parentField;
      },
      /父节点字段/,
    ],
    [
      'descendant expansion',
      (page): void => {
        page.filters[0].treeSelection = 'descendants';
      },
      /independent/,
    ],
    [
      'fixed options conflict',
      (page): void => {
        page.filters[0].options = [{ value: 'north', label: '北区' }];
      },
      /固定选项/,
    ],
    [
      'self predicate',
      (page): void => {
        page.dataSources['channel-options'].source.query.filterBindings = {
          channel: { target: 'dimension', queryField: 'code' },
        };
      },
      /自身筛选/,
    ],
    [
      'undeclared dependency',
      (page): void => {
        page.dataSources['channel-options'].source.query.filterBindings = {
          organization: { target: 'dimension', queryField: 'code' },
        };
      },
      /candidateContext/,
    ],
    [
      'control missing source',
      (page): void => {
        delete page.filters[0].candidates;
      },
      /声明 candidates/,
    ],
  ])('rejects %s with a located diagnostic', (_name, change, expected): void => {
    const page = structuredClone(original);
    change(page);
    const result = parsePage(page);
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((error): boolean => expected.test(error.message)),
      JSON.stringify(result.errors),
    ).toBe(true);
  });
  it('accepts explicit candidate source dependencies and forbids cycles across candidates', (): void => {
    const page = structuredClone(original);
    page.dataSources['channel-options'].source.query.filterBindings = {
      organization: { target: 'dimension', queryField: 'code' },
    };
    page.filters[1].candidateContext = { filterIds: ['organization'], reconcile: 'intersection' };
    expect(parsePage(page).errors).toEqual([]);
    page.filters[0].candidateContext = { filterIds: ['channel'], reconcile: 'clear' };
    expect(parsePage(page).ok).toBe(false);
  });
});
