import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RawComponentPage, RawPageFixture } from './fixtures/raw-page';
import type { TypedError } from '../src/errors';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';
import { parsePage, normalizePageDocument } from '../src/validate';
import { collectFilterTextValueReferences } from '../src/filters/filter-text-value';
import {
  requiredMinorVersion,
  capabilityFloorErrors,
  versionPolicy,
  versionErrors,
} from '../src/version';
import { documentUsesRuntimeBackToolbar } from '../src/page';
import { upgradePageDocument } from '../src/upgrade/upgrade-document';
import {
  resolveHeaderBinding,
  usesIocRegion,
  iocHeaderDeclaration,
} from '../src/ioc/header-binding';
import { compilePresentation } from '../../engine/runtime/src/presentation';
import {
  resolvePageHeader,
  pageFiltersReadOnly,
} from '../../engine/runtime-ui/src/ioc-header/page-header';
import { compatibilityHeaderSection } from '../../engine/runtime-ui/src/ioc-header/render-plan';
import { visibleSections } from '../../engine/runtime-ui/src/section-navigation';
import { iocOfficeNavigation, standardIocRegionFilter } from '../src/ioc/ioc-header-controls';
import { declaredNavigationTargets } from '../src/components/navigate';
import { resolvedIocHeader } from '../../engine/runtime-ui/src/ioc-header/model';
import { isUnrestrictedIocRegion as isUnrestrictedFromOverrides } from '../src/filters/filter-overrides';
import {
  findIocRegionFilter,
  hasIocRegionHeaderFilter,
  IOC_GLOBAL_REGION_VALUE,
  IOC_KEY_OFFICE_DIMENSION,
  IOC_OFFICE_URL_PARAM,
  IOC_OPERATION_MAP_REGION_DIMENSIONS,
  IOC_REGION_DEPT_URL_PARAM,
  IOC_REGION_FILTER_ID,
  IOC_REGION_LEGACY_LEVEL_PARAM,
  IOC_REGION_LEVEL_URL_KEYS,
  IOC_REGION_LEVELS,
  isIocGlobalRegionValue,
  isIocOfficeLevel,
  isIocOperationMapRegionRequest,
  isIocOrganizationLevel,
  isIocRegionDeptLevel,
  isIocRegionFilterId,
  isIocRegionMapHierarchyFilter,
  isUnrestrictedIocRegion,
  type Page,
} from '../src/internal';
import regionPage from '../fixtures/contract-valid/ioc-region-url-demo.json';
import { parsePage as __m_parsePage_2 } from '../src';
import { filterURLKeys } from '../src/filters/filter-url';
import { requiredFixture } from './fixtures/required-fixture';

