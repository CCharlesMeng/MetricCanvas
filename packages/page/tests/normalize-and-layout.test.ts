import {
  readFileSync,
  mkdtempSync,
  writeFileSync,
  existsSync,
  rmSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RawPageFixture } from './fixtures/raw-page';
import type { TypedError } from '../src/errors';
import { describe, expect, it, afterAll } from 'vitest';
import {
  canonicalIocHeaderControls,
  sourceIocRegionDocument,
} from '../src/ioc/ioc-header-normalization';
import {
  resolveDashboardHeaderConfig,
  resolvePageCompatibility,
  usesLegacyReportHeaderPeriod,
} from '../src/normalize/compatibility';
import { type Page } from '../src/page-types';
import {
  parsePage as parsePageInput,
  validate as __m_validate_3,
  validate as __m_validate_4,
} from '../src/validate';
import { versionPolicy as pageVersionPolicy } from '../src/version';
import {
  documentUsesRuntimeBackToolbar,
  documentLayoutForm,
  parsePage as __m_parsePage_2,
  requiredMinorVersion,
  sectionBackdrop,
  validate as validateInternalPage,
  parsePage as __m_parsePage_5,
} from '../src/internal';
import {
  normalizePageDocument,
  parsePage as __m_parsePage_3,
  validate as __m_validate_2,
  canonicalizeJson,
  versionPolicy as __m_versionPolicy_2,
} from '../src/index';
import { componentLayoutZ } from '../src/schema/primitives';
import { metricCardComponentZ } from '../src/schema/components/metric-card';
import { type Page as __m_Page_2 } from '../src/page';
import { initialTabSelections, tabSearch } from '../src/components/tab-state';
import mixedTabs from '../fixtures/contract-valid/tab-mixed-content.json';
import __m_fixture_2 from '../fixtures/contract-valid/tab-url-initialization.json';
import tabSource from '../fixtures/contract-valid/tab-url-source.json';
import { parsePage as __m_parsePage_4 } from '../src';
import { migrateURLNavigation } from '../../../tools/scripts/migrate-url-navigation';
import { requiredFixture } from './fixtures/required-fixture';

const COMPATIBILITY_PROFILES = [
  [
    '5.4',
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: true,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: false,
      legacyDefaultHeader: true,
    },
  ],
  [
    '6.5',
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: true,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: false,
      legacyDefaultHeader: true,
    },
  ],
  [
    '6.13',
    {
      legacyReportHeaderPeriod: true,
      legacyCandidateSearch: true,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: false,
      legacyDefaultHeader: true,
    },
  ],
  [
    '6.14',
    {
      legacyReportHeaderPeriod: true,
      legacyCandidateSearch: true,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: false,
      legacyDefaultHeader: true,
    },
  ],
  [
    '6.15',
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: true,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: false,
      legacyDefaultHeader: true,
    },
  ],
  [
    '6.111',
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: true,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: false,
      legacyDefaultHeader: false,
    },
  ],
  [
    '6.112',
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: false,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: false,
      legacyDefaultHeader: false,
    },
  ],
  [
    '6.123',
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: false,
      unrestrictedFilterClear: false,
      independentExclusionCandidates: false,
      nativePreparation: true,
      legacyDefaultHeader: false,
    },
  ],
  [
    '6.124',
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: false,
      unrestrictedFilterClear: true,
      independentExclusionCandidates: false,
      nativePreparation: true,
      legacyDefaultHeader: false,
    },
  ],
  [
    pageVersionPolicy.current,
    {
      legacyReportHeaderPeriod: false,
      legacyCandidateSearch: false,
      unrestrictedFilterClear: true,
      independentExclusionCandidates: true,
      nativePreparation: true,
      legacyDefaultHeader: false,
    },
  ],
] as const;

