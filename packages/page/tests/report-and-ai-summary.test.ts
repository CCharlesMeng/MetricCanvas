import type { RawPageFixture } from './fixtures/raw-page';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  AiSummaryComponent,
  CompositeCardComponent,
  Component,
  ReportHeaderComponent,
} from '../src/page-types';
import { pageFiles, pageFilesById } from '../../../tools/scripts/page-files.mjs';
import {
  componentCatalog,
  validate,
  type Page,
  aiSummaryRelatedData,
  flattenPageComponents,
  normalizePageDocument as normalizeInternalPage,
  parsePage as parseInternalPage,
  derivePageCapabilities,
} from '../src/internal';
import regionReport from '../fixtures/contract-valid/report-ai-summary-regions.json';
import legacySummary from '../fixtures/contract-valid/report-ai-summary.json';
import __m_fixture_2 from '../fixtures/contract-valid/report-ai-summary.json';
import { automaticQueryTableSources } from '../../data-execution/src/source-program/table-pagination';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import mixedPage from '../fixtures/contract-valid/mixed-page.json';
import queryDashboard from '../fixtures/contract-valid/query-dashboard.json';
import __m_fixture_3 from '../fixtures/contract-valid/report-date-filters-page.json';
import {
  applyPageParamSelection,
  extractPageParams,
  parsePage as __m_parsePage_2,
  resolvePageParams,
  parsePage as __m_parsePage_3,
  normalizePageDocument as __m_normalizePageDocument_2,
  parsePage as __m_parsePage_4,
  parsePage as __m_parsePage_5,
  normalizePageDocument as __m_normalizePageDocument_3,
} from '../src';
import { runPageParameterProgram } from '../src/params/parameter-program';
import { validateCalendarTimeRange } from '../src/filters/filter';
import __m_fixture_4 from '../fixtures/contract-valid/report-export-buttons.json';
import longFixture from '../../embed/tests/fixtures/report-png-long-export.json';
import __m_legacy_2 from '../fixtures/contract-valid/report-png-export.json';
import fallback from '../fixtures/contract-valid/report-export-scale-fallback.json';
import __m_fixture_5 from '../fixtures/compat/report-pdf-export.json';
import __m_fixture_6 from '../fixtures/contract-valid/text-composition-page.json';
import { collectFilterTextValueReferences } from '../src/filters/filter-text-value';
import { resolveParamTextValues, resolveTextValues } from '../src/params/text-value';
import { requiredFixture } from './fixtures/required-fixture';

describe('flow-report-components', (): void => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pagesDir = path.resolve(here, '../../../pages');

  interface MutableFlowComponentFixture {
    [key: string]: unknown;
    id: string;
    type: string;
    props: {
      [key: string]: unknown;
      series?: Array<{ field: string; label?: string; role?: string }>;
      categoryField?: string;
      badgeFields?: string[];
      descriptionField?: string;
      pageSize?: number;
    };
  }

  interface FlowComponentsFixture {
    [key: string]: unknown;
    sections: Array<{
      [key: string]: unknown;
      components: MutableFlowComponentFixture[];
    }>;
  }

  function flowComponentsDataSources(): Record<string, unknown> {
    return {
      trend: {
        fields: {
          month: { type: 'string', role: 'dimension' },
          coreActual: { type: 'number', role: 'measure', nullable: true },
          communicationActual: { type: 'number', role: 'measure', nullable: true },
          coreForecast: { type: 'number', role: 'measure', nullable: true },
          communicationForecast: { type: 'number', role: 'measure', nullable: true },
        },
        source: {
          type: 'inline',
          rows: [
            {
              month: '1月',
              coreActual: 800,
              communicationActual: 300,
              coreForecast: null,
              communicationForecast: null,
            },
            {
              month: '3月',
              coreActual: null,
              communicationActual: null,
              coreForecast: 840,
              communicationForecast: 320,
            },
          ],
        },
      },
      ranking: {
        fields: {
          customer: { type: 'string', role: 'dimension' },
          customerType: { type: 'string', role: 'dimension', nullable: true },
          customerLevel: { type: 'string', role: 'dimension', nullable: true },
          revenue: { type: 'number', role: 'measure' },
          change: { type: 'number', role: 'measure' },
          description: { type: 'string', role: 'dimension' },
        },
        source: {
          type: 'inline',
          rows: [
            {
              customer: '客户B',
              customerType: 'SMB',
              customerLevel: '卓越',
              revenue: 2_000_000,
              change: 12.5,
              description: '云通信流水增长',
            },
          ],
        },
      },
    };
  }

  function flowComponentsPage(): FlowComponentsFixture {
    return {
      schemaVersion: '6.5',
      id: 'flow-components-contract',
      dataSources: flowComponentsDataSources(),
      sections: [
        {
          id: 'flow',
          components: [
            {
              id: 'trend',
              type: 'barChart',
              layout: { span: 12 },
              data: { main: 'trend' },
              props: {
                categoryField: 'month',
                stacked: true,
                series: [
                  { field: 'coreActual', label: 'Core流水', role: 'actual' },
                  { field: 'communicationActual', label: '云通信流水', role: 'actual' },
                  { field: 'coreForecast', label: 'Core流水(预测)', role: 'forecast' },
                  {
                    field: 'communicationForecast',
                    label: '云通信流水(预测)',
                    role: 'forecast',
                  },
                ],
              },
            },
            {
              id: 'ranking',
              type: 'rankingDetailCard',
              layout: { span: 6 },
              data: { main: 'ranking' },
              props: {
                title: 'TOP增长流水客户',
                tone: 'positive',
                nameField: 'customer',
                valueField: { data: 'main', field: 'revenue', format: 'compact-wan-0' },
                changeField: { data: 'main', field: 'change', format: 'percent-1' },
                badgeFields: ['customerType', 'customerLevel'],
                descriptionField: 'description',
              },
            },
          ],
        },
      ],
    };
  }

  describe('流水报告公共组件契约', (): void => {
    it('接受实际/预测柱与详细排行，并把详细排行登记进组件目录', (): void => {
      expect(validate(flowComponentsPage())).toEqual([]);
      expect(
        componentCatalog.find((entry): boolean => entry.type === 'rankingDetailCard'),
      ).toMatchObject({
        title: 'optional',
        defaultSpan: 6,
        requiredProps: ['nameField', 'valueField'],
        authoringShape: {
          bindsData: true,
          dimensions: { min: 1 },
          measures: { min: 1 },
        },
      });
    });

    it('拒绝非法柱系列 role，且 lineChart 不获得该扩展字段', (): void => {
      const invalidRole = flowComponentsPage();
      requiredFixture(invalidRole.sections[0].components[0].props.series, 'series')[0].role =
        'projection';
      expect(validate(invalidRole)).not.toEqual([]);

      const lineWithRole = flowComponentsPage();
      const line = lineWithRole.sections[0].components[0];
      line.type = 'lineChart';
      line.props = {
        xField: line.props.categoryField,
        series: [{ field: 'coreActual', role: 'actual' }],
      };
      expect(validate(lineWithRole)).not.toEqual([]);
    });

    it('严格拒绝详细排行未知字段、三个徽标和缺失字段绑定', (): void => {
      const unknownProp = flowComponentsPage();
      unknownProp.sections[0].components[1].props.pageSize = 5;
      expect(validate(unknownProp)).not.toEqual([]);

      const tooManyBadges = flowComponentsPage();
      tooManyBadges.sections[0].components[1].props.badgeFields = [
        'customerType',
        'customerLevel',
        'description',
      ];
      expect(validate(tooManyBadges)).not.toEqual([]);

      const missingBinding = flowComponentsPage();
      missingBinding.sections[0].components[1].props.descriptionField = 'missingDescription';
      expect(validate(missingBinding)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: expect.stringContaining('/descriptionField') }),
        ]),
      );
    });

    it('拒绝越过报告统计月的实际/预测柱数据', (): void => {
      const source: RawPageFixture<{
        'overall-monthly-trend': { source: { initial: { rows: Array<Record<string, unknown>> } } };
      }> = JSON.parse(
        readFileSync(
          requiredFixture(
            pageFilesById(pagesDir).get('flow-analysis-report'),
            'flow-analysis-report',
          ),
          'utf8',
        ),
      );
      const pastForecast = structuredClone(source);
      pastForecast.dataSources['overall-monthly-trend'].source.initial.rows[0]['core-forecast'] = 1;
      expect(validate(pastForecast)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.stringContaining('统计月及之前不得提供预测系列'),
          }),
        ]),
      );

      const futureActual = structuredClone(source);
      futureActual.dataSources['overall-monthly-trend'].source.initial.rows[2]['core-actual'] = 1;
      expect(validate(futureActual)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.stringContaining('统计月之后不得提供实际系列'),
          }),
        ]),
      );
    });

    it('存量正式页面继续通过当前 Schema', (): void => {
      const pages = pageFiles(pagesDir);
      expect(pages.length).toBeGreaterThanOrEqual(5);
      for (const name of pages) {
        const document: unknown = JSON.parse(readFileSync(path.join(pagesDir, name), 'utf8'));
        expect(validate(document), name).toEqual([]);
      }
    });
  });
});