describe('ioc-header', (): void => {
  type HeaderPage = RawPageFixture<Record<string, unknown>, { components: unknown[] }> & {
    params?: { display: Array<{ id: string; type: string; required: boolean }> };
    iocHeader: { filterIds?: string[]; identity?: { title: unknown } };
    filters: Array<{ visible?: boolean }>;
  };
  const load = (name: string): HeaderPage =>
    JSON.parse(
      readFileSync(
        requiredFixture(
          pageFilesById(
            fileURLToPath(new URL('../fixtures/compat/ioc-header-scenarios', import.meta.url)),
          ).get(`ioc-header-${name}-demo`),
          'iocHeader',
        ),
        'utf8',
      ),
    );
  describe('IOC root header contract from acceptance pages', (): void => {
    for (const name of ['overview', 'dense-filter', 'detail', 'month-set']) {
      it(`consumes ${name} and preserves the declaration on normalize`, (): void => {
        const doc = load(name);
        expect(parsePage(doc)).toMatchObject({ ok: true });
        expect(normalizePageDocument(doc)).toMatchObject({
          ok: true,
          document: { ...doc, schemaVersion: '6.119' },
        });
      });
    }
    it('gates the new root capability and every header text path', (): void => {
      const doc = load('overview');
      expect(requiredMinorVersion(doc)).toBe(37);
      doc.schemaVersion = '6.31';
      expect(capabilityFloorErrors(doc)).not.toEqual([]);
      expect(
        versionErrors(load('overview'), { ...versionPolicy, minor: 31, current: '6.31' }),
      ).not.toEqual([]);
      expect(
        collectFilterTextValueReferences(doc).some(
          (item): boolean => item.path === '/iocHeader/identity/facts/0/value',
        ),
      ).toBe(true);
    });
    it('drops missing optional identity units and retains an explicit unnamed title', (): void => {
      const doc = load('detail');
      requiredFixture(doc.params, 'params').display = requiredFixture(
        doc.params,
        'params',
      ).display.filter((p: { id: string }): boolean => p.id !== 'project-name');
      requiredFixture(doc.params, 'params').display.push({
        id: 'optional-title',
        type: 'string',
        required: false,
      });
      requiredFixture(doc.iocHeader.identity, 'identity').title = { param: 'optional-title' };
      const result = parsePage(doc);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.page.iocHeader?.identity?.title).toBe('未命名');
      expect(result.page.iocHeader?.identity?.tags).toHaveLength(1);
      expect(result.page.iocHeader?.identity?.facts).toHaveLength(1);
    });
    it('rejects toolbar conflicts, hidden/unknown/duplicate filter ownership and duplicate page identity', (): void => {
      interface HeaderMutationDoc {
        dashboardToolbar?: string;
        iocHeader: { filterIds?: string[] };
        filters: Array<{ visible?: boolean }>;
        sections: Array<{ components: unknown[] }>;
      }
      const mutations: Array<(d: HeaderMutationDoc) => void> = [
        (d): string => (d.dashboardToolbar = 'visible'),
        (d): void => {
          d.iocHeader = {};
        },
        (d): number => requiredFixture(d.iocHeader.filterIds, 'filterIds').push('missing'),
        (d): number => requiredFixture(d.iocHeader.filterIds, 'filterIds').push('region'),
        (d): boolean => (d.filters[1].visible = false),
        (d): number =>
          d.sections[0].components.unshift({
            id: 'old-header',
            type: 'reportHeader',
            layout: { span: 12 },
            props: { title: '旧页头' },
          }),
      ];
      for (const mutate of mutations) {
        const doc = load('overview');
        mutate(doc);
        expect(parsePage(doc).ok).toBe(false);
      }
    });
    it('allows report period placement only when owned by IOC and preserves chapter headers', (): void => {
      const doc = load('overview');
      doc.layout = 'report';
      expect(parsePage(doc).ok).toBe(true);
      delete (doc as Partial<HeaderPage>).iocHeader;
      expect(parsePage(doc).ok).toBe(false);
      const no = load('month-set');
      expect(no.iocHeader.identity).toBeUndefined();
      expect(documentUsesRuntimeBackToolbar(load('detail'))).toBe(true);
    });
  });

  describe('IOC Region has exactly one legal control shape', (): void => {
    type RegionPage = RawComponentPage<
      { filterIds: string[] },
      { offices: { source: { query: { filterBindings: Record<string, unknown> } } } }
    > & {
      filters: [RegionDoc & Record<string, unknown>, ...unknown[]];
    };
    const page = (): RegionPage =>
      JSON.parse(
        readFileSync('packages/page/fixtures/contract-valid/key-office-filter-demo.json', 'utf8'),
      );
    interface RegionDoc {
      hierarchy?: unknown;
      display?: string;
      selection: { mode: string };
      hierarchyPicker?: string;
      treeSelection?: string;
      searchable?: boolean;
    }
    it.each<readonly [string, (region: RegionDoc) => void]>([
      [
        'flat',
        (region): void => {
          delete region.hierarchy;
        },
      ],
      ['select', (region): string => (region.display = 'select')],
      ['tabs', (region): string => (region.display = 'tabs')],
      ['multiple', (region): string => (region.selection.mode = 'multiple')],
      ['external levels', (region): string => (region.hierarchyPicker = 'tabs')],
      ['hidden levels', (region): string => (region.hierarchyPicker = 'hidden')],
      ['independent tree', (region): string => (region.treeSelection = 'independent')],
      ['no search', (region): boolean => (region.searchable = false)],
    ])('rejects IOC Region %s', (_name, mutate): void => {
      const raw = page();
      mutate(raw.filters[0]);
      expect(parsePage(raw).ok).toBe(false);
    });
    it('rejects a Region outside IOC Header ownership', (): void => {
      const raw = page();
      raw.sections[0].components[0].props.filterIds =
        raw.sections[0].components[0].props.filterIds.filter((id: string): boolean => id !== 'region');
      expect(parsePage(raw).ok).toBe(false);
    });
    it('rejects splitting an IOC Region level into another header control', (): void => {
      const raw = page();
      raw.filters.push({
        id: 'rep-office',
        type: 'dimension',
        dimension: 'demo_office',
        label: '代表处',
      });
      raw.sections[0].components[0].props.filterIds.push('rep-office');
      expect(parsePage(raw).ok).toBe(false);
    });
    it('rejects moving a split organization filter into IOC content', (): void => {
      const raw = page();
      raw.filters.push({
        id: 'rep-office',
        type: 'dimension',
        dimension: 'demo_office',
        label: '代表处',
      });
      expect(parsePage(raw).ok).toBe(false);
    });
    it('preserves hidden query parameters used by hierarchy lookups', (): void => {
      const raw = page();
      raw.filters.push({
        id: 'lookup-office',
        type: 'dimension',
        dimension: 'demo_office',
        visible: false,
      });
      expect(parsePage(raw).ok).toBe(true);
    });
    it('keeps ordinary multi-select dimensions legal outside the IOC contract', (): void => {
      const raw = page();
      raw.sections[0].components.shift();
      raw.filters[0].selection.mode = 'multiple';
      expect(parsePage(raw).ok).toBe(true);
    });
    it('keeps ordinary flat dimensions legal outside the IOC contract', (): void => {
      const raw = page();
      raw.sections[0].components.shift();
      (raw.filters as unknown[])[0] = {
        id: 'region',
        type: 'dimension',
        dimension: 'demo_region',
        label: '普通维度',
      };
      raw.dataSources.offices.source.query.filterBindings.region = {
        target: 'dimension',
        queryField: 'demo_region',
      };
      expect(parsePage(raw).ok).toBe(true);
    });
    it('keeps legacy compat ioc-legacy-key-office and dashboard-period-filter readable at schema level', (): void => {
      for (const rel of ['ioc-legacy-key-office.json', 'dashboard-period-filter.json']) {
        const doc: unknown = JSON.parse(
          readFileSync(new URL(`../fixtures/compat/${rel}`, import.meta.url), 'utf8'),
        );
        expect(parsePage(doc).ok).toBe(true);
      }
    });
  });
});

