import { fileURLToPath } from 'node:url';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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
import document from '../fixtures/contract-valid/ioc-region-url-demo.json';
import { parsePage as __m_parsePage_2 } from '../src';
import { filterURLKeys } from '../src/filters/filter-url';

describe('ioc-header', () => {
  const load = (name: string) =>
    JSON.parse(
      readFileSync(
        pageFilesById(
          fileURLToPath(new URL('../fixtures/compat/ioc-header-scenarios', import.meta.url)),
        ).get(`ioc-header-${name}-demo`)!,
        'utf8',
      ),
    );
  describe('IOC root header contract from acceptance pages', () => {
    for (const name of ['overview', 'dense-filter', 'detail', 'month-set']) {
      it(`consumes ${name} and preserves the declaration on normalize`, () => {
        const doc = load(name);
        expect(parsePage(doc)).toMatchObject({ ok: true });
        expect(normalizePageDocument(doc)).toMatchObject({
          ok: true,
          document: { ...doc, schemaVersion: '6.119' },
        });
      });
    }
    it('gates the new root capability and every header text path', () => {
      const doc = load('overview');
      expect(requiredMinorVersion(doc)).toBe(37);
      doc.schemaVersion = '6.31';
      expect(capabilityFloorErrors(doc)).not.toEqual([]);
      expect(
        versionErrors(load('overview'), { ...versionPolicy, minor: 31, current: '6.31' }),
      ).not.toEqual([]);
      expect(
        collectFilterTextValueReferences(doc).some(
          (item) => item.path === '/iocHeader/identity/facts/0/value',
        ),
      ).toBe(true);
    });
    it('drops missing optional identity units and retains an explicit unnamed title', () => {
      const doc = load('detail');
      doc.params.display = doc.params.display.filter(
        (p: { id: string }) => p.id !== 'project-name',
      );
      doc.params.display.push({ id: 'optional-title', type: 'string', required: false });
      doc.iocHeader.identity.title = { param: 'optional-title' };
      const result = parsePage(doc);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.page.iocHeader?.identity?.title).toBe('未命名');
      expect(result.page.iocHeader?.identity?.tags).toHaveLength(1);
      expect(result.page.iocHeader?.identity?.facts).toHaveLength(1);
    });
    it('rejects toolbar conflicts, hidden/unknown/duplicate filter ownership and duplicate page identity', () => {
      type HeaderMutationDoc = {
        dashboardToolbar?: string;
        iocHeader: { filterIds?: string[] };
        filters: Array<{ visible?: boolean }>;
        sections: Array<{ components: unknown[] }>;
      };
      const mutations: Array<(d: HeaderMutationDoc) => void> = [
        (d) => (d.dashboardToolbar = 'visible'),
        (d) => (d.iocHeader = {}),
        (d) => d.iocHeader.filterIds!.push('missing'),
        (d) => d.iocHeader.filterIds!.push('region'),
        (d) => (d.filters[1].visible = false),
        (d) =>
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
    it('allows report period placement only when owned by IOC and preserves chapter headers', () => {
      const doc = load('overview');
      doc.layout = 'report';
      expect(parsePage(doc).ok).toBe(true);
      delete doc.iocHeader;
      expect(parsePage(doc).ok).toBe(false);
      const no = load('month-set');
      expect(no.iocHeader.identity).toBeUndefined();
      expect(documentUsesRuntimeBackToolbar(load('detail'))).toBe(true);
    });
  });

  describe('IOC Region has exactly one legal control shape', () => {
    const page = () =>
      JSON.parse(
        readFileSync('packages/page/fixtures/contract-valid/key-office-filter-demo.json', 'utf8'),
      );
    type RegionDoc = {
      hierarchy?: unknown;
      display?: string;
      selection: { mode: string };
      hierarchyPicker?: string;
      treeSelection?: string;
      searchable?: boolean;
    };
    it.each<readonly [string, (region: RegionDoc) => void]>([
      [
        'flat',
        (region) => {
          delete region.hierarchy;
        },
      ],
      ['select', (region) => (region.display = 'select')],
      ['tabs', (region) => (region.display = 'tabs')],
      ['multiple', (region) => (region.selection.mode = 'multiple')],
      ['external levels', (region) => (region.hierarchyPicker = 'tabs')],
      ['hidden levels', (region) => (region.hierarchyPicker = 'hidden')],
      ['independent tree', (region) => (region.treeSelection = 'independent')],
      ['no search', (region) => (region.searchable = false)],
    ])('rejects IOC Region %s', (_name, mutate) => {
      const raw = page();
      mutate(raw.filters[0]);
      expect(parsePage(raw).ok).toBe(false);
    });
    it('rejects a Region outside IOC Header ownership', () => {
      const raw = page();
      raw.sections[0].components[0].props.filterIds =
        raw.sections[0].components[0].props.filterIds.filter((id: string) => id !== 'region');
      expect(parsePage(raw).ok).toBe(false);
    });
    it('rejects splitting an IOC Region level into another header control', () => {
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
    it('rejects moving a split organization filter into IOC content', () => {
      const raw = page();
      raw.filters.push({
        id: 'rep-office',
        type: 'dimension',
        dimension: 'demo_office',
        label: '代表处',
      });
      expect(parsePage(raw).ok).toBe(false);
    });
    it('preserves hidden query parameters used by hierarchy lookups', () => {
      const raw = page();
      raw.filters.push({
        id: 'lookup-office',
        type: 'dimension',
        dimension: 'demo_office',
        visible: false,
      });
      expect(parsePage(raw).ok).toBe(true);
    });
    it('keeps ordinary multi-select dimensions legal outside the IOC contract', () => {
      const raw = page();
      raw.sections[0].components.shift();
      raw.filters[0].selection.mode = 'multiple';
      expect(parsePage(raw).ok).toBe(true);
    });
    it('keeps ordinary flat dimensions legal outside the IOC contract', () => {
      const raw = page();
      raw.sections[0].components.shift();
      raw.filters[0] = {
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
    it('keeps legacy compat ioc-legacy-key-office and dashboard-period-filter readable at schema level', () => {
      for (const rel of ['ioc-legacy-key-office.json', 'dashboard-period-filter.json']) {
        const doc = JSON.parse(
          readFileSync(new URL(`../fixtures/compat/${rel}`, import.meta.url), 'utf8'),
        );
        expect(parsePage(doc).ok).toBe(true);
      }
    });
  });
});

describe('ioc-header-component', () => {
  const load = (id = 'placement') =>
    JSON.parse(
      readFileSync(`packages/page/fixtures/contract-valid/ioc-header-section-${id}.json`, 'utf8'),
    );
  function page(document = load()) {
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    return parsed.page;
  }
  function errors(document: unknown) {
    const parsed = parsePage(document);
    return parsed.ok ? [] : parsed.errors;
  }

  describe('section IOC Header contract and page semantics', () => {
    it('retains normal component structure and source document without synthesizing a second Header', () => {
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
    it('keeps Header full width in a weighted section and still constrains ordinary component spans', () => {
      const document = load();
      expect(parsePage(document).ok).toBe(true);
      document.sections[0].components[1].layout.span = 4;
      expect(errors(document)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/1/layout/span' }),
      );
    });
    it.each(['6.80', '6.36', '5.0', '5.4'])('rejects hand-written new syntax in %s', (version) => {
      const doc = load();
      doc.schemaVersion = version;
      expect(capabilityFloorErrors(doc)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0' }),
      );
      expect(parsePage(doc).ok).toBe(false);
    });
    it('rejects nonfirst, duplicate, partial-width, background, empty and mixed declarations', () => {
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
      expect(errors(duplicate).some((error) => error.message.includes('最多'))).toBe(true);
      const partial = load();
      partial.sections[0].components[0].layout.span = 6;
      expect(errors(partial).some((error) => error.path.endsWith('/layout'))).toBe(true);
      const mixed = load();
      mixed.dashboardToolbar = 'hidden';
      expect(errors(mixed).some((error) => error.message.includes('混写'))).toBe(true);
      const empty = load();
      empty.sections[0].components[0].props = {};
      expect(errors(empty)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/props' }),
      );
    });
    it('preserves ownership, IOC mode and readonly while parent condition hides Header', () => {
      const doc = load();
      doc.sections[0].components[0].props.readOnly = true;
      const parsed = page(doc);
      const filters = new Map([['show-header', { type: 'boolean' as const, value: false }]]);
      const presentation = compilePresentation(parsed).evaluate({ filters });
      expect(presentation.sections.map((section) => section.id)).toEqual(['persistent']);
      expect(usesIocRegion(parsed)).toBe(true);
      expect(pageFiltersReadOnly(parsed)).toBe(true);
      expect(
        resolvePageHeader(parsed, presentation.filters).content.map((filter) => filter.id),
      ).not.toContain('team');
    });
    it('lets a grouped Header disappear without deleting the page navigation or declared state', () => {
      const parsed = page(load('groups'));
      expect(visibleSections(parsed, 'details').map((section) => section.id)).toEqual([
        'persistent',
      ]);
      expect(usesIocRegion(parsed)).toBe(true);
      expect(documentUsesRuntimeBackToolbar(parsed)).toBe(true);
    });
    it('resolves an optional title at the component path', () => {
      const doc = load();
      doc.params = { display: [{ id: 'title', type: 'string', required: false }] };
      doc.sections[0].components[0].props.identity.title = { param: 'title' };
      const component = page(doc).sections[0].components[0];
      expect(component.type === 'iocHeader' && component.props.identity?.title).toBe('未命名');
    });
    it('does not generate a new-version default Header, while old defaults remain readable', () => {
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
    it('migrates root IOC into a stable always-visible section with idempotence and no input mutation', () => {
      const doc = load();
      const header = doc.sections[0].components.shift();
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
    it('blocks legacy toolbars instead of silently enabling IOC Region or adding export content', () => {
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
    it('validates Report period ownership through component props', () => {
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

describe('ioc-header-controls', () => {
  const sample = () =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-header-controls.json', 'utf8'),
    );
  describe('IOC Header controls', () => {
    it('retains office navigation when validating or writing a parsed page', () => {
      const source = JSON.parse(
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
    it('expands one Region for every consumer without mutating or rewriting compact source', () => {
      const source = sample();
      const before = JSON.stringify(source);
      const result = parsePage(source);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.page.filters?.find((filter) => filter.id === 'region')).toEqual(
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
    it('keeps legacy controls, defaults and query bindings readable', () => {
      const source = sample();
      const header = source.sections[0].components[0].props;
      delete header.components;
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
    it('points unknown filter references at the authored child', () => {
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
    it('does not create Region for a header containing only ordinary filters', () => {
      const source = sample();
      source.sections[0].components[0].props.components.pop();
      delete source.dataSources.scope.source.query.filterBindings.region;
      source.sections[0].components.splice(1, 1);
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(parsed.page.filters?.some((filter) => filter.id === 'region')).toBe(false);
    });
    type HeaderControlsDoc = {
      schemaVersion: string;
      filters: Array<Record<string, unknown>>;
      sections: Array<{
        components: Array<{
          props: {
            filterIds?: string[];
            components: Array<{ id: string; type: string; props: { filterId?: string } }>;
          };
        }>;
      }>;
    };
    it.each<readonly [string, (d: HeaderControlsDoc) => void]>([
      ['mixed lists', (d) => (d.sections[0].components[0].props.filterIds = ['stat-year'])],
      [
        'duplicate Region definition',
        (d) => d.filters.push(standardIocRegionFilter() as unknown as Record<string, unknown>),
      ],
      [
        'duplicate public Region',
        (d) =>
          d.sections[0].components[0].props.components.push({
            id: 'another-region',
            type: 'regionFilter',
            props: {},
          }),
      ],
      [
        'duplicate component id',
        (d) => (d.sections[0].components[0].props.components[1].id = 'results'),
      ],
      [
        'unknown filter',
        (d) => (d.sections[0].components[0].props.components[0].props.filterId = 'missing'),
      ],
      ['hidden filter', (d) => (d.filters[0].visible = false)],
      [
        'unknown child type',
        (d) => (d.sections[0].components[0].props.components[1].type = 'table'),
      ],
      ['old version', (d) => (d.schemaVersion = '6.90')],
    ])('rejects %s', (_name, change) => {
      const source = sample();
      change(source);
      expect(parsePage(source).ok).toBe(false);
    });

    it('expands standard periodFilter and keyOfficeFilter controls in 6.148 without mutating compact source and enforces conflicts/floor', () => {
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
      expect(parsed.page.filters?.find((f) => f.id === 'mtime')).toMatchObject({
        type: 'timeRange',
        display: 'period',
        precision: 'date',
        required: true,
        default: { mode: 'month', finalizationName: '行权规范' },
      });
      expect(parsed.page.filters?.find((f) => f.id === 'key-national-only')).toMatchObject({
        type: 'boolean',
        label: '重点国代',
        default: false,
      });
      expect(parsed.page.filters?.find((f) => f.id === 'region')).toEqual(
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
            (e) => e.path === '/sections/0/components/0/props/components/0/type',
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

describe('ioc-header-title-navigation', () => {
  const source = () =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-header-title-link.json', 'utf8'),
    );
  const identity = (doc: ReturnType<typeof source>) => doc.sections[0].components[0].props.identity;
  const errors = (doc: unknown) => {
    const parsed = parsePage(doc);
    return parsed.ok ? [] : parsed.errors;
  };
  const at = '/sections/0/components/0/props/identity/titleNavigate';

  describe('IOC header title navigation', () => {
    it('reads the approved field and preserves the source and dynamic title declaration', () => {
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
      identity(doc).title = { param: 'project' };
      expect(parsePage(doc).ok).toBe(true);
    });
    it('keeps existing plain titles and accepts the current legacy root envelope', () => {
      const doc = source();
      delete identity(doc).titleNavigate;
      delete doc.params;
      expect(errors(doc)).toEqual([]);
      const root = source();
      root.iocHeader = root.sections[0].components.shift().props;
      expect(errors(root)).toEqual([]);
    });
    it.each(['6.114', '5.4'])('requires the new capability in %s', (version) => {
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
    ])('rejects unsafe or empty URLs: %s', (href) => {
      const doc = source();
      identity(doc).titleNavigate.href = href;
      expect(errors(doc).some((error) => error.path.startsWith(at))).toBe(true);
    });
    it.each([
      [{ source: 'row', field: 'project' }, '/field'],
      [{ source: 'param', id: 'missing' }, '/id'],
      [{ source: 'filter', id: 'missing' }, '/id'],
      [{ source: 'filter', id: 'reviewed', part: 'from' }, '/part'],
    ])('validates source binding %j', (binding, suffix) => {
      const doc = source();
      identity(doc).titleNavigate.query.key = binding;
      expect(errors(doc)).toContainEqual(
        expect.objectContaining({ path: `${at}/query/key${suffix}` }),
      );
    });
    it('requires a title and validates navigation conditions without row context', () => {
      const doc = source();
      delete identity(doc).title;
      expect(errors(doc)).toContainEqual(expect.objectContaining({ path: at }));
      const bad = source();
      identity(bad).titleNavigate.enabledWhen = {
        filter: 'missing',
        part: 'value',
        op: 'eq',
        value: true,
      };
      expect(errors(bad).some((error) => error.path.startsWith(at + '/enabledWhen'))).toBe(true);
      identity(bad).titleNavigate.enabledWhen = { row: 'project', op: 'eq', value: 'P001' };
      expect(errors(bad).some((error) => error.path.startsWith(at + '/enabledWhen'))).toBe(true);
    });
    it('uses the same conditional eligibility and enabled gates as table navigation', () => {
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
      expect(compiled.evaluate({ filters }).gate(identity(doc).titleNavigate)).toMatchObject({
        eligible: false,
        enabled: false,
      });
      filters.set('show-link', { type: 'boolean', value: true });
      expect(compiled.evaluate({ filters }).gate(identity(doc).titleNavigate)).toMatchObject({
        eligible: true,
        enabled: false,
      });
    });
  });
});

describe('ioc-auto-back', () => {
  const load = () =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-auto-back-page.json', 'utf8'),
    );
  it('reads auto return at its capability floor and rejects older declarations', () => {
    const doc = load();
    expect(parsePage(doc).ok).toBe(true);
    expect(requiredMinorVersion(doc)).toBe(96);
    doc.schemaVersion = '6.95';
    expect(capabilityFloorErrors(doc)).toContainEqual(
      expect.objectContaining({ path: '/sections/0/components/0/props/back' }),
    );
    expect(parsePage(doc).ok).toBe(false);
  });
  it('retains true and omission, rejects arbitrary return mode values', () => {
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

  it('accepts explicit false only at its capability floor', () => {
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

describe('ioc-region-policy', () => {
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

  describe('ioc-region-policy', () => {
    it('exposes canonical IOC region constants and URL keys', () => {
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

    it('identifies region filter IDs, hierarchy filters, and global values', () => {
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

    it('classifies IOC organization levels accurately', () => {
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

    it('matches Operation Map region candidate requests only for region + known dimensions', () => {
      expect(isIocOperationMapRegionRequest('region', 'geo-pc-code')).toBe(true);
      expect(isIocOperationMapRegionRequest('region', 'region-dept-code')).toBe(true);
      expect(isIocOperationMapRegionRequest('region', 'rep-office-code')).toBe(true);
      expect(isIocOperationMapRegionRequest('region', 'rep-office-name')).toBe(false);
      expect(isIocOperationMapRegionRequest('other', 'geo-pc-code')).toBe(false);
    });

    it('detects IOC header region ownership and finds the region dimension filter', () => {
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

    it('recognizes unrestricted global IOC region selection and keeps filter-overrides re-export', () => {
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
        isUnrestrictedIocRegion(undefined, 'region', { type: 'dimension', values: ['全球'] }),
      ).toBe(false);
    });
  });
});

describe('level-url', () => {
  const parsePage = __m_parsePage_2;
  describe('IOC Header 固定组织 URL 输入', () => {
    it('无需映射字段，旧版本 IOC 页面也可沿用原声明', () => {
      const before = JSON.stringify(document);
      for (const schemaVersion of ['6.41', '6.75', '6.78']) {
        expect(parsePage({ ...document, schemaVersion }).ok).toBe(true);
      }
      expect(JSON.stringify(document)).toBe(before);
      const parsed = parsePage(document);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      expect(parsed.page.filters![0]!.urlParams).toBeUndefined();
      expect(filterURLKeys(parsed.page.filters![0]!, true)).toMatchObject({
        'node/region-dept': 'region-dept',
        'node/office': 'rep-office',
      });
    });

    it('普通页面保留同形层级筛选，组织专用键不自动进入其 URL 输入', () => {
      const ordinary = structuredClone(document);
      Reflect.deleteProperty(ordinary, 'iocHeader');
      const parsed = parsePage(ordinary);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      expect(filterURLKeys(parsed.page.filters![0]!)).toEqual({
        value: 'region',
        level: 'region.level',
      });
    });

    it('固定组织参数名由 IOC Header 保留，普通页面仍可使用同名独立输入', () => {
      const raw = structuredClone(document);
      Object.assign(raw, {
        filters: [...raw.filters, { id: 'rep-office', type: 'search', visible: false }],
      });
      expect(parsePage(raw).errors).toContainEqual(
        expect.objectContaining({ message: 'URL 参数名重复:rep-office' }),
      );
      Reflect.deleteProperty(raw, 'iocHeader');
      expect(parsePage(raw).ok).toBe(true);
    });

    it('撤回的通用映射不是页面协议字段', () => {
      const raw = structuredClone(document);
      Object.assign(raw.filters[0]!, { urlParams: { byLevel: { office: 'rep-office' } } });
      expect(parsePage(raw).ok).toBe(false);
    });
  });
});