describe('ai-summary', (): void => {
  interface SummaryFixture {
    sections: Array<{
      components: Array<{ data?: { main: string }; props: { promptTemplate?: string } }>;
    }>;
  }

  function document(): Page {
    return {
      schemaVersion: '6.5',
      id: 'risk-summary',
      dataSources: {
        risks: {
          fields: {
            office: { type: 'string', role: 'dimension' },
            missing: { type: 'number', role: 'measure' },
          },
          source: {
            type: 'inline',
            rows: [{ office: '北京代表处', missing: 5 }],
          },
        },
      },
      sections: [
        {
          id: 'risk',
          components: [
            {
              id: 'summary',
              type: 'aiSummary',
              layout: { span: 12 },
              props: {
                title: '风险总结',
                promptTemplate: '只根据输入数据总结。',
                relatedData: {
                  risk: {
                    source: 'risks',
                    description: '各代表处风险数据',
                    fields: [
                      { field: 'office', term: '代表处' },
                      { field: 'missing', term: '未开展客户数' },
                    ],
                  },
                },
              },
            },
          ],
        },
      ],
    };
  }

  describe('AI 总结组件契约', (): void => {
    it('接受无 data 槽、显式声明关联数据的组件', (): void => {
      const page = document();
      expect(validate(page)).toEqual([]);
      expect(page.sections[0]?.components[0]?.type).toBe('aiSummary');
    });

    it('拒绝 data 槽和空 promptTemplate', (): void => {
      const withData = structuredClone(document()) as SummaryFixture;
      withData.sections[0].components[0].data = { main: 'risks' };
      expect(validate(withData)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/0/data',
            message: expect.stringContaining('未定义字段'),
          }),
        ]),
      );

      const emptyPrompt = structuredClone(document()) as SummaryFixture;
      emptyPrompt.sections[0].components[0].props.promptTemplate = '';
      expect(validate(emptyPrompt)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/0/props/promptTemplate',
          }),
        ]),
      );

      emptyPrompt.sections[0].components[0].props.promptTemplate = '   ';
      expect(validate(emptyPrompt)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/0/props/promptTemplate',
          }),
        ]),
      );
    });

    it('拒绝未知关联数据源和字段', (): void => {
      const unknownSource = structuredClone(document());
      const summary = unknownSource.sections[0].components[0];
      if (summary.type !== 'aiSummary') {
        throw new Error('测试文档类型错误');
      }
      requiredFixture(summary.props.relatedData, 'relatedData').risk.source = 'missing-source';
      expect(validate(unknownSource)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/0/props/relatedData/risk/source',
            message: expect.stringContaining('未知数据源'),
          }),
        ]),
      );

      const unknownField = structuredClone(document());
      const fieldSummary = unknownField.sections[0].components[0];
      if (fieldSummary.type !== 'aiSummary') {
        throw new Error('测试文档类型错误');
      }
      requiredFixture(fieldSummary.props.relatedData, 'relatedData').risk.fields[0].field =
        'unknown';
      expect(validate(unknownField)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/0/props/relatedData/risk/fields/0/field',
            message: expect.stringContaining('不在数据源'),
          }),
        ]),
      );
    });

    it('拒绝重复字段和冲突的术语映射', (): void => {
      const duplicate = structuredClone(document());
      const summary = duplicate.sections[0].components[0];
      if (summary.type !== 'aiSummary') {
        throw new Error('测试文档类型错误');
      }
      requiredFixture(summary.props.relatedData, 'relatedData').risk.fields.push({
        field: 'office',
        term: '代表处',
      });
      expect(validate(duplicate)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining('关联字段重复') }),
        ]),
      );

      const conflict = structuredClone(document());
      const conflictSummary = conflict.sections[0].components[0];
      if (conflictSummary.type !== 'aiSummary') {
        throw new Error('测试文档类型错误');
      }
      requiredFixture(conflictSummary.props.relatedData, 'relatedData').other = {
        source: 'risks',
        description: '其他数据',
        fields: [{ field: 'office', term: '区域' }],
      };
      expect(validate(conflict)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining('术语映射冲突') }),
        ]),
      );
    });
  });
});