describe('ioc-header-component', (): void => {
  type PlacementPage = RawPageFixture<
    Record<string, unknown>,
    {
      visibleWhen?: unknown;
      components: Array<{
        id: string;
        layout: { span: number };
        props: { identity?: { title: unknown }; readOnly?: boolean; filterIds?: string[] };
      }>;
    }
  >;
  const load = (id = 'placement'): PlacementPage =>
    JSON.parse(
      readFileSync(`packages/page/fixtures/contract-valid/ioc-header-section-${id}.json`, 'utf8'),
    );
  function page(document = load()): Page {
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }
  function errors(document: unknown): TypedError[] {
    const parsed = parsePage(document);
    return parsed.ok ? [] : parsed.errors;
  }

  describe('section IOC Header contract and page semantics', (): void => {
    it('retains normal component structure and source document without synthesizing a second Header', (): void => {
      const doc = load();
      const before = JSON.stringify(doc);
      const parsed = page(doc);
      expect(resolveHeaderBinding(parsed)).toMatchObject({
        source: 'component',
        path: '/sections/0/components/0/props',
      });
      expect(compatibilityHeaderSection(parsed)).toBeUndefined();
      expect(normalizePageDocument(doc).ok).toBe(true);
      expect(JSON.stringify(doc)).toBe(before);
      expect(documentUsesRuntimeBackToolbar(doc)).toBe(true);
    });
    it('keeps Header full width in a weighted section and still constrains ordinary component spans', (): void => {
      const document = load();
      expect(parsePage(document).ok).toBe(true);
      document.sections[0].components[1].layout.span = 4;
      expect(errors(document)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/1/layout/span' }),
      );
    });
    it.each(['6.80', '6.36', '5.0', '5.4'])('rejects hand-written new syntax in %s', (version): void => {
      const doc = load();
      doc.schemaVersion = version;
      expect(capabilityFloorErrors(doc)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0' }),
      );
      expect(parsePage(doc).ok).toBe(false);
    });
    it('rejects nonfirst, duplicate, partial-width, background, empty and mixed declarations', (): void => {
      const wrong = load();
      wrong.sections[0].components.reverse();
      expect(errors(wrong)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/1' }),
      );
      const duplicate = load();
      duplicate.sections[1].components.push({
        ...duplicate.sections[0].components[0],
        id: 'second-header',
      });
      expect(errors(duplicate).some((error): boolean => error.message.includes('最多'))).toBe(true);
      const partial = load();
      partial.sections[0].components[0].layout.span = 6;
      expect(errors(partial).some((error): boolean => error.path.endsWith('/layout'))).toBe(true);
      const mixed = load();
      mixed.dashboardToolbar = 'hidden';
      expect(errors(mixed).some((error): boolean => error.message.includes('混写'))).toBe(true);
      const empty = load();
      empty.sections[0].components[0].props = {};
      expect(errors(empty)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/props' }),
      );
    });
    it('preserves ownership, IOC mode and readonly while parent condition hides Header', (): void => {
      const doc = load();
      doc.sections[0].components[0].props.readOnly = true;
      const parsed = page(doc);
      const filters = new Map([['show-header', { type: 'boolean' as const, value: false }]]);
      const presentation = compilePresentation(parsed).evaluate({ filters });
      expect(presentation.sections.map((section): string => section.id)).toEqual(['persistent']);
      expect(usesIocRegion(parsed)).toBe(true);
      expect(pageFiltersReadOnly(parsed)).toBe(true);
      expect(
        resolvePageHeader(parsed, presentation.filters).content.map((filter): string => filter.id),
      ).not.toContain('team');
    });
    it('lets a grouped Header disappear without deleting the page navigation or declared state', (): void => {
      const parsed = page(load('groups'));
      expect(visibleSections(parsed, 'details').map((section): string => section.id)).toEqual([
        'persistent',
      ]);
      expect(usesIocRegion(parsed)).toBe(true);
      expect(documentUsesRuntimeBackToolbar(parsed)).toBe(true);
    });
    it('resolves an optional title at the component path', (): void => {
      const doc = load();
      doc.params = { display: [{ id: 'title', type: 'string', required: false }] };
      requiredFixture(doc.sections[0].components[0].props.identity, 'identity').title = {
        param: 'title',
      };
      const component = page(doc).sections[0].components[0];
      expect(component.type === 'iocHeader' && component.props.identity?.title).toBe('未命名');
    });
    it('does not generate a new-version default Header, while old defaults remain readable', (): void => {
      const doc = load();
      doc.sections[0].components.shift();
      expect(resolvePageHeader(page(doc), []).model).toBeUndefined();
      expect(documentUsesRuntimeBackToolbar(doc)).toBe(false);
      doc.schemaVersion = '6.80';
      const old = page(doc);
      expect(resolvePageHeader(old, []).model?.legacyBack).toBe(true);
      expect(usesIocRegion(old)).toBe(false);
      expect(compatibilityHeaderSection(old)).toBeDefined();
      expect(compatibilityHeaderSection(old, true)).toBeUndefined();
    });
    it('migrates root IOC into a stable always-visible section with idempotence and no input mutation', (): void => {
      const doc = load();
      const header = requiredFixture(doc.sections[0].components.shift(), 'header');
      doc.schemaVersion = '6.80';
      doc.iocHeader = header.props;
      const before = JSON.stringify(doc);
      const upgraded = upgradePageDocument(doc);
      expect(upgraded.ok).toBe(true);
      if (!upgraded.ok) {
        return;
      }
      expect(upgraded.document.iocHeader).toBeUndefined();
      expect(upgraded.document.sections[0].visibleWhen).toBeUndefined();
      expect(upgraded.document.sections[1].visibleWhen).toEqual(doc.sections[0].visibleWhen);
      expect(upgradePageDocument(upgraded.document)).toMatchObject({ ok: true, changed: false });
      expect(JSON.stringify(doc)).toBe(before);
      expect(compatibilityHeaderSection(page(doc), true)).toBeDefined();
    });
    it('blocks legacy toolbars instead of silently enabling IOC Region or adding export content', (): void => {
      const doc = load();
      doc.sections[0].components.shift();
      doc.schemaVersion = '6.80';
      doc.dashboardToolbar = 'visible';
      expect(usesIocRegion(page(doc))).toBe(false);
      expect(upgradePageDocument(doc)).toMatchObject({
        ok: false,
        errors: [{ path: '/dashboardToolbar' }],
      });
    });
    it('validates Report period ownership through component props', (): void => {
      const doc = load();
      doc.layout = 'report';
      doc.filters = [
        {
          id: 'period',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          required: true,
          default: { mode: 'month' },
        },
      ];
      delete doc.sections[0].visibleWhen;
      doc.sections[0].components[0].props = { identity: { title: '期间' }, filterIds: ['period'] };
      expect(parsePage(doc).ok).toBe(true);
    });
  });
});