describe('normalize-acl', (): void => {
  function minimalPage(overrides: Partial<Page> = {}): Page {
    return {
      schemaVersion: pageVersionPolicy.current,
      id: 'acl-test-page',
      layout: 'report',
      dataSources: {
        ds: {
          fields: { k: { type: 'string', role: 'dimension' } },
          source: { type: 'inline', rows: [{ k: 'a' }] },
        },
      },
      sections: [
        {
          id: 'main',
          components: [{ id: 'txt', type: 'text', layout: { span: 12 }, props: { body: 'ok' } }],
        },
      ],
      ...overrides,
    };
  }

  describe('normalize ACL: resolvePageCompatibility', (): void => {
    it.each(COMPATIBILITY_PROFILES)(
      'computes compatibility profile for schemaVersion %s',
      (schemaVersion, expected): void => {
        const page = minimalPage({ schemaVersion, layout: undefined });
        const compat = resolvePageCompatibility(page);
        expect(compat).toMatchObject({
          layout: 'report',
          ...expected,
        });
        expect(usesLegacyReportHeaderPeriod(schemaVersion)).toBe(expected.legacyReportHeaderPeriod);
      },
    );
  });

  describe('normalize ACL: resolveDashboardHeaderConfig', (): void => {
    it('resolves iocHeader component with hidden legacy toolbar mode', (): void => {
      const page = minimalPage({
        layout: 'dashboard',
        sections: [
          {
            id: 'header',
            components: [
              {
                id: 'hdr',
                type: 'iocHeader',
                layout: { span: 12 },
                props: { identity: { title: '作战视图' }, readOnly: true, note: '只读提示' },
              },
            ],
          },
        ],
      });
      const config = resolveDashboardHeaderConfig(page);
      expect(config.iocHeader).toBeDefined();
      expect(config.legacyDashboardHeader).toBe(false);
      expect(config.compact).toBe(false);
      expect(config.readOnly).toBe(true);
      expect(config.note).toBe('只读提示');
      expect(config.toolbarMode).toBe('hidden');
    });

    it('resolves legacy dashboardToolbar hidden / visible / compact variants', (): void => {
      const hidden = resolveDashboardHeaderConfig(
        minimalPage({ layout: 'dashboard', dashboardToolbar: 'hidden' }),
      );
      expect(hidden).toEqual({
        legacyDashboardHeader: false,
        compact: false,
        readOnly: false,
        toolbarMode: 'hidden',
      });

      const visible = resolveDashboardHeaderConfig(
        minimalPage({ layout: 'dashboard', dashboardToolbar: 'visible' }),
      );
      expect(visible).toEqual({
        legacyDashboardHeader: true,
        compact: false,
        readOnly: false,
        toolbarMode: 'visible',
      });

      const compact = resolveDashboardHeaderConfig(
        minimalPage({
          layout: 'dashboard',
          dashboardToolbar: { variant: 'compact', readOnly: true, note: '紧凑模式' },
        }),
      );
      expect(compact).toEqual({
        legacyDashboardHeader: true,
        compact: true,
        readOnly: true,
        note: '紧凑模式',
        toolbarMode: 'compact',
      });
    });

    it('applies legacy default dashboard header only before 6.81 and preserves report layout behavior', (): void => {
      const pre81 = resolveDashboardHeaderConfig(
        minimalPage({ schemaVersion: '6.80', layout: 'dashboard' }),
      );
      expect(pre81.legacyDashboardHeader).toBe(true);
      expect(pre81.toolbarMode).toBe('visible');

      const post81 = resolveDashboardHeaderConfig(
        minimalPage({ schemaVersion: '6.81', layout: 'dashboard' }),
      );
      expect(post81.legacyDashboardHeader).toBe(false);
      expect(post81.toolbarMode).toBe('hidden');

      const reportCompact = resolveDashboardHeaderConfig(
        minimalPage({
          layout: 'report',
          dashboardToolbar: { variant: 'compact', readOnly: true, note: '报表只读' },
        }),
      );
      expect(reportCompact).toEqual({
        legacyDashboardHeader: false,
        compact: false,
        readOnly: true,
        note: '报表只读',
        toolbarMode: 'compact',
      });
    });
  });

  describe('normalize ACL: stateless office-navigation projection marker', (): void => {
    it('marks shallow clone without mutating input or leaking enumerable keys, and round-trips cleanly', (): void => {
      const officeNavPage = minimalPage({
        layout: 'dashboard',
        filters: [
          {
            id: 'region',
            type: 'dimension',
            dimension: 'region',
            hierarchy: [
              { id: 'region', dimension: 'region', label: '地区部' },
              { id: 'office', dimension: 'office', label: '代表处' },
            ],
          },
          { id: 'month', type: 'timePoint', granularity: 'month' },
        ],
        sections: [
          {
            id: 'header',
            components: [
              {
                id: 'hdr',
                type: 'iocHeader',
                layout: { span: 12 },
                props: {
                  identity: { title: '办事处导航' },
                  components: [
                    {
                      id: 'region-ctrl',
                      type: 'regionFilter',
                      props: { officeNavigate: { href: '/pages/office-view' } },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const frozenInput = Object.freeze({ ...officeNavPage });
      const projected = canonicalIocHeaderControls(frozenInput);

      expect(projected).not.toBe(frozenInput);
      expect(Object.keys(projected)).toEqual(Object.keys(frozenInput));
      expect(JSON.stringify(projected)).toBe(JSON.stringify(frozenInput));
      expect(projected).toEqual(frozenInput);

      // Caller input was never marked; sourceIocRegionDocument leaves unmarked input untouched.
      expect(sourceIocRegionDocument(frozenInput)).toBe(frozenInput);

      // Marked projection strips expanded `region` filter cleanly when converted back to source.
      const source = sourceIocRegionDocument(projected) as Page;
      expect(source.filters?.map((f): string => f.id)).toEqual(['month']);
      expect(sourceIocRegionDocument(source)).toBe(source);
    });

    it('re-parses office-navigation pages idempotently without module-level state', (): void => {
      const raw = {
        schemaVersion: pageVersionPolicy.current,
        id: 'office-nav-roundtrip',
        layout: 'dashboard',
        dataSources: {
          ds: {
            fields: { k: { type: 'string', role: 'dimension' } },
            source: { type: 'inline', rows: [{ k: 'a' }] },
          },
        },
        sections: [
          {
            id: 'header',
            components: [
              {
                id: 'hdr',
                type: 'iocHeader',
                layout: { span: 12 },
                props: {
                  identity: { title: '办事处导航' },
                  components: [
                    {
                      id: 'region-ctrl',
                      type: 'regionFilter',
                      props: { officeNavigate: { href: '/pages/office-view' } },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };

      const first = parsePageInput(raw);
      expect(first.ok).toBe(true);
      if (!first.ok) {
        throw new Error(JSON.stringify(first.errors));
      }
      expect(first.page.filters?.some((filter): boolean => filter.id === 'region')).toBe(true);

      const second = parsePageInput(first.page);
      expect(second.ok).toBe(true);
      if (!second.ok) {
        throw new Error(JSON.stringify(second.errors));
      }
      expect(second.page).toEqual(first.page);
    });
  });
});

describe('page-layout', (): void => {
  const parsePage = __m_parsePage_2;
  /**
   * 页面布局形态与分区叠放层：两者都是 5.1 的纯增量，因此这里既钉住
   * 「不声明等于旧观感」，也钉住 backdrop 的三条分区边界与能力下限探测。
   */

  interface DashboardPageDoc {
    schemaVersion: string;
    id: string;
    layoutForm: string;
    dashboardToolbar?: string;
    dataSources: Record<string, unknown>;
    sections: Array<{
      id: string;
      container?: string;
      columnTracks?: unknown[];
      components: Array<Record<string, unknown> & { layout: { span: number; layer?: string } }>;
    }>;
  }

  function dashboardPage(): DashboardPageDoc {
    return structuredClone({
      schemaVersion: '6.5',
      id: 'layout-probe',
      layoutForm: 'dashboard',
      dataSources: {
        regions: {
          fields: {
            name: { type: 'string', role: 'dimension', label: '区域' },
            rate: { type: 'number', role: 'measure', label: '支撑率' },
          },
          source: { type: 'inline', rows: [{ name: '中国', rate: 72.4 }] },
        },
      },
      sections: [
        {
          id: 'board',
          container: 'plain',
          components: [
            {
              id: 'map',
              type: 'mapChart',
              layout: { span: 12, layer: 'backdrop' },
              data: { main: 'regions' },
              props: { nameField: 'name', valueField: 'rate', map: 'world' },
            },
            {
              id: 'kpi',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'regions' },
              props: { rows: [{ label: '支撑率', valueField: 'rate' }] },
            },
          ],
        },
      ],
    });
  }

  describe('页面布局形态', (): void => {
    it('缺省是报表形态，声明后按声明值读，非法值与非对象文档都退化为缺省', (): void => {
      expect(documentLayoutForm({ id: 'x' })).toBe('report');
      expect(documentLayoutForm({ layoutForm: 'report' })).toBe('report');
      expect(documentLayoutForm({ layoutForm: 'dashboard' })).toBe('dashboard');
      expect(documentLayoutForm({ layoutForm: 'fullscreen' })).toBe('report');
      expect(documentLayoutForm(null)).toBe('report');
      expect(documentLayoutForm('not a document')).toBe('report');
    });

    it('dashboard 的可见工具栏由运行时接管返回入口，report 与 hidden 保留宿主所有权', (): void => {
      expect(
        documentUsesRuntimeBackToolbar({
          layoutForm: 'dashboard',
          dashboardToolbar: { variant: 'compact' },
        }),
      ).toBe(true);
      expect(
        documentUsesRuntimeBackToolbar({
          layoutForm: 'report',
          dashboardToolbar: { variant: 'compact' },
        }),
      ).toBe(false);
      expect(
        documentUsesRuntimeBackToolbar({
          layoutForm: 'dashboard',
          dashboardToolbar: 'visible',
        }),
      ).toBe(true);
      expect(
        documentUsesRuntimeBackToolbar({
          layoutForm: 'dashboard',
        }),
      ).toBe(true);
      expect(
        documentUsesRuntimeBackToolbar({
          layoutForm: 'dashboard',
          dashboardToolbar: 'hidden',
        }),
      ).toBe(false);
      expect(documentUsesRuntimeBackToolbar(null)).toBe(false);
    });

    it('形态是封闭闭集，闭集外的取值被结构校验拒绝', (): void => {
      const page = dashboardPage();
      page.layoutForm = 'kiosk';
      expect(validateInternalPage(page)).toContainEqual(
        expect.objectContaining({ path: '/layoutForm' }),
      );
    });

    it('DashboardToolbar 缺省显示，6.0 可显式隐藏', (): void => {
      const visible = dashboardPage();
      const parsedVisible = parsePage(visible);
      expect(parsedVisible.ok).toBe(true);
      if (parsedVisible.ok) {
        expect(parsedVisible.page.dashboardToolbar).toBeUndefined();
      }

      const hidden = dashboardPage();
      hidden.schemaVersion = '6.5';
      hidden.dashboardToolbar = 'hidden';
      expect(validateInternalPage(hidden)).toEqual([]);
      expect(requiredMinorVersion(hidden)).toBe(0);
      const parsedHidden = parsePage(hidden);
      expect(parsedHidden.ok).toBe(true);
      if (parsedHidden.ok) {
        expect(parsedHidden.page.dashboardToolbar).toBe('hidden');
      }
    });
  });

  describe('分区叠放层', (): void => {
    it('backdrop 分区通过校验，并能被读出来', (): void => {
      const page = dashboardPage();
      expect(validateInternalPage(page)).toEqual([]);
      const parsed = parsePage(page);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(sectionBackdrop(parsed.page.sections[0])?.id).toBe('map');
    });

    it('没有 backdrop 的分区读出 undefined', (): void => {
      const page = dashboardPage();
      delete page.sections[0].components[0].layout.layer;
      const parsed = parsePage(page);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(sectionBackdrop(parsed.page.sections[0])).toBeUndefined();
    });

    it('一个分区最多一个 backdrop', (): void => {
      const page = dashboardPage();
      page.sections[0].components[1].layout.layer = 'backdrop';
      const errors = validateInternalPage(page);
      expect(errors).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/layout/layer' }),
      );
      expect(errors).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/1/layout/layer' }),
      );
    });

    it('只有 backdrop 的分区被拒绝：没有可叠放其上的组件', (): void => {
      const page = dashboardPage();
      page.sections[0].components = [page.sections[0].components[0]];
      expect(validateInternalPage(page)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components' }),
      );
    });

    it('声明 backdrop 的分区必须是 container: plain', (): void => {
      for (const container of ['card', 'panel', undefined]) {
        const page = dashboardPage();
        if (container === undefined) {
          delete page.sections[0].container;
        } else {
          page.sections[0].container = container;
        }
        expect(validateInternalPage(page)).toContainEqual(
          expect.objectContaining({ path: '/sections/0/container' }),
        );
      }
    });

    it('Tab 内的子组件不得声明叠放层：Tab 里没有分区可铺满', (): void => {
      const page = dashboardPage();
      page.sections[0].components[1] = {
        id: 'tabs',
        type: 'tabContainer',
        layout: { span: 4 },
        props: {
          defaultTab: 'one',
          tabs: [
            {
              id: 'one',
              label: '概览',
              component: {
                id: 'nested-table',
                type: 'table',
                layout: { span: 12, layer: 'backdrop' },
                data: { main: 'regions' },
                props: { columns: [{ field: 'name' }, { field: 'rate' }] },
              },
            },
          ],
        },
      };
      expect(validateInternalPage(page)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/1/props/tabs/0/component/layout/layer',
        }),
      );
    });
  });

  describe('分区受控列轨', (): void => {
    it('缺省仍为 12 列，5.3 可声明最多 12 条正整数权重轨', (): void => {
      const legacy = dashboardPage();
      expect(validateInternalPage(legacy)).toEqual([]);

      const weighted = dashboardPage();
      weighted.schemaVersion = '6.5';
      weighted.sections[0].columnTracks = [29, 29, 22];
      weighted.sections[0].components[1].layout.span = 1;
      expect(validateInternalPage(weighted)).toEqual([]);
      const parsed = parsePage(weighted);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.page.sections[0]?.columnTracks).toEqual([29, 29, 22]);
      }
    });

    it('空数组、0、负数、小数和超过 12 条都由结构校验拒绝', (): void => {
      for (const tracks of [[], [1, 0], [1, -1], [1, 1.5], Array(13).fill(1)]) {
        const page = dashboardPage();
        page.schemaVersion = '6.5';
        page.sections[0].columnTracks = tracks;
        expect(
          validateInternalPage(page).some((error): boolean =>
            error.path.startsWith('/sections/0/columnTracks'),
          ),
          JSON.stringify(tracks),
        ).toBe(true);
      }
    });

    it('非 backdrop 顶层组件不得跨出轨数，backdrop 仍可保留 span 12', (): void => {
      const page = dashboardPage();
      page.schemaVersion = '6.5';
      page.sections[0].columnTracks = [29, 29, 22];
      expect(validateInternalPage(page)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/1/layout/span' }),
      );
      expect(validateInternalPage(page)).not.toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/layout/span' }),
      );
    });
  });
});

describe('layout-compatibility', (): void => {
  const parsePage = __m_parsePage_3;
  const validate = __m_validate_2;
  const versionPolicy = __m_versionPolicy_2;
  const fixture = (name: string): RawPageFixture =>
    JSON.parse(
      readFileSync(new URL(`../fixtures/contract-valid/${name}.json`, import.meta.url), 'utf8'),
    );
  const legacyBase = (): RawPageFixture => {
    const { layout: _layout, ...base } = fixture('inline-report');
    return base;
  };

  describe('6.1 layout 兼容公开边界', (): void => {
    for (const schemaVersion of ['6.5', '6.11']) {
      for (const form of ['report', 'dashboard']) {
        it(`${schemaVersion} layoutForm ${form} 保持布局且只写新版`, (): void => {
          const input = { ...legacyBase(), schemaVersion, layoutForm: form };
          const before = canonicalizeJson(input);
          const result = normalizePageDocument(input);
          expect(result.ok).toBe(true);
          if (!result.ok) {
            throw new Error(JSON.stringify(result.errors));
          }
          const migratedVersion = form === 'dashboard' ? '6.80' : '6.119';
          expect(result.document).toEqual({
            ...legacyBase(),
            schemaVersion: schemaVersion === '6.11' ? migratedVersion : schemaVersion,
            layout: form,
          });
          expect(parsePage(input)).toEqual(parsePage(result.document));
          expect(normalizePageDocument(result.document)).toEqual(result);
          expect(canonicalizeJson(input)).toBe(before);
          expect(result.document).not.toHaveProperty('layoutForm');
        });
      }
      it(`${schemaVersion} 缺省布局规范化为 report`, (): void => {
        const result = normalizePageDocument({ ...legacyBase(), schemaVersion });
        expect(result).toMatchObject({
          ok: true,
          document: {
            schemaVersion: schemaVersion === '6.11' ? '6.119' : schemaVersion,
            layout: 'report',
          },
        });
      });
    }
    it.each(['report', 'dashboard'])('6.1 layout %s 原生可读', (layout): void => {
      const input = fixture(`layout-6-1-${layout}`);
      expect(validate(input)).toEqual([]);
      expect(normalizePageDocument(input)).toMatchObject({ ok: true, document: { ...input } });
    });
    it('旧版本不可使用新字段', (): void => {
      expect(validate({ ...fixture('layout-6-1-dashboard'), schemaVersion: '6.0' })).toEqual([
        expect.objectContaining({ type: 'SCHEMA_ERROR', path: '/schemaVersion' }),
      ]);
    });
    it.each(['report', 'dashboard'])('双字段 %s 拒绝，包括同值', (layoutForm): void => {
      expect(validate({ ...fixture('layout-6-1-dashboard'), layoutForm })).toEqual([
        expect.objectContaining({ type: 'SCHEMA_ERROR', path: '/layoutForm' }),
      ]);
    });
    it.each(['4.0', '5.5', '7.0', '06.1'])(
      '未知或非规范版本 %s 不得自动升级',
      (schemaVersion): void => {
        const input = { ...fixture('layout-6-1-dashboard'), schemaVersion };
        expect(normalizePageDocument(input)).toMatchObject({
          ok: false,
          errors: [expect.objectContaining({ path: '/schemaVersion' })],
        });
      },
    );
    it('同主版本高次版本按当前协议实检：兼容时保留原版本号，含未知新字段时拒绝', (): void => {
      const futureMinor = `${versionPolicy.major}.${versionPolicy.minor + 1}`;
      const compatible = { ...fixture('layout-6-1-dashboard'), schemaVersion: futureMinor };
      expect(normalizePageDocument(compatible)).toMatchObject({
        ok: true,
        document: { schemaVersion: futureMinor },
        errors: [],
      });
      const incompatible = { ...compatible, futureFeature: true };
      expect(normalizePageDocument(incompatible)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ path: '/schemaVersion' }),
          expect.objectContaining({ path: '/futureFeature' }),
        ]),
      });
    });
    it.each(['5.0', '5.1', '5.2', '5.3', '5.4'])(
      '%s 通过当前结构校验并规范化为当前版本的唯一写出形状',
      (schemaVersion): void => {
        const { layout: _layout, ...legacyContent } = fixture('inline-report');
        const result = normalizePageDocument({ ...legacyContent, schemaVersion });
        expect(result).toMatchObject({
          ok: true,
          document: { ...legacyContent, schemaVersion: '6.119', layout: 'report' },
        });
      },
    );
    it('5.4 的完整站内导航规范化为 6.x 普通 URL 导航，且不改写输入', (): void => {
      const document = {
        schemaVersion: '5.4',
        id: 'legacy',
        dataSources: {
          values: {
            fields: {
              code: { type: 'string', role: 'dimension' },
              amount: { type: 'number', role: 'measure' },
            },
            source: { type: 'inline', rows: [{ code: 'CN', amount: 1 }] },
          },
        },
        filters: [{ id: 'region', type: 'dimension', dimension: 'region', default: ['CN'] }],
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'chart',
                type: 'barChart',
                layout: { span: 12 },
                data: { main: 'values' },
                props: {
                  categoryField: 'code',
                  series: [{ field: 'amount' }],
                  actions: [
                    {
                      on: 'click',
                      navigate: {
                        page: 'detail',
                        carryFilters: ['region'],
                        setFilters: { targetRegion: 'code' },
                        setParams: { projectCode: { data: 'main', field: 'code' } },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const before = canonicalizeJson(document);
      const result = normalizePageDocument(document);
      if (!result.ok) {
        throw Error(JSON.stringify(result.errors));
      }
      expect(result).toMatchObject({
        ok: true,
        document: {
          schemaVersion: '6.119',
          layout: 'report',
          sections: [
            {
              components: [
                {
                  props: {
                    actions: [
                      {
                        navigate: {
                          href: '/pages/detail',
                          query: {
                            region: { source: 'filter', id: 'region' },
                            targetRegion: { source: 'row', field: 'code' },
                            projectCode: { source: 'row', field: 'code' },
                          },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      });
      expect(canonicalizeJson(document)).toBe(before);
    });
    it.each(['grouped-fields-page', 'params-page', 'query-dashboard'])(
      '规范化 %s 不物化业务字段/引用/原始行且支持 Proxy',
      (name): void => {
        const input = fixture(name);
        const before: typeof input = JSON.parse(JSON.stringify(input));
        const result = normalizePageDocument(new Proxy(input, {}));
        expect(result.ok).toBe(true);
        if (!result.ok) {
          throw new Error(JSON.stringify(result.errors));
        }
        const {
          schemaVersion: _version,
          layoutForm: _old,
          layout: _new,
          ...content
        } = result.document;
        const {
          schemaVersion: _inputVersion,
          layoutForm: _inputOld,
          layout: _inputNew,
          ...original
        } = before;
        expect(content).toEqual(original);
        expect(input).toEqual(before);
        expect(validate(result.document)).toEqual([]);
      },
    );
  });
});

describe('layout-migration-cli', (): void => {
  const dir = mkdtempSync(join(tmpdir(), 'layout-migration-'));
  const cli = resolve('tools/scripts/migrate-layout.ts');
  afterAll((): void => rmSync(dir, { recursive: true, force: true }));

  it.each(['report', 'dashboard'])(
    'CLI追加迁移%s且原文不变，重复规范化一致',
    (layoutForm): void => {
      const input = resolve(
        `packages/page/fixtures/contract-valid/legacy-layout-${layoutForm}.json`,
      );
      const before = readFileSync(input, 'utf8');
      const output = join(dir, `${layoutForm}.json`);
      execFileSync(process.execPath, ['--import', 'tsx', cli, input, output]);
      const normalized: RawPageFixture = JSON.parse(readFileSync(output, 'utf8'));
      expect(normalized).toMatchObject({ schemaVersion: '6.5', layout: layoutForm });
      expect(normalized).not.toHaveProperty('layoutForm');
      expect(normalized.dataSources).toEqual(JSON.parse(before).dataSources);
      expect(readFileSync(input, 'utf8')).toBe(before);
      const again = join(dir, `${layoutForm}-again.json`);
      execFileSync(process.execPath, ['--import', 'tsx', cli, output, again]);
      expect(readFileSync(again, 'utf8')).toBe(readFileSync(output, 'utf8'));
      for (const target of [input, output]) {
        const saved = readFileSync(target, 'utf8');
        expect(
          spawnSync(process.execPath, ['--import', 'tsx', cli, input, target]).status,
        ).not.toBe(0);
        expect(readFileSync(target, 'utf8')).toBe(saved);
      }
    },
    30_000,
  );

  it.each(['7.0', '6.4', 'bad'])('CLI拒绝%s且不留下输出', (schemaVersion): void => {
    const input = join(dir, `bad-${schemaVersion}.json`);
    const output = join(dir, `bad-${schemaVersion}-output.json`);
    writeFileSync(input, JSON.stringify({ schemaVersion }));
    expect(spawnSync(process.execPath, ['--import', 'tsx', cli, input, output]).status).not.toBe(0);
    expect(existsSync(output)).toBe(false);
    expect(JSON.parse(readFileSync(input, 'utf8'))).toEqual({ schemaVersion });
  });
});

describe('layout-strict-zero-usage', (): void => {
  /**
   * 组件 `layout` 补 `.strict()` 是一次**收紧**,按 ADR-0051 的例外行使:
   * 从未被行使的开放面可以按次版本收紧。例外的第二条判据要求零使用由测试
   * 或脚本证明、并随收紧一并落地——本文件就是那份证明。
   *
   * 扫描口径按判据一:`pages/` 下的全部存量页面文档,加 `packages/*​/fixtures/`
   * 下的全部校验样例。模板引用与冻结报告指向的已发布修订当前都由这些文档
   * 承载(仓内还没有独立的修订存档),因此同一份扫描即覆盖三者。
   */

  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, '../../..');
  const pagesDir = path.join(repoRoot, 'pages');
  const packagesDir = path.join(repoRoot, 'packages');

  /** `layout` 上今天允许的全部键;与 `componentLayoutZ` 的形状同源。 */
  const declaredLayoutKeys = Object.keys(componentLayoutZ.shape);
  const metricLayoutKeys = Object.keys(metricCardComponentZ.shape.layout.shape);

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

  /** 文档里每一处 `layout` 对象的键;不认组件类型,只按属性名找。 */
  function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function layoutKeysIn(
    value: unknown,
    at = '',
  ): Array<{ path: string; key: string; componentType: unknown }> {
    if (Array.isArray(value)) {
      return value.flatMap(
        (item: unknown, index): Array<{ path: string; key: string; componentType: unknown }> =>
          layoutKeysIn(item, `${at}/${index}`),
      );
    }
    if (typeof value !== 'object' || value === null) {
      return [];
    }
    return Object.entries(value).flatMap(
      ([key, child]): Array<{ path: string; key: string; componentType: unknown }> => {
        const childPath = `${at}/${key}`;
        const own =
          key === 'layout' && isPlainRecord(child)
            ? Object.keys(child).map(
                (layoutKey): { path: string; key: string; componentType: unknown } => ({
                  path: childPath,
                  key: layoutKey,
                  componentType: (value as Record<string, unknown>).type,
                }),
              )
            : [];
        return [...own, ...layoutKeysIn(child, childPath)];
      },
    );
  }

  function unknownLayoutKeysInFile(file: string): string[] {
    const document: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return layoutKeysIn(document)
      .filter(
        (usage): boolean =>
          !(
            usage.componentType === 'metricCard' ? metricLayoutKeys : declaredLayoutKeys
          ).includes(usage.key),
      )
      .map((usage): string => `${path.relative(repoRoot, file)}${usage.path}/${usage.key}`);
  }

  describe('layout 补 strict：ADR-0051 例外的零使用证明', (): void => {
    const scanned = [...jsonFilesIn(pagesDir), ...fixtureFiles()];

    it('扫描口径覆盖存量页面文档与全部校验样例', (): void => {
      expect(jsonFilesIn(pagesDir).length).toBeGreaterThan(0);
      expect(fixtureFiles().length).toBeGreaterThan(0);
    });

    it('没有任何文档在 layout 上写过未声明的键', (): void => {
      const unknown = scanned.flatMap(unknownLayoutKeysInFile);
      expect(unknown).toEqual([]);
    });

    it('收紧生效：写错的键名不再静默通过', (): void => {
      const page = {
        schemaVersion: '6.5',
        id: 'layout-strict-probe',
        dataSources: {},
        sections: [
          {
            id: 'body',
            components: [
              {
                id: 'note',
                type: 'text',
                layout: { span: 12, spans: 6 },
                props: { body: '说明' },
              },
            ],
          },
        ],
      };
      expect(validateInternalPage(page)).toContainEqual(
        expect.objectContaining({ path: '/sections/0/components/0/layout/spans' }),
      );
    });
  });
});

describe('section-navigation', (): void => {
  type Page = __m_Page_2;
  const validate = __m_validate_3;
  const fixture = (): Page => ({
    schemaVersion: '6.12',
    id: 'sections',
    dataSources: {},
    sectionGroups: [
      { id: 'a', label: '组A', sectionIds: ['a'] },
      { id: 'b', label: '组B', sectionIds: ['b'] },
    ],
    defaultSectionGroup: 'a',
    sectionAnchors: [{ sectionId: 'b', label: '内容B' }],
    sections: ['a', 'b', 'common'].map((id): Page['sections'][number] => ({
      id,
      components: [{ id: `${id}-text`, type: 'text', layout: { span: 12 }, props: { body: id } }],
    })),
  });
  describe('6.12 内容分区引用', (): void => {
    it('入口参数属于内容组初始化消费者', (): void => {
      const page = fixture();
      page.params = [{ id: 'tab', type: 'string', required: false, default: 'b' }];
      page.sectionGroupParam = 'tab';
      expect(validate(page)).toEqual([]);
    });
    it('有限组与锚点可校验；6.11不能行使新能力', (): void => {
      const page = fixture();
      expect(validate(page)).toEqual([]);
      page.schemaVersion = '6.11';
      expect(validate(page).some((error): boolean => error.message.includes('6.12'))).toBe(true);
    });
    it.each(['missing', 'duplicate', 'default', 'anchor'])('拒绝无效引用 %s', (kind): void => {
      const page = fixture();
      if (kind === 'missing') {
        requiredFixture(page.sectionGroups, 'sectionGroups')[0].sectionIds = ['missing'];
      }
      if (kind === 'duplicate') {
        requiredFixture(page.sectionGroups, 'sectionGroups')[1].sectionIds = ['a'];
      }
      if (kind === 'default') {
        page.defaultSectionGroup = 'missing';
      }
      if (kind === 'anchor') {
        requiredFixture(page.sectionAnchors, 'sectionAnchors')[0].sectionId = 'missing';
      }
      expect(validate(page).length).toBeGreaterThan(0);
    });
  });
});

describe('tab-mixed-content', (): void => {
  const validate = __m_validate_4;
  describe('Tab content contract', (): void => {
    for (const type of [
      'filterGroup',
      'button',
      'table',
      'metricCard',
      'barChart',
      'lineChart',
      'pieChart',
      'mapChart',
      'gauge',
      'compositeCard',
      'categoryBreakdown',
      'rankingCard',
      'rankingDetailCard',
      'keyValuePanel',
      'text',
      'fieldText',
      'aiSummary',
    ]) {
      it(`accepts ${type} through the same complete page validator`, (): void => {
        const page: unknown = JSON.parse(
          readFileSync(
            new URL(
              `../fixtures/contract-valid/tab-content-${type.toLowerCase()}.json`,
              import.meta.url,
            ),
            'utf8',
          ),
        );
        expect(validate(page)).toEqual([]);
      });
    }
    it('rejects headers, nested Tabs, a backdrop and an insufficient capability version', (): void => {
      for (const component of [
        { id: 'header', type: 'reportHeader', layout: { span: 12 }, props: { title: '非法页头' } },
        structuredClone(mixedTabs.sections[0].components[0]),
      ]) {
        const page = structuredClone(mixedTabs) as {
          sections: Array<{
            components: Array<{ props: { tabs: Array<{ components: unknown[] }> } }>;
          }>;
        };
        page.sections[0].components[0].props.tabs[0].components = [component];
        expect(validate(page).length).toBeGreaterThan(0);
      }
      const backdrop = structuredClone(mixedTabs) as {
        sections: Array<{
          components: Array<{
            props: { tabs: Array<{ components: Array<{ layout: { layer?: string } }> }> };
          }>;
        }>;
      };
      backdrop.sections[0].components[0].props.tabs[0].components[0].layout.layer = 'backdrop';
      expect(
        validate(backdrop).some((error): boolean => error.path.endsWith('/layout/layer')),
      ).toBe(true);
      expect(validate({ ...mixedTabs, schemaVersion: '6.31' }).length).toBeGreaterThan(0);
    });
    it('rejects malformed raw Tab entries without throwing from guided diagnostics', (): void => {
      const malformed = structuredClone(mixedTabs) as {
        sections: Array<{ components: Array<{ props: { tabs: unknown[] } }> }>;
      };
      malformed.sections[0].components[0].props.tabs = [
        null,
        4,
        { id: 'bad', components: 'invalid' },
      ];
      expect((): TypedError[] => validate(malformed)).not.toThrow();
      expect(validate(malformed).length).toBeGreaterThan(0);
    });
    it('restores only declared Tabs and preserves other URL inputs across several containers', (): void => {
      const result = parsePageInput(mixedTabs);
      if (!result.ok) {
        throw Error(JSON.stringify(result.errors));
      }
      expect(initialTabSelections(result.page, 'tab.analysis=details')).toEqual({
        analysis: 'details',
      });
      expect(initialTabSelections(result.page, 'tab.analysis=missing')).toEqual({
        analysis: 'overview',
      });
      expect(
        new URLSearchParams(
          tabSearch('revision=123&orders-region=CN&tab.other=two', { analysis: 'details' }),
        ).get('tab.other'),
      ).toBe('two');
    });
  });
});

describe('tab-url-initialization', (): void => {
  const fixture = __m_fixture_2;
  const parsePage = __m_parsePage_4;
  describe('Tab URL 初始化协议', (): void => {
    it('完整来源页和目标页合法，声明需要 6.33，旧页面保持可读', (): void => {
      expect(parsePage(tabSource).ok).toBe(true);
      expect(parsePage(fixture).ok).toBe(true);
      expect(parsePage({ ...fixture, schemaVersion: '6.32' }).ok).toBe(false);
      expect(parsePage({ ...fixture, schemaVersion: '5.4' }).ok).toBe(false);
      const legacy = structuredClone(fixture);
      legacy.schemaVersion = '6.32';
      legacy.sections[0].components.forEach((component): boolean =>
        Reflect.deleteProperty(component.props, 'initialTabUrlParam'),
      );
      expect(parsePage(legacy).ok).toBe(true);
    });

    it('参数名不能为空，defaultTab 仍须引用已声明页签', (): void => {
      for (const change of [{ initialTabUrlParam: '' }, { defaultTab: 'missing' }]) {
        const document = structuredClone(fixture);
        Object.assign(document.sections[0].components[0].props, change);
        expect(parsePage(document).ok).toBe(false);
      }
    });

    it('拒绝两个容器和页面参数、筛选器（含别名、范围分量）的 URL 名称冲突', (): void => {
      const cases = [
        { params: { display: [{ id: 'sales-tab', type: 'string', value: 'detail' }] } },
        { filters: [{ id: 'sales-tab', type: 'search' }] },
        { filters: [{ id: 'other', type: 'search', urlParams: { value: 'sales-tab' } }] },
        { filters: [{ id: 'other', type: 'numberRange', urlParams: { from: 'sales-tab' } }] },
      ];
      for (const change of cases) {
        const document = structuredClone({ ...fixture, ...change });
        if ('params' in change) {
          Object.assign(document.sections[0].components[0].props, {
            title: { param: 'sales-tab' },
          });
        }
        const result = parsePage(document);
        expect(result.ok).toBe(false);
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            path: '/sections/0/components/0/props/initialTabUrlParam',
            message: 'URL 参数名重复:sales-tab',
          }),
        );
      }
      const duplicate = structuredClone(fixture);
      duplicate.sections[0].components[1].props.initialTabUrlParam = 'sales-tab';
      expect(parsePage(duplicate).errors).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/1/props/initialTabUrlParam',
          message: 'URL 参数名重复:sales-tab',
        }),
      );
    });
  });
});

describe('navigate', (): void => {
  const parsePage = __m_parsePage_5;
  const source = (): RawPageFixture =>
    JSON.parse(
      readFileSync(new URL('../fixtures/contract-valid/params-page.json', import.meta.url), 'utf8'),
    );
  it('5.4 作为兼容读取版本可进入当前解析边界', (): void => {
    const doc = source();
    doc.schemaVersion = '5.4';
    expect(parsePage(doc).ok).toBe(true);
  });
  describe('源侧导航校验', (): void => {
    it('合法外部 URL 不要求目标在本仓', (): void => {
      const doc = source();
      doc.sections.push({
        id: 'external',
        components: [
          {
            id: 'external-link',
            type: 'text',
            layout: { span: 12 },
            props: { links: [{ label: '外部', href: 'https://external.example/detail' }] },
          },
        ],
      });
      expect(parsePage(doc).errors).toEqual([]);
    });
    it.each([
      [{ source: 'row', field: 'missing' }, '/field'],
      [{ source: 'param', id: 'missing' }, '/id'],
      [{ source: 'filter', id: 'missing' }, '/id'],
    ])('文本链接校验来源 %j', (binding, suffix): void => {
      const doc = source();
      doc.sections.push({
        id: 'external',
        components: [
          {
            id: 'external-link',
            type: 'text',
            layout: { span: 12 },
            props: { links: [{ label: '详情', href: '/detail', query: { code: binding } }] },
          },
        ],
      });
      const result = parsePage(doc);
      expect(result.ok).toBe(false);
      expect(result.errors.some((e): boolean => e.path.endsWith(`/query/code${suffix}`))).toBe(
        true,
      );
    });
    it('页面参数仅被导航消费也合法，且不会被文本物化替换', (): void => {
      const doc = {
        schemaVersion: '6.5',
        id: 'link-page',
        params: [{ id: 'code', type: 'string', required: true }],
        dataSources: {},
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'link',
                type: 'text',
                layout: { span: 12 },
                props: {
                  links: [
                    {
                      label: '详情',
                      href: '/detail',
                      query: { code: { source: 'param', id: 'code' } },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const result = parsePage(doc);
      expect(result.errors).toEqual([]);
      if (result.ok) {
        expect(result.page.sections[0]?.components[0]?.props).toEqual(
          doc.sections[0].components[0].props,
        );
      }
    });
  });
  it('迁移需要显式部署地址，保留原文档，产出新版本', (): void => {
    const old = {
      schemaVersion: '5.4',
      id: 'source',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'text',
              type: 'text',
              layout: { span: 12 },
              props: { links: [{ label: '目标', page: 'target' }] },
            },
          ],
        },
      ],
    };
    expect((): Record<string, unknown> => migrateURLNavigation(old, {})).toThrow('部署 URL 映射');
    const next = migrateURLNavigation(old, { target: '../target.html' });
    expect(next.schemaVersion).toBe('6.0');
    expect(next.sections).toEqual([
      {
        id: 'main',
        components: [
          {
            id: 'text',
            type: 'text',
            layout: { span: 12 },
            props: { links: [{ label: '目标', href: '../target.html' }] },
          },
        ],
      },
    ]);
    expect(old.schemaVersion).toBe('5.4');
  });
});