describe('ai-summary-regions', (): void => {
  function setup(): Page {
    const result = parseInternalPage(regionReport);
    if (!result.ok) {
      throw Error(JSON.stringify(result.errors));
    }
    return result.page;
  }
  function summary(page: Page, id: string): AiSummaryComponent {
    const component = flattenPageComponents(page).find((candidate): boolean => candidate.id === id);
    if (component?.type !== 'aiSummary') {
      throw Error(`Missing summary ${id}`);
    }
    return component;
  }
  function sources(page: Page, id: string, tabs = {}): string[] {
    return Object.keys(aiSummaryRelatedData(page, summary(page, id).props, tabs, id));
  }
  function card(page: Page, id = 'left-card'): CompositeCardComponent {
    const component = flattenPageComponents(page).find((candidate): boolean => candidate.id === id);
    if (component?.type !== 'compositeCard') {
      throw Error('Missing card');
    }
    return component;
  }

  describe('AI summary composition and explicit container scope', (): void => {
    it('accepts the same feature page used by Playground, with independent, section, card and Tab summaries', (): void => {
      expect(validate(regionReport)).toEqual([]);
      const page = setup();
      expect(sources(page, 'page-ai')).toEqual(['comparison', 'usage']);
      expect(sources(page, 'section-ai')).toEqual(['usage']);
      expect(sources(page, 'left-card-summary')).toEqual(['usage']);
      expect(sources(page, 'right-card-summary')).toEqual(['comparison']);
      expect(sources(page, 'tab-usage-ai')).toEqual(['usage']);
      expect(sources(page, 'tab-comparison-ai')).toEqual(['comparison']);
    });
    it('deduplicates siblings, ignores other summaries and never infers scope from placement alone', (): void => {
      const page = setup();
      const ai = summary(page, 'left-card-summary');
      card(page).props.components.unshift({
        ...ai,
        id: 'sibling-ai',
        props: { relatedDataSources: ['unreferenced'], promptTemplate: 'other' },
      });
      expect(sources(page, ai.id)).toEqual(['usage']);
      delete ai.props.scope;
      expect(aiSummaryRelatedData(page, ai.props, {}, ai.id)).toEqual({});
      expect(validate(page).some((error): boolean => error.message.includes('动态生成需要'))).toBe(
        true,
      );
    });
    it('rejects ambiguous scope with a stable path, while body still bypasses generation configuration', (): void => {
      const page = setup();
      const ai = summary(page, 'left-card-summary');
      ai.props.relatedDataSources = ['missing'];
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/sections/3/components/0/props/components/0/props/scope',
          message: '所在区域 scope 不能与其他分析范围同时声明',
        }),
      );
      ai.props.body = '已有正文';
      expect(validate(page)).toEqual([]);
      expect(sources(page, ai.id)).toEqual([]);
    });
    it('rejects the new contract below 6.58, including summaries with body in a composite card', (): void => {
      const page = setup();
      summary(page, 'left-card-summary').props = { body: '已有正文' };
      expect(
        validate({ ...page, schemaVersion: '6.55' }).some((error): boolean =>
          error.message.includes('6.58'),
        ),
      ).toBe(true);
    });
    it('keeps original nesting restrictions and disallows a container inside a composite card', (): void => {
      const page = setup();
      const parent = card(page);
      Object.assign(parent.props.components[1], {
        type: 'compositeCard',
        props: { components: [] },
      });
      expect(validate(page).some((error): boolean => error.message.includes('组合卡'))).toBe(true);
    });
    it('counts the summary as a query-table consumer and does not infer query pagination ownership', (): void => {
      const page = setup();
      const section = page.sections[2];
      const table = section.components.find((component): boolean => component.type === 'table');
      if (table?.type !== 'table') {
        throw Error('Missing table');
      }
      page.sections = [section];
      const source = page.dataSources.usage;
      source.fields = {
        month: { type: 'string', role: 'dimension', queryField: 'month' },
        tokens: { type: 'number', role: 'measure', queryField: 'tokens' },
      };
      source.source = {
        type: 'query',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['month'],
                output_metrics: ['tokens'],
                order: { offset: 0, limit: 20 },
              },
            ],
          },
        },
      };
      table.props.pagination = { mode: 'query' };
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/2/data/main',
          message: '查询分页表格必须独占页面数据源 usage，当前引用 2 次',
        }),
      );
      delete table.props.pagination;
      expect(automaticQueryTableSources(page).has('usage')).toBe(false);
      summary(page, 'section-ai').props.body = '已有正文';
      expect(automaticQueryTableSources(page).has('usage')).toBe(true);
    });
  });

  describe('top-first summary structure', (): void => {
    it('rejects summaries below content without mutating or reordering the source', (): void => {
      const page = setup();
      card(page).props.components.reverse();
      const before = structuredClone(page);
      expect(validate(page)).toContainEqual(
        expect.objectContaining({
          path: '/sections/3/components/0/props/components/2',
          message: expect.stringContaining('区域内容顶部'),
        }),
      );
      expect(page).toEqual(before);
    });
    it('rejects independent summaries after page content, and preserves header placement', (): void => {
      const page = setup();
      const summarySection = page.sections.splice(1, 1)[0];
      page.sections.push(summarySection);
      expect(validate(page).some((error): boolean => error.message.includes('页面正文顶部'))).toBe(
        true,
      );
    });
    it('requires full width, supports weighted section tracks, and rejects a summary backdrop', (): void => {
      const page = setup();
      const section = page.sections[2];
      page.sections = [section];
      section.columnTracks = [1, 2, 1];
      section.components.forEach((component): void => {
        component.layout.span = 3;
      });
      expect(validate(page)).toEqual([]);
      section.components[0].layout.span = 2;
      expect(
        validate(page).some((error): boolean => error.message.includes('占满所属区域 3 列')),
      ).toBe(true);
      section.components[0].layout = { span: 3, layer: 'backdrop' };
      expect(
        validate(page).some((error): boolean => error.message.includes('不能声明铺底层')),
      ).toBe(true);
    });
    it('keeps legacy order readable but refuses to write a new-version document with that order', (): void => {
      const unordered = structuredClone(legacySummary);
      unordered.sections[2].components.reverse();
      unordered.sections[3].components.reverse();
      expect(validate(unordered)).toEqual([]);
      expect(normalizeInternalPage(unordered).ok).toBe(false);
      const ordered = structuredClone(legacySummary);
      const result = normalizeInternalPage(ordered);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(validate(result.document)).toEqual([]);
      }
    });
    it('accepts consecutive summaries at the top of one container', (): void => {
      const page = setup();
      const ai = summary(page, 'left-card-summary');
      card(page).props.components.unshift({
        ...ai,
        id: 'second-summary',
        props: { body: '另一份正文' },
      });
      expect(validate(page)).toEqual([]);
    });
  });
});