describe('ioc-header-controls', (): void => {
  interface HeaderControlsDoc {
    schemaVersion: string;
    dataSources: { scope: { source: { query: { filterBindings: Record<string, unknown> } } } };
    filters: Array<{ visible?: boolean } | ReturnType<typeof standardIocRegionFilter>>;
    sections: Array<{
      components: [
        {
          props: {
            filterIds?: string[];
            components: Array<{ id: string; type: string; props: { filterId?: string } }>;
          };
        },
        { props: { columns: Array<{ selection: { writes: { region: { level?: string } } } }> } },
        ...unknown[],
      ];
    }>;
  }
  const sample = (): HeaderControlsDoc =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-header-controls.json', 'utf8'),
    );
  describe('IOC Header controls', (): void => {
    it('retains office navigation when validating or writing a parsed page', (): void => {
      const source: { filters: unknown[] } = JSON.parse(
        readFileSync(
          'packages/page/fixtures/contract-valid/ioc-office-drill-overview.json',
          'utf8',
        ),
      );
      const first = parsePage(source);
      if (!first.ok) {
        throw new Error(JSON.stringify(first.errors));
      }
      const again = parsePage(first.page);
      if (!again.ok) {
        throw new Error(JSON.stringify(again.errors));
      }
      expect(iocOfficeNavigation(iocHeaderDeclaration(again.page))?.href).toBe(
        '/pages/ioc-office-drill-detail',
      );
      const normalized = normalizePageDocument(first.page);
      if (!normalized.ok) {
        throw new Error(JSON.stringify(normalized.errors));
      }
      expect(normalized.document.filters).toEqual(source.filters);
      source.filters.push(standardIocRegionFilter());
      expect(parsePage(source).ok).toBe(false);
    });
    it('expands one Region for every consumer without mutating or rewriting compact source', (): void => {
      const source = sample();
      const before = JSON.stringify(source);
      const result = parsePage(source);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.page.filters?.find((filter): boolean => filter.id === 'region')).toEqual(
        standardIocRegionFilter(),
      );
      expect(iocHeaderDeclaration(result.page)?.filterIds).toEqual(['stat-year', 'region']);
      expect(result.page.dataSources).toEqual(source.dataSources);
      expect(JSON.stringify(source)).toBe(before);
      expect(parsePage(result.page).ok).toBe(true);
      const normalized = normalizePageDocument(source);
      expect(normalized.ok).toBe(true);
      if (!normalized.ok) {
        return;
      }
      expect(normalized.document.filters).toEqual(source.filters);
      expect(normalized.document.sections[0].components[0]).toEqual(
        source.sections[0].components[0],
      );
    });
    it('keeps legacy controls, defaults and query bindings readable', (): void => {
      const source = sample();
      const header = source.sections[0].components[0].props;
      delete (header as { components?: unknown }).components;
      header.filterIds = ['stat-year', 'region'];
      source.filters.push(standardIocRegionFilter());
      source.schemaVersion = '6.88';
      for (const column of source.sections[0].components[1].props.columns) {
        delete column.selection.writes.region.level;
      }
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(parsed.page.filters).toEqual(source.filters);
      expect(parsed.page.dataSources).toEqual(source.dataSources);
    });
    it('points unknown filter references at the authored child', (): void => {
      const source = sample();
      source.sections[0].components[0].props.components[0].props.filterId = 'missing';
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) {
        return;
      }
      expect(parsed.errors).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/props/components/0' }),
      );
    });
    it('does not create Region for a header containing only ordinary filters', (): void => {
      const source = sample();
      source.sections[0].components[0].props.components.pop();
      delete source.dataSources.scope.source.query.filterBindings.region;
      source.sections[0].components.splice(1, 1);
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(parsed.page.filters?.some((filter): boolean => filter.id === 'region')).toBe(false);
    });
    it.each<readonly [string, (d: HeaderControlsDoc) => void]>([
      ['mixed lists', (d): string[] => (d.sections[0].components[0].props.filterIds = ['stat-year'])],
      [
        'duplicate Region definition',
        (d): number => d.filters.push(standardIocRegionFilter()),
      ],
      [
        'duplicate public Region',
        (d): number =>
          d.sections[0].components[0].props.components.push({
            id: 'another-region',
            type: 'regionFilter',
            props: {},
          }),
      ],
      [
        'duplicate component id',
        (d): string => (d.sections[0].components[0].props.components[1].id = 'results'),
      ],
      [
        'unknown filter',
        (d): string => (d.sections[0].components[0].props.components[0].props.filterId = 'missing'),
      ],
      ['hidden filter', (d): boolean => (d.filters[0].visible = false)],
      [
        'unknown child type',
        (d): string => (d.sections[0].components[0].props.components[1].type = 'table'),
      ],
      ['old version', (d): string => (d.schemaVersion = '6.90')],
    ])('rejects %s', (_name, change): void => {
      const source = sample();
      change(source);
      expect(parsePage(source).ok).toBe(false);
    });

    it('expands standard periodFilter and keyOfficeFilter controls in 6.148 without mutating compact source and enforces conflicts/floor', (): void => {
      const doc = {
        schemaVersion: '6.148',
        id: 'ioc-standard-controls',
        layout: 'dashboard',
        meta: { title: '标准页头控件' },
        dataSources: {
          ds: {
            fields: { amount: { type: 'number', role: 'measure', label: '金额' } },
            source: { type: 'inline', rows: [{ amount: 42 }] },
          },
        },
        sections: [
          {
            id: 's1',
            components: [
              {
                id: 'hdr',
                type: 'iocHeader',
                layout: { span: 12 },
                props: {
                  identity: { title: '标准页头控件' },
                  components: [
                    { id: 'c-key', type: 'keyOfficeFilter', props: { label: '重点国代' } },
                    {
                      id: 'c-period',
                      type: 'periodFilter',
                      props: {
                        precision: 'date',
                        default: { mode: 'month', finalizationName: '行权规范' },
                      },
                    },
                    {
                      id: 'c-region',
                      type: 'regionFilter',
                      props: { officeNavigate: { href: '/pages/office-detail' } },
                    },
                  ],
                },
              },
              {
                id: 'tbl',
                type: 'table',
                layout: { span: 12 },
                data: { main: 'ds' },
                props: { title: '数据', columns: [{ field: 'amount', title: '金额' }] },
              },
            ],
          },
        ],
      };
      const before = JSON.stringify(doc);
      const parsed = parsePage(doc);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(JSON.stringify(doc)).toBe(before);
      expect(parsed.page.filters?.find((f): boolean => f.id === 'mtime')).toMatchObject({
        type: 'timeRange',
        display: 'period',
        precision: 'date',
        required: true,
        default: { mode: 'month', finalizationName: '行权规范' },
      });
      expect(parsed.page.filters?.find((f): boolean => f.id === 'key-national-only')).toMatchObject({
        type: 'boolean',
        label: '重点国代',
        default: false,
      });
      expect(parsed.page.filters?.find((f): boolean => f.id === 'region')).toEqual(
        standardIocRegionFilter(),
      );
      // Re-parsing a parsed page with officeNavigate retains compact source without duplicate filter errors.
      expect(parsePage(parsed.page).ok).toBe(true);

      const floorRejected = structuredClone(doc);
      floorRejected.schemaVersion = '6.147';
      const floorResult = parsePage(floorRejected);
      expect(floorResult.ok).toBe(false);
      if (!floorResult.ok) {
        expect(
          floorResult.errors.some(
            (e): boolean => e.path === '/sections/0/components/0/props/components/0/type',
          ),
        ).toBe(true);
      }

      const dupPeriod = structuredClone(doc) as Record<string, unknown>;
      dupPeriod.filters = [
        { id: 'mtime', type: 'timeRange', display: 'period', default: { mode: 'month' } },
      ];
      expect(parsePage(dupPeriod).ok).toBe(false);

      const dupKeyOffice = structuredClone(doc) as Record<string, unknown>;
      dupKeyOffice.filters = [{ id: 'key-national-only', type: 'boolean', default: false }];
      expect(parsePage(dupKeyOffice).ok).toBe(false);
    });
  });
});

describe('ioc-header-title-navigation', (): void => {
  type TitleIdentity = NonNullable<Parameters<typeof resolvedIocHeader>[0]['identity']>;
  const source = (): RawComponentPage<{ identity: TitleIdentity }> =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-header-title-link.json', 'utf8'),
    );
  const identity = (doc: ReturnType<typeof source>): TitleIdentity =>
    doc.sections[0].components[0].props.identity;
  const errors = (doc: unknown): TypedError[] => {
    const parsed = parsePage(doc);
    return parsed.ok ? [] : parsed.errors;
  };
  const at = '/sections/0/components/0/props/identity/titleNavigate';

  describe('IOC header title navigation', (): void => {
    it('reads the approved field and preserves the source and dynamic title declaration', (): void => {
      const doc = source();
      const before = JSON.stringify(doc);
      const parsed = parsePage(doc);
      expect(parsed.errors).toEqual([]);
      expect(JSON.stringify(doc)).toBe(before);
      if (!parsed.ok) {
        throw Error('source must parse');
      }
      expect(declaredNavigationTargets(parsed.page)).toContainEqual(identity(doc).titleNavigate);
      expect(resolvedIocHeader(doc.sections[0].components[0].props).titleNavigate).toEqual(
        identity(doc).titleNavigate,
      );
      (identity(doc) as { title?: unknown }).title = { param: 'project' };
      expect(parsePage(doc).ok).toBe(true);
    });
    it('keeps existing plain titles and accepts the current legacy root envelope', (): void => {
      const doc = source();
      delete identity(doc).titleNavigate;
      delete doc.params;
      expect(errors(doc)).toEqual([]);
      const root = source();
      root.iocHeader = requiredFixture(root.sections[0].components.shift(), 'header').props;
      expect(errors(root)).toEqual([]);
    });
    it.each(['6.114', '5.4'])('requires the new capability in %s', (version): void => {
      const doc = source();
      doc.schemaVersion = version;
      expect(capabilityFloorErrors(doc)).toContainEqual(expect.objectContaining({ path: at }));
      expect(parsePage(doc).ok).toBe(false);
    });
    it.each([
      'javascript:alert(1)',
      'data:text/html,test',
      ' https://example.com',
      'https:example.com',
      '',
    ])('rejects unsafe or empty URLs: %s', (href): void => {
      const doc = source();
      requiredFixture(identity(doc).titleNavigate, 'titleNavigate').href = href;
      expect(errors(doc).some((error): boolean => error.path.startsWith(at))).toBe(true);
    });
    it.each([
      [{ source: 'row', field: 'project' }, '/field'],
      [{ source: 'param', id: 'missing' }, '/id'],
      [{ source: 'filter', id: 'missing' }, '/id'],
      [{ source: 'filter', id: 'reviewed', part: 'from' }, '/part'],
    ])('validates source binding %j', (binding, suffix): void => {
      const doc = source();
      (
        requiredFixture(
          requiredFixture(identity(doc).titleNavigate, 'titleNavigate').query,
          'query',
        ) as Record<string, unknown>
      ).key = binding;
      expect(errors(doc)).toContainEqual(
        expect.objectContaining({ path: `${at}/query/key${suffix}` }),
      );
    });
    it('requires a title and validates navigation conditions without row context', (): void => {
      const doc = source();
      delete identity(doc).title;
      expect(errors(doc)).toContainEqual(expect.objectContaining({ path: at }));
      const bad = source();
      requiredFixture(identity(bad).titleNavigate, 'titleNavigate').enabledWhen = {
        filter: 'missing',
        part: 'value',
        op: 'eq',
        value: true,
      };
      expect(errors(bad).some((error): boolean => error.path.startsWith(`${at}/enabledWhen`))).toBe(
        true,
      );
      requiredFixture(identity(bad).titleNavigate, 'titleNavigate').enabledWhen = {
        row: 'project',
        op: 'eq',
        value: 'P001',
      };
      expect(errors(bad).some((error): boolean => error.path.startsWith(`${at}/enabledWhen`))).toBe(
        true,
      );
    });
    it('uses the same conditional eligibility and enabled gates as table navigation', (): void => {
      const doc = source();
      const parsed = parsePage(doc);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      const filters = new Map([
        ['show-link', { type: 'boolean' as const, value: false }],
        ['allow-navigation', { type: 'boolean' as const, value: false }],
      ]);
      const compiled = compilePresentation(parsed.page);
      expect(
        compiled
          .evaluate({ filters })
          .gate(requiredFixture(identity(doc).titleNavigate, 'titleNavigate')),
      ).toMatchObject({
        eligible: false,
        enabled: false,
      });
      filters.set('show-link', { type: 'boolean', value: true });
      expect(
        compiled
          .evaluate({ filters })
          .gate(requiredFixture(identity(doc).titleNavigate, 'titleNavigate')),
      ).toMatchObject({
        eligible: true,
        enabled: false,
      });
    });
  });
});