describe('report-ai-summary', (): void => {
  const fixture = __m_fixture_2;
  function legacyFixture(): typeof fixture {
    const document = structuredClone(fixture);
    for (const section of document.sections) {
      for (const component of section.components) {
        if (component.type === 'aiSummary' && Object.hasOwn(component.props, 'body')) {
          Object.assign(component.props, { mode: 'provided' });
        }
      }
    }
    return document;
  }

  describe('Report summary modes', (): void => {
    it('accepts provided and generated modes including section inference', (): void => {
      expect(validate(fixture)).toEqual([]);
    });
    it('authors the plural collection name next to relatedSections', (): void => {
      const props = fixture.sections[3].components[0].props;
      expect(props).toHaveProperty('relatedDataSources', ['comparison']);
      expect(Object.hasOwn(props, 'relatedDataSource')).toBe(false);
      expect(Object.hasOwn(fixture.sections[2].components[0].props, 'relatedSections')).toBe(
        true,
      );
    });
    it('keeps the published 6.52 spelling readable with its original error path and version floor', (): void => {
      const document = legacyFixture();
      const props = document.sections[3].components[0].props;
      Reflect.deleteProperty(props, 'relatedDataSources');
      Object.assign(props, { relatedDataSource: ['comparison'] });
      document.schemaVersion = '6.52';
      expect(validate(document)).toEqual([]);
      expect(
        validate({ ...document, schemaVersion: '6.51' }).some((error): boolean =>
          error.message.includes('6.52'),
        ),
      ).toBe(true);
      Object.assign(props, { relatedDataSource: ['missing'] });
      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          path: '/sections/3/components/0/props/relatedDataSource/0',
          message: '关联数据引用了未知数据源:missing',
        }),
      );
    });
    it('rejects simultaneous spellings, mistaken names and a scalar instead of an ID array', (): void => {
      const mixed = structuredClone(fixture);
      Object.assign(mixed.sections[3].components[0].props, { relatedDataSource: ['comparison'] });
      expect(
        validate(mixed).some((error): boolean =>
          error.message.includes('relatedDataSources 不能与旧 relatedDataSource'),
        ),
      ).toBe(true);
      const typo = structuredClone(fixture);
      Object.assign(typo.sections[3].components[0].props, { relatedDatasources: ['comparison'] });
      expect(validate(typo).length).toBeGreaterThan(0);
      const scalar = structuredClone(fixture);
      Object.assign(scalar.sections[3].components[0].props, { relatedDataSources: 'comparison' });
      expect(validate(scalar).length).toBeGreaterThan(0);
    });
    it('rejects Dashboard, unknown sections, absent scope and invalid mode combinations', (): void => {
      const dashboard = structuredClone(fixture);
      dashboard.layout = 'dashboard';
      expect(
        validate(dashboard).some((error): boolean => error.message.includes('仅支持 Report')),
      ).toBe(true);
      const unknown = structuredClone(fixture);
      Object.assign(unknown.sections[2].components[0].props, { relatedSections: ['unknown'] });
      expect(
        validate(unknown).some((error): boolean => error.message.includes('未知内容分区')),
      ).toBe(true);
      const absent = structuredClone(fixture);
      Reflect.deleteProperty(absent.sections[2].components[0].props, 'relatedSections');
      expect(
        validate(absent).some((error): boolean => error.message.includes('需要 relatedData')),
      ).toBe(true);
      const blank = structuredClone(fixture);
      Object.assign(blank.sections[1].components[0].props, { body: ' \n ' });
      expect(
        validate(blank).some((error): boolean => error.message.includes('非空业务提示词')),
      ).toBe(true);
    });
    it('declares the capability version floor', (): void => {
      const old = { ...fixture, schemaVersion: '6.50' };
      expect(validate(old).some((error): boolean => error.message.includes('6.51'))).toBe(true);
    });
    it('validates direct source references and their version floor', (): void => {
      const unknown = structuredClone(fixture);
      Object.assign(unknown.sections[3].components[0].props, { relatedDataSources: ['missing'] });
      expect(validate(unknown)).toContainEqual(
        expect.objectContaining({
          path: '/sections/3/components/0/props/relatedDataSources/0',
          message: '关联数据引用了未知数据源:missing',
        }),
      );
      const duplicate = structuredClone(fixture);
      Object.assign(duplicate.sections[3].components[0].props, {
        relatedDataSources: ['comparison', 'comparison'],
      });
      expect(
        validate(duplicate).some((error): boolean => error.message.includes('数据源引用不能重复')),
      ).toBe(true);
      const empty = structuredClone(fixture);
      Object.assign(empty.sections[3].components[0].props, { relatedDataSources: [] });
      expect(validate(empty).length).toBeGreaterThan(0);
      expect(
        validate({ ...fixture, schemaVersion: '6.52' }).some((error): boolean =>
          error.message.includes('6.53'),
        ),
      ).toBe(true);
    });
    it('lets nonblank body take precedence over generation settings and legacy mode', (): void => {
      const provided = structuredClone(fixture);
      Object.assign(provided.sections[1].components[0].props, {
        mode: 'generated',
        relatedDataSources: ['missing'],
        relatedSections: ['unknown'],
        promptTemplate: '不会执行',
        relatedData: {
          ignored: {
            source: 'missing',
            description: '不会读取',
            fields: [{ field: 'unknown', term: '不会使用' }],
          },
        },
      });
      expect(validate(provided)).toEqual([]);
      expect(
        validate({ ...provided, schemaVersion: '6.53' }).some((error): boolean =>
          error.message.includes('6.54'),
        ),
      ).toBe(true);
    });
    it('keeps source declarations exclusive while generating', (): void => {
      const mixed = structuredClone(fixture);
      Object.assign(mixed.sections[3].components[0].props, {
        relatedData: {
          legacy: {
            source: 'comparison',
            description: '旧来源',
            fields: [{ field: 'tokens', term: 'Tokens' }],
          },
        },
      });
      expect(
        validate(mixed).some((error): boolean =>
          error.message.includes('不能与旧 relatedData 同时声明'),
        ),
      ).toBe(true);
    });
    it('authors direct body and generation without mode or initial parameters', (): void => {
      for (const section of fixture.sections) {
        for (const component of section.components) {
          if (component.type !== 'aiSummary') {
            continue;
          }
          expect(Object.hasOwn(component.props, 'mode')).toBe(false);
          expect(Object.hasOwn(component.props, 'initial')).toBe(false);
        }
      }
    });
    it('routes omitted, empty and whitespace body to generation', (): void => {
      for (const body of [undefined, '', ' \n\t ']) {
        const document = structuredClone(fixture);
        Object.assign(document.sections[2].components[0].props, { body });
        expect(validate(document)).toEqual([]);
      }
    });
    it('counts direct summary references when checking query pagination ownership', (): void => {
      const document = structuredClone(fixture);
      Object.assign(document.sections[3].components[1].props, { pagination: { mode: 'query' } });
      Object.assign(document.dataSources.comparison.source.query.body.dsl_list[0].order, {
        offset: 0,
        limit: 20,
      });
      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          path: '/sections/3/components/1/data/main',
          message: '查询分页表格必须独占页面数据源 comparison，当前引用 2 次',
        }),
      );
      Object.assign(document.sections[3].components[0].props, {
        body: '直接展示，无需使用表格查询结果',
      });
      expect(validate(document)).toEqual([]);
    });
  });
});

describe('report-dsl', (): void => {
  describe('4.0 页面数据源契约', (): void => {
    it('接受 inline、query 与 mixed 三种页面，并精确推导组件能力', (): void => {
      expect(validate(inlineReport)).toEqual([]);
      expect(validate(queryDashboard)).toEqual([]);
      expect(validate(mixedPage)).toEqual([]);

      const inline = derivePageCapabilities(inlineReport as Page);
      expect(inline).toMatchObject({
        dataMode: 'inline',
        static: true,
        live: false,
        filters: false,
        actions: false,
        remotePagination: false,
      });

      const query = derivePageCapabilities(queryDashboard as unknown as Page);
      expect(query).toMatchObject({
        dataMode: 'query',
        static: false,
        live: true,
        filters: true,
        actions: true,
        remotePagination: true,
      });

      const mixed = derivePageCapabilities(mixedPage as unknown as Page);
      expect(mixed).toMatchObject({ dataMode: 'mixed', static: false, live: true });
      expect(mixed.components['target-card']).toMatchObject({
        dataMode: 'inline',
        live: false,
        filters: false,
      });
      expect(mixed.components['sales-trend']).toMatchObject({
        dataMode: 'query',
        live: true,
        filters: true,
      });
    });

    it('未绑定的查询数据源只改变页面能力，不改变静态组件的能力', (): void => {
      const document = structuredClone(mixedPage);
      const section = document.sections[0];
      section.components = section.components.filter((item): boolean => item.id !== 'sales-trend');
      const result = parseInternalPage(document);
      if (!result.ok) {
        throw new Error(JSON.stringify(result.errors));
      }
      const capabilities = derivePageCapabilities(result.page);
      expect(capabilities).toMatchObject({ dataMode: 'mixed', live: true, filters: true });
      expect(capabilities.components['target-card']).toMatchObject({
        dataMode: 'inline',
        live: false,
        filters: false,
        actions: false,
      });
    });

    it('只接受 schemaVersion 与嵌套 components，拒绝旧根字段和组件内 query', (): void => {
      const oldPage = {
        formatVersion: '1.0',
        id: 'legacy',
        title: '旧页面',
        layout: { type: 'grid', columns: 12 },
        widgets: [],
      };
      const oldPaths = validate(oldPage).map((error): string => error.path);
      expect(oldPaths).toEqual(
        expect.arrayContaining([
          '/schemaVersion',
          '/formatVersion',
          '/title',
          '/layout',
          '/widgets',
        ]),
      );

      const componentQuery = structuredClone(queryDashboard) as typeof queryDashboard & {
        sections: Array<{ components: Array<Record<string, unknown>> }>;
      };
      componentQuery.sections[0].components[0].query = {
        language: 'dqe',
      };
      expect(validate(componentQuery)).toContainEqual(
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/sections/0/components/0/query',
        }),
      );
    });

    it('组件框架字段严格封闭，无数据组件不得绑定 data', (): void => {
      const document = structuredClone(inlineReport) as typeof inlineReport & {
        sections: Array<{ components: Array<Record<string, unknown>> }>;
      };
      document.sections[0].components[0].data = { main: 'overview' };
      document.sections[0].components[1].position = { x: 0, y: 0, w: 6, h: 2 };

      expect(validate(document).map((error): string => error.path)).toEqual(
        expect.arrayContaining([
          '/sections/0/components/0/data',
          '/sections/0/components/1/position',
        ]),
      );
    });
  });
});