describe('ioc-auto-back', (): void => {
  const load = (): RawComponentPage<{ back?: unknown }> =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-auto-back-page.json', 'utf8'),
    );
  it('reads auto return at its capability floor and rejects older declarations', (): void => {
    const doc = load();
    expect(parsePage(doc).ok).toBe(true);
    expect(requiredMinorVersion(doc)).toBe(96);
    doc.schemaVersion = '6.95';
    expect(capabilityFloorErrors(doc)).toContainEqual(
      expect.objectContaining({ path: '/sections/0/components/0/props/back' }),
    );
    expect(parsePage(doc).ok).toBe(false);
  });
  it('retains true and omission, rejects arbitrary return mode values', (): void => {
    for (const value of [true, undefined]) {
      const doc = load();
      doc.sections[0].components[0].props.back = value;
      expect(parsePage(doc).ok).toBe(true);
    }
    for (const value of ['history', {}, 1]) {
      const doc = load();
      doc.sections[0].components[0].props.back = value;
      expect(parsePage(doc).ok).toBe(false);
    }
  });

  it('accepts explicit false only at its capability floor', (): void => {
    const doc = load();
    doc.schemaVersion = '6.111';
    doc.sections[0].components[0].props.back = false;
    expect(parsePage(doc).ok).toBe(true);
    expect(requiredMinorVersion(doc)).toBe(111);
    doc.schemaVersion = '6.109';
    expect(parsePage(doc).ok).toBe(false);
    expect(capabilityFloorErrors(doc)).toContainEqual(
      expect.objectContaining({ path: '/sections/0/components/0/props/back' }),
    );
  });
});