describe('report-date-filters', (): void => {
  const fixture = __m_fixture_3;
  const parsePage = __m_parsePage_2;
  interface MutableReportDatePage {
    schemaVersion: string;
    id: string;
    layout?: string;
    filters: Array<Record<string, unknown>>;
    params: { query: { times: Array<Record<string, unknown>> } };
    dataSources: Record<
      string,
      {
        fields: Record<string, unknown>;
        source: {
          type: 'query';
          query: {
            filterBindings?: Record<string, unknown>;
            body: {
              dsl_list: Array<{ filter: { time: Record<string, unknown>; dims: unknown[] } }>;
            };
          };
        };
      }
    >;
    sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
  }
  const clone = (): MutableReportDatePage => structuredClone(fixture) as unknown as MutableReportDatePage;
  describe('report date contracts and atomic extraction', (): void => {
    it('reads 6.12 without date features and gates new fields at 6.13', (): void => {
      expect(parsePage(fixture).ok).toBe(true);
      const old = clone() as Omit<MutableReportDatePage, 'params' | 'filters'> & {
        params?: unknown;
        filters?: unknown;
      };
      old.schemaVersion = '6.12';
      expect(parsePage(old).ok).toBe(false);
      delete old.params;
      delete old.filters;
      delete old.sections[0].components[0].props.filterIds;
      delete old.dataSources.sales.source.query.filterBindings;
      expect(parsePage(old).ok).toBe(true);
    });
    it('rejects broken/duplicate/hidden/non-date header references', (): void => {
      for (const ids of [['missing'], ['period-filter', 'period-filter']]) {
        const invalidHeader = clone();
        invalidHeader.sections[0].components[0].props.filterIds = ids;
        expect(parsePage(invalidHeader).ok).toBe(false);
      }
      const p = clone();
      p.filters[0].visible = false;
      expect(parsePage(p).ok).toBe(false);
    });
    it('validates month calendars without converting to a day', (): void => {
      expect(validateCalendarTimeRange({ from: '2026-01', to: '2026-06' }, 'month')).toEqual([]);
      for (const pair of [
        { from: '2026-06', to: '2026-01' },
        { from: '0000-01', to: '2026-06' },
        { from: '2026-13', to: '2027-01' },
      ]) {
        expect(validateCalendarTimeRange(pair, 'month').length).toBeGreaterThan(0);
      }
    });
    it('seeds a month range from the times parameter and keeps the template value-free', (): void => {
      const p = clone();
      delete p.params.query.times[0].start;
      delete p.params.query.times[0].end;
      const filled = resolvePageParams(p, { period: { start: '2026-02', end: '2026-05' } });
      expect(filled.ok).toBe(true);
      if (!filled.ok) {
        throw Error(JSON.stringify(filled.issues));
      }
      expect(filled.resolvedPage.filters?.[0].default).toEqual({ from: '2026-02', to: '2026-05' });
      expect(p.params.query.times[0].start).toBeUndefined();
    });
    it.each(['month', 'date'] as const)(
      'extracts fixed %s single and range atomically into mutable filters',
      (granularity): void => {
        for (const single of [true, false]) {
          const p = clone() as Omit<MutableReportDatePage, 'params' | 'filters'> & {
            params?: unknown;
            filters?: unknown;
          };
          delete p.params;
          delete p.filters;
          delete p.sections[0].components[0].props.filterIds;
          const query = p.dataSources.sales.source.query;
          delete query.filterBindings;
          const start = granularity === 'month' ? '2026-01' : '2026-01-01';
          let end: string;
          if (single) {
            end = start;
          } else if (granularity === 'month') {
            end = '2026-06';
          } else {
            end = '2026-06-30';
          }
          query.body.dsl_list[0].filter.time = {
            period: granularity === 'month' ? 'month' : 'day',
            is_aggregate: false,
            start,
            end,
          };
          const extraction = extractPageParams(p, { baseline: 'verified-r1' });
          if (!extraction.ok) {
            throw Error(JSON.stringify(extraction.issues));
          }
          const candidate = requiredFixture(
            extraction.candidates.find((c): boolean => c.declaration.type === 'timeRange'),
            'timeRange',
          );
          expect(candidate.dateForm).toBe(`${granularity}${single ? '' : 'Range'}`);
          const applied = applyPageParamSelection(extraction, [candidate.id]);
          if (!applied.ok) {
            throw Error(JSON.stringify(applied.issues));
          }
          expect(applied.document.schemaVersion).toBe('6.119');
          expect(applied.document.filters?.[0].type).toBe(single ? 'timePoint' : 'timeRange');
          expect(applied.document.sections[0].components[0].type).toBe('reportHeader');
          expect(applied.document.filters?.[0].default).toBeUndefined();
          expect(resolvePageParams(applied.document, applied.originalValues).ok).toBe(true);
          expect(p.params).toBeUndefined();
        }
      },
    );
    it('reuses a declared filter and its times parameter without creating duplicates', (): void => {
      const extraction = extractPageParams(fixture, { baseline: 'verified-r2' });
      if (!extraction.ok) {
        throw Error(JSON.stringify(extraction.issues));
      }
      const applied = applyPageParamSelection(extraction, ['period']);
      if (!applied.ok) {
        throw Error(JSON.stringify(applied.issues));
      }
      expect(applied.document.filters).toHaveLength(1);
      expect((applied.document.params as { query: { times: unknown[] } }).query.times).toHaveLength(
        1,
      );
      expect(
        (applied.document.sections[0].components[0].props as { filterIds: string[] }).filterIds,
      ).toEqual(['period-filter']);
    });
    it('requires trusted identity before merging independent literal periods', (): void => {
      const p = clone() as Omit<MutableReportDatePage, 'params' | 'filters'> & {
        params?: unknown;
        filters?: unknown;
      };
      delete p.params;
      delete p.filters;
      delete p.sections[0].components[0].props.filterIds;
      const q = p.dataSources.sales.source.query;
      delete q.filterBindings;
      q.body.dsl_list[0].filter.time.start = '2026-01';
      q.body.dsl_list[0].filter.time.end = '2026-06';
      p.dataSources.other = structuredClone(p.dataSources.sales);
      const e = extractPageParams(p, { baseline: 'r3' });
      expect(e.ok && e.candidates.length).toBe(2);
      const same = extractPageParams(p, {
        baseline: 'r3',
        timeIdentities: { sales: 'business-period', other: 'business-period' },
      });
      expect(same.ok && same.candidates.length).toBe(1);
    });
    it('extracts explicit compact month partition into a single month filter', (): void => {
      const p = clone() as Omit<MutableReportDatePage, 'params' | 'filters'> & {
        params?: unknown;
        filters?: unknown;
      };
      delete p.params;
      delete p.filters;
      delete p.sections[0].components[0].props.filterIds;
      const q = p.dataSources.sales.source.query;
      delete q.filterBindings;
      delete (q.body.dsl_list[0].filter as { time?: unknown }).time;
      q.body.dsl_list[0].filter.dims = [
        { dim_name: 'month_partition', dim_value_list: ['202604'] },
      ];
      const e = extractPageParams(p, {
        baseline: 'r4',
        timePointFields: {
          sales: { month_partition: { granularity: 'month', valueFormat: 'compact' } },
        },
      });
      if (!e.ok) {
        throw Error(JSON.stringify(e.issues));
      }
      expect(e.candidates[0].dateForm).toBe('month');
      const result = applyPageParamSelection(e, [e.candidates[0].id]);
      if (!result.ok) {
        throw Error(JSON.stringify(result.issues));
      }
      expect(result.document.filters?.[0].type).toBe('timePoint');
      const resultSales = result.document.dataSources.sales.source;
      if (resultSales.type !== 'query') {
        throw Error('expected query');
      }
      expect(resultSales.query.filterBindings?.['report-period-filter']).toEqual({
        target: 'timePoint',
        queryField: 'month_partition',
        valueFormat: 'compact',
      });
    });
    it('rejects arbitrary structural replacement paths without mutation', (): void => {
      const e = extractPageParams(clone(), { baseline: 'r6' });
      if (!e.ok) {
        throw Error('invalid fixture');
      }
      expect(
        applyPageParamSelection(e, [], { '/sections/0/components/0/props/filterIds/0': 'bad' }).ok,
      ).toBe(false);
      expect(applyPageParamSelection(e, [], { '/absent/path': 'bad' }).ok).toBe(false);
    });
    it('reuses existing scalar date binding without reinserting a literal predicate', (): void => {
      const p = clone();
      p.params.query.times[0].end = '2026-01';
      p.filters[0] = {
        id: 'period-filter',
        type: 'timePoint',
        granularity: 'month',
        required: true,
        initialParam: 'period',
      };
      const q = p.dataSources.sales.source.query;
      delete (q.body.dsl_list[0].filter as { time?: unknown }).time;
      q.body.dsl_list[0].filter.dims = [];
      q.filterBindings = {
        'period-filter': { target: 'timePoint', queryField: 'entry', valueFormat: 'compact' },
      };
      const e = extractPageParams(p, { baseline: 'r7' });
      if (!e.ok) {
        throw Error(JSON.stringify(e.issues));
      }
      const result = applyPageParamSelection(e, [e.candidates[0].id]);
      if (!result.ok) {
        throw Error(JSON.stringify(result.issues));
      }
      const resultSales = result.document.dataSources.sales.source;
      if (resultSales.type !== 'query') {
        throw Error('expected query');
      }
      expect(
        (
          requiredFixture(resultSales.query.body, 'body').dsl_list[0] as {
            filter: { dims: unknown[] };
          }
        ).filter.dims,
      ).toEqual([]);
    });
    it('never treats filter IDs as text replacement slots', (): void => {
      const p = clone();
      p.filters[0].id = '2026-01';
      p.sections[0].components[0].props.filterIds = ['2026-01'];
      p.dataSources.sales.source.query.filterBindings = { '2026-01': { target: 'time' } };
      const result = runPageParameterProgram({
        action: 'extract',
        document: p,
        context: { baseline: 'r5' },
      });
      expect(result.ok).toBe(true);
      if (!result.ok || !('textSlots' in result)) {
        throw Error('failed');
      }
      expect(result.textSlots.some((s): boolean => s.path.includes('filterIds'))).toBe(false);
    });
  });
});

describe('report-png-export', (): void => {
  const fixture = __m_fixture_4;
  const legacy = __m_legacy_2;
  const parsePage = __m_parsePage_3;
  const normalizePageDocument = __m_normalizePageDocument_2;
  describe('Report 统一导出按钮', (): void => {
    it('作者页面直接合法，新按钮需要6.31，旧配置继续读取', (): void => {
      expect(parsePage(fixture).ok).toBe(true);
      expect(parsePage(longFixture).ok).toBe(true);
      expect(parsePage(legacy).ok).toBe(true);
      expect(parsePage({ ...fixture, schemaVersion: '6.30' }).ok).toBe(false);
    });
    it('拒绝其他图片格式、多文件、空名称和旧新混用', (): void => {
      for (const change of [
        { format: 'jpeg' },
        { multiple: true },
        { filename: '' },
        { label: '' },
      ]) {
        const page = structuredClone(fixture);
        const props = page.sections[0].components[0].props;
        if (!('exportButtons' in props)) {
          throw Error('Expected exportButtons');
        }
        Object.assign(props.exportButtons[1], change);
        expect(parsePage(page).ok).toBe(false);
      }
      const mixed = structuredClone(fixture);
      Object.assign(mixed.sections[0].components[0].props, { pngExport: {} });
      expect(parsePage(mixed).ok).toBe(false);
      expect(parsePage({ ...longFixture, layout: 'dashboard' }).ok).toBe(false);
    });
    it('支持同一配置结构中的自定义名称、不同倍率及已应用期间文件名', (): void => {
      const result = resolvePageParams(fixture);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      const header = result.resolvedPage.sections[0].components[0];
      if (header.type !== 'reportHeader') {
        throw Error('Expected reportHeader');
      }
      expect(header.props.exportButtons).toMatchObject([
        { format: 'pdf', label: '导出 PDF', scale: 2, filename: '经营分析报告-2026-09' },
        { format: 'png', scale: 3, filename: '经营分析报告-2026-09' },
      ]);
      for (const scale of [2, 3, 4]) {
        const page = structuredClone(fixture);
        const props = page.sections[0].components[0].props;
        if (!('exportButtons' in props)) {
          throw Error('Expected exportButtons');
        }
        props.exportButtons[0].scale = scale;
        expect(parsePage(page).ok).toBe(true);
      }
    });
  });

  describe('不支持的清晰度等同未配置', (): void => {
    it('正常页面与旧配置的完整回退场景可以打开，规范化不改动原始文档', (): void => {
      const original = structuredClone(fallback);
      const result = normalizePageDocument(fallback);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      const headers = result.document.sections
        .flatMap((section): Component[] => section.components)
        .filter(
          (component): component is ReportHeaderComponent => component.type === 'reportHeader',
        );
      expect(headers[0].props.exportButtons).toMatchObject([{ format: 'pdf' }, { format: 'png' }]);
      for (const button of headers[0].props.exportButtons ?? []) {
        expect(button).not.toHaveProperty('scale');
      }
      expect(headers[1].props.pngExport).not.toHaveProperty('scale');
      expect(normalizePageDocument(result.document)).toEqual(result);
      expect(fallback).toEqual(original);
    });
    it.each([
      1,
      0,
      -1,
      2.5,
      99,
      '3',
      '4',
      'invalid',
      null,
      false,
      [],
      {},
      { param: 'not-a-page-param' },
    ])('忽略无效值 %j，保留其余导出配置', (scale): void => {
      const document = structuredClone(fixture);
      const props = document.sections[0].components[0].props;
      if (!('exportButtons' in props)) {
        throw Error('Expected exportButtons');
      }
      props.exportButtons.forEach((button): typeof button & { scale: number } =>
        Object.assign(button, { scale }),
      );
      expect(resolvePageParams(document).ok).toBe(true);
      const result = normalizePageDocument(document);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      const header = result.document.sections[0].components[0];
      if (header.type !== 'reportHeader') {
        throw Error('Expected header');
      }
      const buttons = requiredFixture(header.props.exportButtons, 'exportButtons');
      expect(buttons[0]).toMatchObject({ format: 'pdf', label: '导出 PDF' });
      for (const button of buttons) {
        expect(button).not.toHaveProperty('scale');
      }
      const originalButton = props.exportButtons[1];
      if (!('filename' in originalButton)) {
        throw Error('Expected filename');
      }
      expect(buttons[1].filename).toEqual(originalButton.filename);
    });
    it('PNG的2倍回退；PDF的2倍与3/4倍有效值保持', (): void => {
      const document = structuredClone(fixture);
      const props = document.sections[0].components[0].props;
      if (!('exportButtons' in props)) {
        throw Error('Expected exportButtons');
      }
      props.exportButtons[1].scale = 2;
      const parsed = parsePage(document);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      const header = parsed.page.sections[0].components[0];
      if (header.type !== 'reportHeader') {
        throw Error('Expected header');
      }
      expect(header.props.exportButtons?.[0].scale).toBe(2);
      expect(header.props.exportButtons?.[1]).not.toHaveProperty('scale');
    });
  });
});