describe('ioc-region-policy', (): void => {
  function makePage(overrides: Partial<Page> = {}): Page {
    return {
      schemaVersion: '6.85',
      id: 'ioc-policy-test',
      title: 'IOC Policy Test',
      layout: 'dashboard',
      dataSources: {},
      sections: [],
      ...overrides,
    } as Page;
  }

  describe('ioc-region-policy', (): void => {
    it('exposes canonical IOC region constants and URL keys', (): void => {
      expect(IOC_REGION_FILTER_ID).toBe('region');
      expect(IOC_GLOBAL_REGION_VALUE).toBe('全球');
      expect(IOC_REGION_LEVELS).toEqual({ regionDept: 'region-dept', office: 'office' });
      expect(IOC_OFFICE_URL_PARAM).toBe('rep-office');
      expect(IOC_REGION_DEPT_URL_PARAM).toBe('region-dept');
      expect(IOC_REGION_LEGACY_LEVEL_PARAM).toBe('region.level');
      expect(IOC_REGION_LEVEL_URL_KEYS).toEqual({
        'node/region-dept': 'region-dept',
        'node/office': 'rep-office',
      });
      expect([...IOC_OPERATION_MAP_REGION_DIMENSIONS]).toEqual([
        'geo-pc-code',
        'region-dept-code',
        'rep-office-code',
      ]);
      expect(IOC_KEY_OFFICE_DIMENSION).toBe('rep-office-name');
    });

    it('identifies region filter IDs, hierarchy filters, and global values', (): void => {
      expect(isIocRegionFilterId('region')).toBe(true);
      expect(isIocRegionFilterId('country')).toBe(false);
      expect(isIocRegionFilterId(undefined)).toBe(false);

      expect(isIocRegionMapHierarchyFilter('region')).toBe(true);
      expect(isIocRegionMapHierarchyFilter('area')).toBe(false);
      expect(isIocRegionMapHierarchyFilter(undefined)).toBe(false);

      expect(isIocGlobalRegionValue('全球')).toBe(true);
      expect(isIocGlobalRegionValue('华东')).toBe(false);
      expect(isIocGlobalRegionValue(undefined)).toBe(false);
    });

    it('classifies IOC organization levels accurately', (): void => {
      expect(isIocOrganizationLevel('region-dept')).toBe(true);
      expect(isIocOrganizationLevel('office')).toBe(true);
      expect(isIocOrganizationLevel('geo')).toBe(false);
      expect(isIocOrganizationLevel(undefined)).toBe(false);

      expect(isIocOfficeLevel('office')).toBe(true);
      expect(isIocOfficeLevel('region-dept')).toBe(false);
      expect(isIocOfficeLevel(undefined)).toBe(false);

      expect(isIocRegionDeptLevel('region-dept')).toBe(true);
      expect(isIocRegionDeptLevel('office')).toBe(false);
      expect(isIocRegionDeptLevel(undefined)).toBe(false);
    });

    it('matches Operation Map region candidate requests only for region + known dimensions', (): void => {
      expect(isIocOperationMapRegionRequest('region', 'geo-pc-code')).toBe(true);
      expect(isIocOperationMapRegionRequest('region', 'region-dept-code')).toBe(true);
      expect(isIocOperationMapRegionRequest('region', 'rep-office-code')).toBe(true);
      expect(isIocOperationMapRegionRequest('region', 'rep-office-name')).toBe(false);
      expect(isIocOperationMapRegionRequest('other', 'geo-pc-code')).toBe(false);
    });

    it('detects IOC header region ownership and finds the region dimension filter', (): void => {
      const regionFilter = {
        id: 'region',
        type: 'dimension' as const,
        dimension: 'geo-pc-code',
      };
      const withRootHeader = makePage({
        iocHeader: { filterIds: ['region', 'period'] },
        filters: [regionFilter],
      });
      const withComponentHeader = makePage({
        sections: [
          {
            id: 's0',
            components: [
              {
                id: 'hdr',
                type: 'iocHeader',
                props: { components: [{ type: 'regionFilter', props: {} }] },
              },
            ],
          },
        ] as unknown as Page['sections'],
        filters: [regionFilter],
      });
      const withoutRegionClaim = makePage({
        iocHeader: { filterIds: ['period'] },
        filters: [regionFilter],
      });
      const nonDimensionRegion = makePage({
        iocHeader: { filterIds: ['region'] },
        filters: [{ id: 'region', type: 'boolean', label: 'region' }],
      });

      expect(hasIocRegionHeaderFilter(undefined)).toBe(false);
      expect(hasIocRegionHeaderFilter(withRootHeader)).toBe(true);
      expect(hasIocRegionHeaderFilter(withComponentHeader)).toBe(true);
      expect(hasIocRegionHeaderFilter(withoutRegionClaim)).toBe(false);

      expect(findIocRegionFilter(undefined)).toBeUndefined();
      expect(findIocRegionFilter(withRootHeader)).toBe(regionFilter);
      expect(findIocRegionFilter(nonDimensionRegion)).toBeUndefined();
    });

    it('recognizes unrestricted global IOC region selection and keeps filter-overrides re-export', (): void => {
      expect(isUnrestrictedFromOverrides).toBe(isUnrestrictedIocRegion);

      const iocPage = makePage({
        iocHeader: { filterIds: ['region'] },
      });
      const ordinaryPage = makePage();

      expect(
        isUnrestrictedIocRegion(iocPage, 'region', { type: 'dimension', values: ['全球'] }),
      ).toBe(true);
      expect(
        isUnrestrictedIocRegion(ordinaryPage, 'region', { type: 'dimension', values: ['全球'] }),
      ).toBe(false);
      expect(
        isUnrestrictedIocRegion(iocPage, 'country', { type: 'dimension', values: ['全球'] }),
      ).toBe(false);
      expect(
        isUnrestrictedIocRegion(iocPage, 'region', { type: 'dimension', values: ['中国'] }),
      ).toBe(false);
      expect(
        isUnrestrictedIocRegion(iocPage, 'region', { type: 'dimension', values: ['全球', '中国'] }),
      ).toBe(false);
      expect(
        isUnrestrictedIocRegion(iocPage, 'region', { type: 'boolean', values: ['全球'] }),
      ).toBe(false);
      expect(
        isUnrestrictedIocRegion(null, 'region', { type: 'dimension', values: ['全球'] }),
      ).toBe(false);
    });
  });
});

describe('level-url', (): void => {
  const parseFixturePage = __m_parsePage_2;
  describe('IOC Header 固定组织 URL 输入', (): void => {
    it('无需映射字段，旧版本 IOC 页面也可沿用原声明', (): void => {
      const before = JSON.stringify(regionPage);
      for (const schemaVersion of ['6.41', '6.75', '6.78']) {
        expect(parseFixturePage({ ...regionPage, schemaVersion }).ok).toBe(true);
      }
      expect(JSON.stringify(regionPage)).toBe(before);
      const parsed = parseFixturePage(regionPage);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      expect(requiredFixture(parsed.page.filters, 'filters')[0].urlParams).toBeUndefined();
      expect(filterURLKeys(requiredFixture(parsed.page.filters, 'filters')[0], true)).toMatchObject(
        {
          'node/region-dept': 'region-dept',
          'node/office': 'rep-office',
        },
      );
    });

    it('普通页面保留同形层级筛选，组织专用键不自动进入其 URL 输入', (): void => {
      const ordinary = structuredClone(regionPage);
      Reflect.deleteProperty(ordinary, 'iocHeader');
      const parsed = parseFixturePage(ordinary);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      expect(filterURLKeys(requiredFixture(parsed.page.filters, 'filters')[0])).toEqual({
        value: 'region',
        level: 'region.level',
      });
    });

    it('固定组织参数名由 IOC Header 保留，普通页面仍可使用同名独立输入', (): void => {
      const raw = structuredClone(regionPage);
      Object.assign(raw, {
        filters: [...raw.filters, { id: 'rep-office', type: 'search', visible: false }],
      });
      expect(parseFixturePage(raw).errors).toContainEqual(
        expect.objectContaining({ message: 'URL 参数名重复:rep-office' }),
      );
      Reflect.deleteProperty(raw, 'iocHeader');
      expect(parseFixturePage(raw).ok).toBe(true);
    });

    it('撤回的通用映射不是页面协议字段', (): void => {
      const raw = structuredClone(regionPage);
      Object.assign(raw.filters[0], { urlParams: { byLevel: { office: 'rep-office' } } });
      expect(parseFixturePage(raw).ok).toBe(false);
    });
  });

  describe('IOC Header 内置 currencyFilter 控件（6.153）', (): void => {
    const currencyFixture = JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/ioc-header-currency-filter.json', import.meta.url),
        'utf8',
      ),
    ) as Record<string, unknown>;

    it('expands currencyFilter into canonical tabs dimension filter and preserves order', (): void => {
      expect(requiredMinorVersion(currencyFixture)).toBe(153);
      const parsed = parsePage(currencyFixture);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      const currency = parsed.page.filters?.find((f): boolean => f.id === 'currency');
      expect(currency).toEqual({
        id: 'currency',
        type: 'dimension',
        dimension: 'currency',
        label: '币种',
        display: 'tabs',
        selection: { mode: 'single', required: true },
        options: [
          { value: 'CNY', label: '人民币' },
          { value: 'USD', label: '美元' },
        ],
        default: ['CNY'],
      });
      expect(iocHeaderDeclaration(parsed.page)?.filterIds).toEqual([
        'key-national-only',
        'currency',
        'mtime',
        'region',
      ]);
      // Round-trip re-parse with officeNavigate projection does not treat injected currency as authored duplicate
      const withNav = structuredClone(currencyFixture);
      const sections = withNav.sections as Array<{ components: Array<{ props: { components: Array<Record<string, unknown>> } }> }>;
      sections[0].components[0].props.components[3].props = {
        officeNavigate: { href: '/pages/office-detail' },
      };
      const firstParse = parsePage(withNav);
      expect(firstParse.ok).toBe(true);
      if (firstParse.ok) {
        expect(parsePage(firstParse.page).ok).toBe(true);
      }
    });

    it('rejects duplicate filters.currency, invalid options, invalid default, and schemaVersion < 6.153', (): void => {
      const oldVersion = { ...currencyFixture, schemaVersion: '6.152' };
      expect(capabilityFloorErrors(oldVersion)).toEqual([
        expect.objectContaining({
          path: '/sections/0/components/0/props/components/1/type',
          message: expect.stringContaining('由 6.153 引入'),
        }),
      ]);

      const duplicated = {
        ...currencyFixture,
        filters: [
          {
            id: 'currency',
            type: 'dimension',
            dimension: 'currency',
            display: 'tabs',
            options: [
              { value: 'CNY', label: '人民币' },
              { value: 'USD', label: '美元' },
            ],
          },
        ],
      };
      const dupResult = parsePage(duplicated);
      expect(dupResult.ok).toBe(false);
      if (!dupResult.ok) {
        expect(dupResult.errors).toContainEqual(
          expect.objectContaining({
            path: '/filters',
            message: expect.stringContaining('CurrencyFilter 已拥有 currency 筛选'),
          }),
        );
      }

      const invalidDefault = structuredClone(currencyFixture);
      const sections = invalidDefault.sections as Array<{ components: Array<{ props: { components: Array<Record<string, unknown>> } }> }>;
      sections[0].components[0].props.components[1].props = { default: 'JPY' };
      const badDefResult = parsePage(invalidDefault);
      expect(badDefResult.ok).toBe(false);
      if (!badDefResult.ok) {
        expect(badDefResult.errors).toContainEqual(
          expect.objectContaining({ path: '/sections/0/components/0/props/components/1/props/default' }),
        );
      }
    });
  });
});