describe('report-pdf-export', (): void => {
  const fixture = __m_fixture_5;
  const parsePage = __m_parsePage_4;
  describe('Report 内置 PDF 配置', (): void => {
    it('直接消费作者页面，允许日期、自定义文字、默认按钮及未启用对照', (): void => {
      expect(parsePage(fixture).ok).toBe(true);
    });
    it('6.27不能声明6.28的PDF能力，去掉新字段后仍可读取', (): void => {
      const page = structuredClone(fixture) as typeof fixture & {
        sections: Array<{ components: Array<{ props: { pdfExport?: unknown } }> }>;
      };
      page.schemaVersion = '6.27';
      expect(parsePage(page).ok).toBe(false);
      for (const section of page.sections) {
        for (const component of section.components) {
          delete component.props.pdfExport;
        }
      }
      expect(parsePage(page).ok).toBe(true);
    });
    it('拒绝Dashboard下载工具带、空按钮名称及未知编码配置', (): void => {
      const dashboard = structuredClone(fixture) as typeof fixture & {
        layout: string;
        sections: Array<{ components: Array<{ props: { filterIds?: unknown } }> }>;
      };
      dashboard.layout = 'dashboard';
      delete dashboard.sections[0].components[0].props.filterIds;
      expect(parsePage(dashboard).ok).toBe(false);
      for (const change of [{ label: '' }, { filename: '' }, { encoder: 'external' }]) {
        const page = structuredClone(fixture) as typeof fixture & {
          sections: Array<{ components: Array<{ props: { pdfExport?: unknown } }> }>;
        };
        page.sections[0].components[0].props.pdfExport = change;
        expect(parsePage(page).ok).toBe(false);
      }
    });
  });
});

describe('text-composition', (): void => {
  const fixture = __m_fixture_6;
  const parsePage = __m_parsePage_5;
  const normalizePageDocument = __m_normalizePageDocument_3;
  interface MutableTextDoc {
    schemaVersion: string;
    dataSources: Record<string, unknown>;
    params: { display: unknown[] };
    sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
  }
  function document(): MutableTextDoc {
    return structuredClone(fixture) as unknown as MutableTextDoc;
  }
  const title = (raw: { sections: Array<{ components: Array<{ props: { title?: unknown } }> }> }): unknown =>
    raw.sections[0].components[0].props.title;

  describe('text composition protocol', (): void => {
    it('materializes mixed parameters and filters without changing the saved declaration', (): void => {
      const raw = document();
      const filled = resolvePageParams(raw, { 'report-name': '月度经营报告' });
      if (!filled.ok) {
        throw Error(JSON.stringify(filled.issues));
      }
      expect(title(filled.resolvedPage)).toBe('2026-09 月度经营报告');
      expect(title(filled.document)).toEqual(title(raw));
      const normalized = normalizePageDocument(raw);
      expect(normalized.ok).toBe(true);
      if (normalized.ok) {
        expect(title(normalized.document)).toEqual(title(raw));
      }
    });
    it('gates composition independently of filter references, including literal-only text', (): void => {
      for (const value of [title(document()), { parts: ['经营', '报告'] }]) {
        const raw = document();
        raw.schemaVersion = '6.22';
        raw.sections[0].components[0].props.title = value;
        const result = parsePage(raw);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.errors.some((error): boolean => error.message.includes('6.23'))).toBe(true);
        }
      }
    });
    it.each([
      { parts: [] },
      { parts: [''] },
      { parts: [{ parts: ['nested'] }] },
      { parts: Array(65).fill('x') },
      { parts: [1] },
      { parts: ['x'], separator: ' ' },
      { parts: [{ filter: 'missing' }] },
      { parts: [{ param: 'missing' }] },
      { parts: [{ filter: 'report-month', format: 'number-2' }] },
      { parts: [{ filter: 'report-month', param: 'report-name' }] },
    ])('rejects malformed or invalid title composition: %j', (value): void => {
      const raw = document();
      raw.sections[0].components[0].props.title = value;
      expect(parsePage(raw).ok).toBe(false);
    });
    it('removes an optional text as a whole when a parameter part is absent, and rejects this in required text', (): void => {
      const raw = document();
      raw.params.display.push({ id: 'optional', type: 'string', required: false });
      const props = raw.sections[0].components[0].props;
      props.subtitle = {
        parts: ['可选说明：', { param: 'optional' }, { filter: 'report-month', format: 'period' }],
      };
      props.tags = [
        props.subtitle,
        { parts: ['期间：', { filter: 'report-month', format: 'period' }] },
      ];
      const filled = resolvePageParams(raw);
      if (!filled.ok) {
        throw Error(JSON.stringify(filled.issues));
      }
      const header = filled.resolvedPage.sections[0].components[0];
      if (header.type !== 'reportHeader') {
        throw Error('header');
      }
      expect(header.props.subtitle).toBeUndefined();
      expect(header.props.tags).toEqual(['期间：2026-09']);
      props.title = props.subtitle;
      expect(parsePage(raw).ok).toBe(false);
    });
    it('keeps data sources opaque and compiles bindings at the whole text location after parameter resolution', (): void => {
      const raw = document();
      raw.dataSources = { opaque: { parts: [{ filter: 'ignored' }, { param: 'ignored' }] } };
      const partial = resolveParamTextValues(raw, {
        values: new Map([['report-name', '经营报告']]),
      }) as MutableTextDoc;
      expect(partial.dataSources).toBe(raw.dataSources);
      expect((title(partial) as { parts: unknown[] }).parts).toEqual([
        { filter: 'report-month', format: 'period' },
        ' ',
        '经营报告',
      ]);
      const usage = collectFilterTextValueReferences(partial)[0];
      expect(usage.path).toBe('/sections/0/components/0/props/title/parts/0');
      expect(usage.composition?.path).toBe('/sections/0/components/0/props/title');
      const resolved = resolveTextValues(raw, {
        values: new Map([['report-name', '经营报告']]),
      }) as MutableTextDoc;
      expect(title(resolved)).toBe('全部期间 经营报告');
      expect(resolved.dataSources).toBe(raw.dataSources);
    });
  });
});
