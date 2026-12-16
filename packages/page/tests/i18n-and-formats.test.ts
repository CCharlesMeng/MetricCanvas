import { readFileSync } from 'node:fs';
import type {
  MoneyFormatPage,
  RawComponentPage,
  RawPageFixture,
  RawSectionFixture,
  RawSourceFixture,
} from './fixtures/raw-page';
import { describe, expect, it } from 'vitest';
import {
  appliedAmountRange,
  BUILTIN_GLOSSARY_EN_US,
  checkPageI18n,
  collectFilterTextValueReferences,
  extractPageI18n,
  formatPageI18n,
  formatPeriod,
  formatPeriodFact,
  isEngineHandledUnit,
  localizeDisplayUnit,
  localizeEngineErrorMessage,
  localizeFilterTextUsages,
  localizePageDocument,
  mineGlossaryCandidates,
  normalizeLocale,
  parsePage as parseInternalPage,
  versionPolicy,
  validate as __m_validate_3,
  walkLocalizableTexts,
} from '../src/internal';
import {
  parsePage as __m_parsePage_2,
  validate as __m_validate_2,
  parsePage as __m_parsePage_3,
  parsePage as __m_parsePage_4,
} from '../src/validate';
import { projectFieldSelections as projectSelections } from '../src/fields/field-selection';
import { requiredMinorVersion, capabilityFloorErrors, pageCapabilities } from '../src/version';
import { formatSuitsParamType } from '../src/params/page-param';
import { validate as validatePublicPage } from '../src';
import report from '../../../pages/capabilities/report/report-filters-and-queries.json';
import unitPage from '../fixtures/contract-valid/chart-table-unit.json';
import timeFormatPage from '../fixtures/contract-valid/table-time-format.json';
import sample from '../fixtures/contract-valid/explicit-presentation-page.json';
import { applyPresentationOperation } from '../src/edit/presentation-operation';
import { presentationTargets } from '../src/edit/presentation-edit';
import { requiredFixture } from './fixtures/required-fixture';

describe('i18n', (): void => {
  interface LocaleField {
    type: string;
    role: string;
    label: string;
    unit?: string;
  }
  type LocalizedInput = RawPageFixture<{ summary: RawSourceFixture<LocaleField> }, RawSectionFixture> & {
    meta: { title: string; description: string };
  };
  function samplePage(overrides: Record<string, unknown> = {}): LocalizedInput {
    return {
      schemaVersion: versionPolicy.current,
      id: 'i18n-sample',
      layout: 'dashboard',
      meta: {
        title: '行权效率-代表处',
        description: '代表处行权效率概览',
      },
      filters: [
        {
          id: 'period',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          required: true,
          label: '统计期间',
          default: { mode: 'month', value: '2026-09' },
        },
        {
          id: 'customer-category',
          type: 'dimension',
          dimension: 'customerCategory',
          label: '客户分类',
          options: [
            { value: '卓越NA', label: '卓越NA' },
            { value: '核心NA', label: '核心NA' },
          ],
        },
      ],
      dataSources: {
        summary: {
          fields: {
            office: { type: 'string', role: 'dimension', label: '代表处' },
            duration: { type: 'number', role: 'measure', label: '平均决策时长', unit: '天' },
            customers: { type: 'number', role: 'measure', label: '覆盖客户数', unit: '家' },
          },
          source: {
            type: 'inline',
            rows: [{ office: '北京代表处', duration: 3.5, customers: 25000 }],
          },
        },
      },
      sections: [
        {
          id: 'overview',
          title: { parts: [{ filter: 'period', format: 'period' }, ' 效率概览'] },
          components: [
            {
              id: 'kpi',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'summary' },
              props: {
                title: '核心指标',
                rows: [
                  { label: '平均决策时长', valueField: 'duration', unit: '天' },
                  { label: '覆盖客户数', valueField: 'customers', unit: '家' },
                ],
              },
            },
            {
              id: 'note',
              type: 'text',
              layout: { span: 6 },
              props: {
                title: '分析说明',
                body: '<span><span class="detail-title tone-positive">结论：</span>共覆盖<data>25000</data>家客户。</span>',
              },
            },
          ],
        },
      ],
      ...overrides,
    };
  }

  describe('page i18n schema 6.143 and core localization', (): void => {
    it.each(['constructor', '__proto__', 'toString'])(
      '缺少 %s 的译文时保留原文和缺失诊断',
      (title): void => {
        const doc = samplePage({
          meta: { title },
          i18n: { locales: { 'fr-FR': { messages: { 代表处: 'Bureau' } } } },
        });
        expect(localizePageDocument(doc, 'en-US').meta.title).toBe(title);
        expect(localizePageDocument(doc, 'fr-FR').meta.title).toBe(title);
        expect(formatPageI18n(doc, { locale: 'fr-FR', translations: {} }).missing).toContain(title);
        expect(checkPageI18n(doc, { locale: 'fr-FR' }).issues).toContainEqual(
          expect.objectContaining({ kind: 'missing', source: title, path: '/meta/title' }),
        );
      },
    );

    it('保留显式 __proto__ 译文和词典回填，未使用的译文遵从 prune', (): void => {
      const doc = samplePage({ meta: { title: '__proto__' } });
      const options = { locale: 'fr-FR', translations: { ['__proto__']: 'Titre' } };
      const formatted = formatPageI18n(doc, options);
      const translated = { ...doc, i18n: formatted.document.i18n };
      expect(localizePageDocument(translated, 'fr-FR').meta.title).toBe('Titre');
      const parsed = parseInternalPage(translated);
      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors));
      }
      expect(localizePageDocument(parsed.page, 'fr-FR').meta?.title).toBe('Titre');
      const unused = { ...translated, meta: { title: '其他' } };
      const retained = formatPageI18n(unused, { locale: 'fr-FR', prune: false });
      expect(retained.document.i18n).toMatchObject({
        locales: { 'fr-FR': { messages: { ['__proto__']: 'Titre' } } },
      });
      const updated = formatPageI18n(translated, { locale: 'fr-FR', syncGlossary: true });
      expect(updated.updated).toBe(0);
      expect(
        localizePageDocument({ ...doc, i18n: updated.document.i18n }, 'fr-FR').meta.title,
      ).toBe('Titre');
    });

    it('normalizes host locale variants cleanly', (): void => {
      expect(normalizeLocale(undefined)).toBe('zh-CN');
      expect(normalizeLocale('zh_CN')).toBe('zh-CN');
      expect(normalizeLocale('en_US')).toBe('en-US');
      expect(normalizeLocale('en')).toBe('en-US');
      expect(normalizeLocale('EN_gb')).toBe('en-GB');
      expect(normalizeLocale('constructor')).toBe('constructor');
    });

    it('localizes display units per ADR-0133 rules', (): void => {
      expect(localizeDisplayUnit('天', 'en-US')).toBe('d');
      expect(localizeDisplayUnit('分钟', 'en-US')).toBe('min');
      expect(localizeDisplayUnit('小时', 'en-US')).toBe('h');
      expect(localizeDisplayUnit('P', 'en-US')).toBe('p');
      expect(localizeDisplayUnit('个', 'en-US')).toBe('');
      expect(localizeDisplayUnit('家', 'en-US')).toBe('');
      expect(localizeDisplayUnit('人', 'en-US')).toBe('');
      expect(localizeDisplayUnit('次', 'en-US')).toBe('');
      expect(localizeDisplayUnit('位', 'en-US')).toBe('');
      expect(localizeDisplayUnit('台', 'en-US')).toBe('');
      expect(localizeDisplayUnit('笔', 'en-US')).toBe('');
      expect(localizeDisplayUnit('万位', 'en-US')).toBe('10K');
      expect(localizeDisplayUnit('万家', 'en-US')).toBe('10K');
      expect(localizeDisplayUnit('万核', 'en-US')).toBe('10K cores');
      expect(localizeDisplayUnit('亿元', 'en-US')).toBe('100M CNY');
      expect(localizeDisplayUnit('百万美元', 'en-US')).toBe('M USD');
      expect(localizeDisplayUnit('秒', 'en-US')).toBe('s');
      expect(localizeDisplayUnit('万个自定义', 'en-US', { 个自定义: 'items' })).toBe('10K items');
      expect(isEngineHandledUnit('位')).toBe(true);
      expect(isEngineHandledUnit('万位')).toBe(true);
      expect(isEngineHandledUnit('万笔')).toBe(true);
      expect(isEngineHandledUnit('定制单位')).toBe(false);
      expect(localizeDisplayUnit('天', 'zh-CN')).toBe('天');
    });

    it('localizes known runtime error messages cleanly', (): void => {
      expect(localizeEngineErrorMessage('等待定稿日期', 'en-US')).toBe(
        'Waiting for finalization date',
      );
      expect(localizeEngineErrorMessage('日期不得晚于 2026-09-30', 'en-US')).toBe(
        'Date must not be later than 2026-09-30',
      );
      expect(localizeEngineErrorMessage('等待定稿日期', 'zh-CN')).toBe('等待定稿日期');
      expect(localizeEngineErrorMessage('Custom backend error', 'en-US')).toBe(
        'Custom backend error',
      );
    });

    it('traverses filterRows titles, hierarchy labels, rowExpansion columns, pinnedTop text, and column openDetail', (): void => {
      const doc = samplePage({
        filters: [
          {
            id: 'org',
            type: 'dimension',
            dimension: 'region',
            label: '组织',
            hierarchy: [
              { id: 'region', dimension: 'region', label: '地区部' },
              { id: 'office', dimension: 'office', label: '代表处' },
            ],
          },
        ],
        sections: [
          {
            id: 'hdr',
            components: [
              {
                id: 'ioc-h',
                type: 'iocHeader',
                layout: { span: 12 },
                props: {
                  identity: { title: '作战看板' },
                  filterRows: [{ title: '筛选行标题', filterIds: ['org'] }],
                },
              },
              {
                id: 'tbl',
                type: 'table',
                layout: { span: 12 },
                data: { main: 'summary' },
                props: {
                  columns: [
                    {
                      field: 'office',
                      title: '代表处列',
                      pinnedTop: { text: '合计行' },
                      openDetail: {
                        title: '行详情弹窗',
                        fields: [{ field: 'office', label: '详情代表处' }],
                      },
                    },
                  ],
                  rowExpansion: {
                    table: {
                      columns: [{ field: 'duration', title: '子表时长', unit: '天' }],
                    },
                  },
                },
              },
            ],
          },
        ],
        i18n: {
          locales: {
            'en-US': {
              messages: {
                组织: 'Organization',
                地区部: 'Region Dept',
                代表处: 'Rep Office',
                作战看板: 'War Room',
                筛选行标题: 'Filter Row Title',
                代表处列: 'Office Column',
                合计行: 'Total Row',
                行详情弹窗: 'Row Detail Modal',
                详情代表处: 'Detail Office',
                子表时长: 'Child Duration',
              },
            },
          },
        },
      });
      interface OfficeTable {
        columns: Array<{
          pinnedTop: { text: string };
          openDetail: { title: string; fields: Array<{ label: string }> };
        }>;
        rowExpansion: { table: { columns: unknown[] } };
      }
      const localized = localizePageDocument(doc, 'en-US') as typeof doc & {
        filters: Array<{ hierarchy: Array<{ label: string }> }>;
        sections: Array<{
          components: [{ props: { filterRows: Array<{ title: string }> } }, { props: OfficeTable }];
        }>;
      };
      expect(localized.filters[0].hierarchy.map((h: { label: string }): string => h.label)).toEqual(
        ['Region Dept', 'Rep Office'],
      );
      expect(localized.sections[0].components[0].props.filterRows[0].title).toBe(
        'Filter Row Title',
      );
      const col = localized.sections[0].components[1].props.columns[0];
      expect(col.pinnedTop.text).toBe('Total Row');
      expect(col.openDetail.title).toBe('Row Detail Modal');
      expect(col.openDetail.fields[0].label).toBe('Detail Office');
      expect(localized.sections[0].components[1].props.rowExpansion.table.columns[0]).toMatchObject(
        {
          title: 'Child Duration',
          unit: 'd',
        },
      );
    });

    it('classifies every free-text string property in schema.authoring.json for traverse coverage', (): void => {
      const schema = JSON.parse(
        readFileSync('contracts/metriccanvas/page/schema.authoring.json', 'utf8'),
      ) as {
        definitions?: Record<string, unknown>;
        properties?: Record<string, unknown>;
      };
      const defs = schema.definitions ?? {};
      const discoveredProps = new Set<string>();
      const isFreeStringSchema = (val: unknown): boolean => {
        if (!val || typeof val !== 'object') {
          return false;
        }
        const v = val as Record<string, unknown>;
        if (v.enum || v.const) {
          return false;
        }
        if (v.type === 'string') {
          return true;
        }
        return (
          Array.isArray(v.anyOf) &&
          v.anyOf.some((x: unknown): boolean => (x as Record<string, unknown>)?.type === 'string')
        );
      };
      const walkRef = (ref: string, seen: Set<string>): void => {
        const key = ref.replace(/^#\/definitions\//, '');
        if (seen.has(key)) {
          return;
        }
        walkSchema(defs[key], new Set([...seen, key]));
      };
      const walkProperties = (props: Record<string, unknown>, seen: Set<string>): void => {
        for (const [key, val] of Object.entries(props)) {
          if (isFreeStringSchema(val)) {
            discoveredProps.add(key);
          }
          walkSchema(val, seen);
        }
      };
      const walkSchema = (node: unknown, seen = new Set<string>()): void => {
        if (!node || typeof node !== 'object') {
          return;
        }
        const obj = node as Record<string, unknown>;
        if (typeof obj.$ref === 'string') {
          walkRef(obj.$ref, seen);
          return;
        }
        for (const unionKey of ['anyOf', 'oneOf', 'allOf']) {
          if (Array.isArray(obj[unionKey])) {
            for (const sub of obj[unionKey] as readonly unknown[]) {
              walkSchema(sub, seen);
            }
          }
        }
        if (obj.properties && typeof obj.properties === 'object') {
          walkProperties(obj.properties as Record<string, unknown>, seen);
        }
        if (obj.items) {
          walkSchema(obj.items, seen);
        }
        if (obj.additionalProperties && typeof obj.additionalProperties === 'object') {
          walkSchema(obj.additionalProperties, seen);
        }
      };
      walkSchema(schema);

      const traversedDisplayProps = new Set([
        'body',
        'description',
        'emptyLabel',
        'label',
        'missingText',
        'note',
        'text',
        'title',
        'unit',
        'subtitle',
        'placeholder',
        'filename',
        'hint',
        'context',
        'secondaryTitle',
        'categoryLabel',
        'metricLabel',
        'generatedBy',
        'badge',
      ]);
      const nonLocalizableMachineProps = new Set([
        'anchor',
        'anchorFact',
        'back',
        'beginning',
        'capturedAt',
        'categoryField',
        'childLevel',
        'compare',
        'data',
        'dataSource',
        'default',
        'defaultFormat',
        'defaultLevel',
        'defaultMode',
        'defaultSectionGroup',
        'defaultTab',
        'defaultValue',
        'denominator',
        'dependsOn',
        'descriptionField',
        'dim_name',
        'dimension',
        'domainMember',
        'end',
        'ending',
        'fact',
        'feature',
        'field',
        'filter',
        'filterId',
        'finalizationName',
        'foreign',
        'format',
        'from',
        'groupBy',
        'hierarchyFilter',
        'href',
        'id',
        'in',
        'initialParam',
        'initialTabUrlParam',
        'labelField',
        'labelSuffix',
        'level',
        'levelField',
        'local',
        'main',
        'matchValue',
        'max',
        'member',
        'mergeBy',
        'metric',
        'metricCode',
        'min',
        'minuend',
        'numerator',
        'ordinalField',
        'output',
        'param',
        'parentField',
        'parentLevel',
        'order',
        'pattern',
        'periods',
        'permission',
        'promptTemplate',
        'query',
        'queryField',
        'raw',
        'ring',
        'row',
        'rowKey',
        'rowKindField',
        'scrollTo',
        'sectionGroupParam',
        'sectionId',
        'source',
        'sourceField',
        'start',
        'subtrahend',
        'sum',
        'tabId',
        'target',
        'timeField',
        'tipCode',
        'titleField',
        'to',
        'value',
        'valueField',
        'view',
        'writeFilter',
      ]);
      const unclassified = [...discoveredProps].filter(
        (key): boolean => !traversedDisplayProps.has(key) && !nonLocalizableMachineProps.has(key),
      );
      expect(unclassified).toEqual([]);
    });

    it('visits every full display-text path declared in schema.authoring.json', (): void => {
      const schema = JSON.parse(
        readFileSync('contracts/metriccanvas/page/schema.authoring.json', 'utf8'),
      ) as {
        definitions?: Record<string, unknown>;
        properties?: Record<string, unknown>;
      };
      const defs = schema.definitions ?? {};
      const displayPropNames = new Set([
        'body',
        'description',
        'emptyLabel',
        'label',
        'note',
        'text',
        'title',
        'unit',
        'subtitle',
        'placeholder',
        'filename',
        'hint',
        'context',
        'secondaryTitle',
        'categoryLabel',
        'metricLabel',
        'generatedBy',
        'badge',
      ]);
      const schemaDisplayPaths = new Set<string>();
      const isTextValueRef = (val: unknown): boolean => {
        if (!val || typeof val !== 'object') {
          return false;
        }
        const ref = (val as Record<string, unknown>).$ref;
        return ref === '#/definitions/textValue' || ref === '#/definitions/nonEmptyTextValue';
      };
      const isFreeString = (val: unknown): boolean => {
        if (!val || typeof val !== 'object') {
          return false;
        }
        const v = val as Record<string, unknown>;
        if (v.enum || v.const) {
          return false;
        }
        if (isTextValueRef(v) || v.type === 'string') {
          return true;
        }
        return Array.isArray(v.anyOf) && v.anyOf.some((x: unknown): boolean => isFreeString(x));
      };
      const isNestedComponentContainer = (next: string): boolean =>
        next === 'detailViews[].components' ||
        next.endsWith('.tabs[].components') ||
        next.endsWith('.tabs[].component') ||
        next === 'sections[].components[].props.components';
      const isRecursiveComponentRef = (path: string, key: string): boolean =>
        path.startsWith('sections[].components[]') &&
        (key === 'component' ||
          key === 'pageComponent' ||
          key === 'leafComponent' ||
          key === 'detailComponent');
      const walkSchemaRef = (ref: string, path: string, seen: Set<string>): void => {
        const key = ref.replace(/^#\/definitions\//, '');
        if (key === 'textValue' || key === 'nonEmptyTextValue') {
          schemaDisplayPaths.add(path);
          return;
        }
        if (seen.has(key) || isRecursiveComponentRef(path, key)) {
          return;
        }
        walkSchemaPaths(defs[key], path, new Set([...seen, key]));
      };
      const walkSchemaProps = (
        props: Record<string, unknown>,
        path: string,
        seen: Set<string>,
      ): void => {
        for (const [k, v] of Object.entries(props)) {
          const next = path ? `${path}.${k}` : k;
          if (isTextValueRef(v) || (displayPropNames.has(k) && isFreeString(v))) {
            schemaDisplayPaths.add(next);
          }
          if (isTextValueRef(v) || isNestedComponentContainer(next)) {
            continue;
          }
          walkSchemaPaths(v, next, seen);
        }
      };
      const walkSchemaPaths = (node: unknown, path: string, seen: Set<string>): void => {
        if (!node || typeof node !== 'object') {
          return;
        }
        const obj = node as Record<string, unknown>;
        if (typeof obj.$ref === 'string') {
          walkSchemaRef(obj.$ref, path, seen);
          return;
        }
        for (const u of ['anyOf', 'oneOf', 'allOf']) {
          if (Array.isArray(obj[u])) {
            for (const sub of obj[u] as unknown[]) {
              walkSchemaPaths(sub, path, seen);
            }
          }
        }
        if (obj.properties && typeof obj.properties === 'object') {
          walkSchemaProps(obj.properties as Record<string, unknown>, path, seen);
        }
        if (obj.items) {
          const next = `${path}[]`;
          if (next !== 'detailViews[].components[]') {
            if (isTextValueRef(obj.items)) {
              schemaDisplayPaths.add(next);
            }
            walkSchemaPaths(obj.items, next, seen);
          }
        }
        if (obj.additionalProperties && typeof obj.additionalProperties === 'object') {
          const next = `${path}.*`;
          if (isTextValueRef(obj.additionalProperties)) {
            schemaDisplayPaths.add(next);
          }
          walkSchemaPaths(obj.additionalProperties, next, seen);
        }
      };
      walkSchemaPaths(schema, '', new Set());

      // Synthetic documents exercising every schema display-text path (array params + grouped params + all components).
      const probeComponent = (
        type: string,
        props: Record<string, unknown>,
        extra: Record<string, unknown> = {},
      ): { props: Record<string, unknown>; id: string; type: string } => ({
        id: `c-${type}`,
        type,
        ...extra,
        props,
      });
      const probeDocs = [
        {
          meta: { title: '页标题', description: '页说明' },
          params: [{ id: 'p1', label: '参数一' }],
          sectionAnchors: [{ sectionId: 's1', label: '锚点' }],
          sectionGroups: [{ id: 'g1', label: '分组' }],
          dataSources: {
            flat: {
              fields: {
                f1: {
                  label: '扁平字段',
                  unit: '家',
                  items: { fields: { sub: { label: '子字段', unit: '份' } } },
                },
              },
            },
            grouped: {
              fields: {
                dimensions: { d1: { label: '维度一', unit: '个' } },
                measures: { m1: { label: '度量一', unit: '元' } },
              },
            },
          },
          filters: [
            {
              id: 'f1',
              label: '筛选一',
              emptyLabel: '空筛',
              hint: '提示',
              options: [{ value: 'a', label: '选项一' }],
              presets: [{ id: 'pr1', label: '预设一' }],
              hierarchy: [{ id: 'h1', label: '层级一' }],
              units: { cases: { CNY: { label: '元', presets: [{ id: 'u1', label: '百万' }] } } },
            },
          ],
          sections: [
            {
              id: 's1',
              title: '分区一',
              components: [
                probeComponent('iocHeader', {
                  note: '注释',
                  identity: {
                    title: '身份标题',
                    code: { label: '编码', value: '编号甲' },
                    description: { text: '简介' },
                    tags: [{ id: 't1', text: '标签' }],
                    facts: [{ id: 'fa1', label: '数据期', value: '十月' }],
                  },
                  filterRows: [{ title: '筛选行', filterIds: ['f1'] }],
                  components: [{ id: 'hc1', type: 'periodFilter', props: { label: '期间' } }],
                }),
                probeComponent('reportHeader', {
                  title: '报头',
                  subtitle: '副标题',
                  generatedBy: '生成方',
                  badge: '徽标',
                  asOf: { label: '截至', value: '十月' },
                  tags: ['报告标签'],
                  metadata: [{ label: '元信息' }],
                  exportButtons: [{ label: '导出按钮', filename: '导名' }],
                  pdfExport: { label: '导出PDF', filename: '报告' },
                  pngExport: { label: '导出PNG', filename: '图片' },
                }),
                probeComponent(
                  'metricCard',
                  {
                    title: '指标卡',
                    subtitle: '副题',
                    secondaryTitle: '次标题',
                    unit: '家',
                    progress: { label: '完成率' },
                    rows: [
                      {
                        label: '主行',
                        context: '说明',
                        unit: '家',
                        changes: [{ label: '同比', unit: 'P' }],
                      },
                    ],
                    secondaryRows: [
                      {
                        label: '次行',
                        context: '次说明',
                        unit: '家',
                        changes: [{ label: '环比', unit: 'P' }],
                      },
                    ],
                    action: { openDetail: { title: '详情标题', fields: [{ label: '详情字段' }] } },
                    actions: [
                      { openDetail: { title: '详情标题二', fields: [{ label: '详情字段二' }] } },
                    ],
                  },
                  { layout: { span: 6, before: { text: '连接词' } } },
                ),
                probeComponent('table', {
                  title: '表格',
                  rowNumber: { title: '序号' },
                  toolbar: {
                    search: {
                      placeholder: '搜索',
                      options: [{ value: 'k', label: '按编码', placeholder: '输入编码' }],
                    },
                    export: { filename: '表格导出' },
                  },
                  columns: [
                    {
                      id: 'c1',
                      title: '列一',
                      unit: '份',
                      enumValues: [{ value: '1', label: '有效' }],
                      pinnedTop: { text: '合计' },
                      openDetail: { title: '列详情', fields: [{ label: '列详情项' }] },
                    },
                  ],
                  rowExpansion: {
                    table: {
                      title: '子表',
                      rowNumber: { title: '子序号' },
                      toolbar: { search: { placeholder: '子表搜索' } },
                      columns: [
                        {
                          id: 'sc1',
                          title: '子列',
                          unit: '份',
                          enumValues: [{ value: '1', label: '子枚举' }],
                          pinnedTop: { text: '子合计' },
                          openDetail: { title: '子详情', fields: [{ label: '子详情项' }] },
                        },
                      ],
                    },
                  },
                }),
                probeComponent('mapChart', {
                  title: '地图',
                  legend: {
                    title: '图例',
                    categoryLabel: '类别',
                    bands: [{ label: '区间' }],
                    columns: [{ label: '图例列', unit: '元' }],
                  },
                  series: [{ label: '序列', unit: '家' }],
                  tooltipFields: [{ label: '浮层字段', unit: '份' }],
                  tooltipRows: [{ label: '主指标', comparison: { label: '环比' } }],
                  pinnedSummary: { fields: [{ label: '固定摘要', unit: '元' }] },
                }),
                probeComponent('text', {
                  body: '正文',
                  parts: [{ id: 'p1', text: '段落' }],
                  links: [{ label: '链接' }],
                }),
                probeComponent('filterGroup', { options: [{ value: 'a', label: '按钮组项' }] }),
                probeComponent('keyValuePanel', { items: [{ label: '键值项', unit: '天' }] }),
                probeComponent('categoryBreakdown', {
                  categoryLabel: '分类',
                  metricLabel: '指标',
                  columns: [{ label: '分布列' }],
                }),
                probeComponent('tabContainer', {
                  tabs: [{ id: 't1', label: '页签', components: [] }],
                }),
                probeComponent('button', { label: '按钮' }),
              ],
            },
          ],
        },
        {
          params: {
            query: {
              dimensions: [{ id: 'd', label: '维度参数' }],
              times: [{ id: 't', label: '时间参数' }],
            },
            display: [{ id: 'disp', label: '展示参数' }],
          },
          dataSources: {},
          sections: [],
        },
      ];

      const visitedSchemaPaths = new Set<string>();
      const normalizeVisitedPointer = (pointer: string): string => {
        const segs = pointer
          .slice(1)
          .split('/')
          .map((s): string => s.replaceAll('~1', '/').replaceAll('~0', '~'));
        const out: string[] = [];
        for (let i = 0; i < segs.length; i++) {
          const seg = segs[i];
          const prev = segs[i - 1];
          if (/^\d+$/.test(seg)) {
            if (out.length > 0) {
              out[out.length - 1] = `${out[out.length - 1]}[]`;
            }
            continue;
          }
          if (
            prev === 'dataSources' ||
            prev === 'cases' ||
            prev === 'dimensions' ||
            prev === 'measures'
          ) {
            out.push('*');
            continue;
          }
          if (prev === 'fields' && seg !== 'dimensions' && seg !== 'measures') {
            out.push('*');
            continue;
          }
          out.push(seg);
        }
        return out.join('.');
      };

      for (const doc of probeDocs) {
        walkLocalizableTexts(doc, {
          onText(entry): void {
            visitedSchemaPaths.add(normalizeVisitedPointer(entry.jsonPath));
          },
          onUnit(entry): void {
            visitedSchemaPaths.add(normalizeVisitedPointer(entry.jsonPath));
          },
        });
      }

      const uncovered = [...schemaDisplayPaths]
        .filter((p): boolean => !visitedSchemaPaths.has(p))
        .sort();
      expect(uncovered).toEqual([]);
    });

    it('localizes all nested table, mapChart, params, layout.before, and unit precedence paths', (): void => {
      const doc = {
        schemaVersion: versionPolicy.current,
        id: 'i18n-gaps-regression',
        params: {
          query: { dimensions: [{ id: 'org', type: 'string', label: '组织' }] },
          display: [{ id: 'note', type: 'string', label: '备注' }],
        },
        filters: [
          {
            id: 'region',
            type: 'dimension',
            label: '区域',
            dimension: 'geo',
            hierarchy: [{ id: 'dept', label: '地区部', dimension: 'd' }],
          },
        ],
        dataSources: {
          ds: {
            type: 'inline',
            fields: {
              customers: { type: 'measure', label: '客户数', unit: '家' },
              contracts: { type: 'measure', label: '合同数', unit: '份' },
            },
            data: [],
          },
        },
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'hdr',
                type: 'iocHeader',
                props: {
                  identity: {
                    title: '总览',
                    code: { label: '编号', value: '编号甲' },
                    facts: [{ id: 'f1', kind: 'queryPeriod', label: '统计期', value: '十月' }],
                  },
                  filterRows: [{ title: '筛选区', filterIds: ['region'] }],
                  components: [{ id: 'p', type: 'periodFilter', props: { label: '账期' } }],
                },
              },
              {
                id: 'kpi',
                type: 'metricCard',
                layout: { span: 6, before: { text: '其中' } },
                props: { title: '客户指标', unit: '家', valueField: 'customers' },
              },
              {
                id: 'tbl',
                type: 'table',
                props: {
                  title: '明细表',
                  toolbar: {
                    search: {
                      options: [
                        {
                          value: 'code',
                          label: '合同编码',
                          field: 'code',
                          placeholder: '请输入合同编码',
                        },
                      ],
                    },
                  },
                  columns: [
                    {
                      id: 'c1',
                      title: '合同数',
                      unit: '份',
                      pinnedTop: { text: '总计' },
                      openDetail: {
                        surface: 'modal',
                        title: { parts: ['合同详情：', { field: 'code' }] },
                        fields: [{ label: '客户名称', field: 'name' }],
                      },
                    },
                  ],
                  rowExpansion: {
                    table: {
                      title: '子明细',
                      rowNumber: { title: '子序号' },
                      toolbar: { search: { fields: ['code'], placeholder: '搜子表' } },
                      columns: [{ id: 'sc1', title: '子列名' }],
                    },
                  },
                },
              },
              {
                id: 'map',
                type: 'mapChart',
                props: {
                  title: '业务地图',
                  tooltipFields: [{ label: '合同量', unit: '份', field: 'contracts' }],
                  tooltipRows: [
                    { label: '签单额', field: 'amt', comparison: { label: '环比', field: 'mom' } },
                  ],
                  pinnedSummary: {
                    fields: [{ label: '全球合计', unit: '家', field: 'customers' }],
                  },
                  legend: {
                    type: 'table',
                    categoryLabel: '区域分类',
                    columns: [{ label: '占比', field: 'share' }],
                  },
                },
              },
            ],
          },
        ],
        detailViews: [
          {
            id: 'dv1',
            mode: 'snapshot',
            components: [
              {
                id: 'dt',
                type: 'table',
                props: {
                  rowNumber: { title: '详情序号' },
                  columns: [{ id: 'dc1', title: '详情列' }],
                },
              },
            ],
          },
        ],
        i18n: {
          defaultLocale: 'zh-CN',
          locales: {
            'en-US': {
              messages: {
                组织: 'Organization',
                备注: 'Notes',
                区域: 'Region',
                地区部: 'Region Dept',
                客户数: 'Customers',
                合同数: 'Contracts',
                家: 'customers',
                份: 'contracts',
                总览: 'Overview',
                编号: 'Code',
                编号甲: 'Code A',
                统计期: 'Period',
                十月: 'Oct',
                筛选区: 'Filters',
                账期: 'Billing Period',
                其中: 'Including',
                客户指标: 'Customer KPI',
                明细表: 'Detail Table',
                合同编码: 'Contract Code',
                请输入合同编码: 'Enter contract code',
                总计: 'Total',
                '合同详情：{0}': 'Contract Detail: {0}',
                客户名称: 'Customer Name',
                子明细: 'Child Details',
                子序号: 'Child #',
                搜子表: 'Search child rows',
                子列名: 'Child Column',
                业务地图: 'Business Map',
                合同量: 'Contract Volume',
                签单额: 'Bookings',
                环比: 'MoM',
                全球合计: 'Global Total',
                区域分类: 'Region Category',
                占比: 'Share',
                详情序号: 'Detail #',
                详情列: 'Detail Column',
              },
              overrides: {
                'section:main.component:kpi.unit': 'accounts',
              },
            },
          },
        },
      };

      const check = checkPageI18n(doc, { locale: 'en-US', verifyRender: true });
      expect(check.issues).toEqual([]);
      expect(check.ok).toBe(true);

      // Formatting with prune must preserve explicit unit translations (e.g. 家 -> customers) and unit overrides.
      const formatted = formatPageI18n(doc, { locale: 'en-US', prune: true });
      const formattedI18n = formatted.document.i18n as {
        locales: {
          'en-US': { messages: Record<string, string>; overrides: Record<string, string> };
        };
      };
      expect(formattedI18n.locales['en-US'].messages['家']).toBe('customers');
      expect(formattedI18n.locales['en-US'].overrides['section:main.component:kpi.unit']).toBe(
        'accounts',
      );

      const localized = localizePageDocument(doc, 'en-US');
      expect(localized.params.query.dimensions[0].label).toBe('Organization');
      expect(localized.params.display[0].label).toBe('Notes');
      expect(localized.dataSources.ds.fields.customers.unit).toBe('customers');
      expect(localized.dataSources.ds.fields.contracts.unit).toBe('contracts');
      const [hdr, kpi, tbl, map] = localized.sections[0].components;
      expect(hdr.props.components?.[0].props.label).toBe('Billing Period');
      expect(hdr.props.identity?.code.value).toBe('Code A');
      expect(hdr.props.identity?.facts[0].value).toBe('Oct');
      expect(kpi.layout?.before.text).toBe('Including');
      expect(kpi.props.unit).toBe('accounts');
      expect(tbl.props.toolbar?.search.options[0]).toMatchObject({
        label: 'Contract Code',
        placeholder: 'Enter contract code',
      });
      expect(tbl.props.columns?.[0].openDetail.title).toEqual({
        parts: ['Contract Detail: ', { field: 'code' }],
      });
      expect(tbl.props.rowExpansion?.table).toMatchObject({
        title: 'Child Details',
        rowNumber: { title: 'Child #' },
        toolbar: { search: { placeholder: 'Search child rows' } },
      });
      expect(map.props.tooltipFields?.[0].unit).toBe('contracts');
      expect(map.props.tooltipRows?.[0].comparison.label).toBe('MoM');
      expect(map.props.pinnedSummary?.fields[0]).toMatchObject({
        label: 'Global Total',
        unit: 'customers',
      });
      expect(map.props.legend?.categoryLabel).toBe('Region Category');
      expect(localized.detailViews[0].components[0].props.rowNumber.title).toBe('Detail #');

      // Explicit page unit message overrides built-in hidden quantifier, while default still hides it.
      expect(localizeDisplayUnit('家', 'en-US')).toBe('');
      expect(localizeDisplayUnit('家', 'en-US', { 家: 'customers' })).toBe('customers');
      expect(localizeDisplayUnit('万家', 'en-US', { 家: 'customers' })).toBe('10K customers');
    });

    it('accepts valid 6.143 i18n declaration and rejects capability violation in 6.142', (): void => {
      const valid = samplePage({
        i18n: {
          defaultLocale: 'zh-CN',
          locales: {
            'en-US': {
              messages: {
                '行权效率-代表处': 'Execution Efficiency - Rep Office',
                '{0} 效率概览': 'Efficiency Overview ({0})',
                '<span><span class="detail-title tone-positive">结论：</span>共覆盖<data>25000</data>家客户。</span>':
                  '<span><span class="detail-title tone-positive">Summary: </span>Covers <data>25000</data> customers.</span>',
              },
              overrides: {
                'section:overview.component:kpi.title': 'Key KPIs',
              },
            },
          },
        },
      });
      expect(parseInternalPage(valid).ok).toBe(true);

      const tooOld = parseInternalPage({ ...valid, schemaVersion: '6.142' });
      expect(tooOld.ok).toBe(false);
      expect(tooOld.errors.some((e): boolean => e.path === '/i18n')).toBe(true);
    });

    it('rejects empty locale bundles, broken placeholders, and tampered semantic HTML', (): void => {
      const emptyBundle = parseInternalPage(samplePage({ i18n: { locales: { 'en-US': {} } } }));
      expect(emptyBundle.ok).toBe(false);

      const badPlaceholder = parseInternalPage(
        samplePage({
          i18n: {
            locales: {
              'en-US': {
                messages: { '{0} 效率概览': 'Efficiency Overview ({1})' },
              },
            },
          },
        }),
      );
      expect(badPlaceholder.ok).toBe(false);

      const badHtml = parseInternalPage(
        samplePage({
          i18n: {
            locales: {
              'en-US': {
                messages: {
                  '<span><span class="detail-title tone-positive">结论：</span>共覆盖<data>25000</data>家客户。</span>':
                    '<script>alert(1)</script><data>25000</data>',
                },
              },
            },
          },
        }),
      );
      expect(badHtml.ok).toBe(false);

      const tamperedData = parseInternalPage(
        samplePage({
          i18n: {
            locales: {
              'en-US': {
                messages: {
                  '<span><span class="detail-title tone-positive">结论：</span>共覆盖<data>25000</data>家客户。</span>':
                    '<span><span class="detail-title tone-positive">Summary: </span><data>99999</data></span>',
                },
              },
            },
          },
        }),
      );
      expect(tamperedData.ok).toBe(false);
    });

    it('localizes display text, reorders parts, applies overrides, and preserves machine keys', (): void => {
      const doc = samplePage({
        i18n: {
          locales: {
            'en-US': {
              messages: {
                '行权效率-代表处': 'Execution Efficiency - Rep Office',
                代表处行权效率概览: 'Rep Office execution efficiency overview',
                客户分类: 'Customer Category',
                卓越NA: 'Premier NA',
                核心NA: 'Core NA',
                代表处: 'Rep Office',
                平均决策时长: 'Avg Decision Duration',
                覆盖客户数: 'Covered Customers',
                '{0} 效率概览': 'Efficiency Overview ({0})',
                核心指标: 'Core Metrics',
                分析说明: 'Analysis Notes',
                '<span><span class="detail-title tone-positive">结论：</span>共覆盖<data>25000</data>家客户。</span>':
                  '<span><span class="detail-title tone-positive">Summary: </span>Covers <data>25000</data> customers.</span>',
              },
              overrides: {
                'section:overview.component:kpi.title': 'Executive KPIs',
              },
            },
          },
        },
      });
      const localized = localizePageDocument(doc, 'en-US') as typeof doc & {
        filters: [{ label: string }, { dimension: string; options: unknown[] }];
      };
      expect(localized.meta.title).toBe('Execution Efficiency - Rep Office');
      // Built-in glossary covers 统计期间 without repeating in page.i18n
      expect(localized.filters[0].label).toBe('Period');
      // Machine option value preserved, display label localized
      expect(localized.filters[1].options[0]).toEqual({ value: '卓越NA', label: 'Premier NA' });
      // dataSources labels & units localized
      expect(localized.dataSources.summary.fields.office.label).toBe('Rep Office');
      expect(localized.dataSources.summary.fields.duration.unit).toBe('d');
      expect(localized.dataSources.summary.fields.customers.unit).toBeUndefined();
      // Dynamic parts reordered
      expect(localized.sections[0].title).toEqual({
        parts: ['Efficiency Overview (', { filter: 'period', format: 'period' }, ')'],
      });
      // Override wins over messages
      expect(localized.sections[0].components[0].props.title).toBe('Executive KPIs');
      // Machine IDs untouched
      expect(localized.id).toBe('i18n-sample');
      expect(localized.filters[1].dimension).toBe('customerCategory');
    });

    it('extracts, formats, checks, and mines glossary candidates deterministically', (): void => {
      const raw = samplePage({ schemaVersion: '6.140' });
      const glossary = {
        客户分类: 'Customer Category',
        代表处: 'Rep Office',
        卓越NA: 'Premier NA',
        核心NA: 'Core NA',
      };
      const extracted = extractPageI18n(raw, { locale: 'en-US', glossary });
      expect(extracted.coveredByGlossary).toBeGreaterThanOrEqual(5);
      expect(extracted.pending.some((item): boolean => item.source === '行权效率-代表处')).toBe(
        true,
      );
      expect(extracted.pending.some((item): boolean => item.source === '{0} 效率概览')).toBe(true);

      const translations: Record<string, string> = {
        '行权效率-代表处': 'Execution Efficiency - Rep Office',
        代表处行权效率概览: 'Rep Office overview',
        平均决策时长: 'Avg Decision Duration',
        覆盖客户数: 'Covered Customers',
        '{0} 效率概览': 'Efficiency Overview ({0})',
        核心指标: 'Core Metrics',
        分析说明: 'Analysis Notes',
        '<span><span class="detail-title tone-positive">结论：</span>共覆盖<data>25000</data>家客户。</span>':
          '<span><span class="detail-title tone-positive">Summary: </span>Covers <data>25000</data> customers.</span>',
      };
      const formatted = formatPageI18n(raw, { locale: 'en-US', glossary, translations });
      expect(formatted.missing).toEqual([]);
      expect(formatted.versionUpgraded).toBe(true);
      expect(formatted.document.schemaVersion).toBe(versionPolicy.current);
      expect(parseInternalPage(formatted.document).ok).toBe(true);

      const check = checkPageI18n(formatted.document, { locale: 'en-US', verifyRender: true });
      expect(check.ok).toBe(true);
      expect(check.issues).toEqual([]);

      const mined = mineGlossaryCandidates(
        [
          { id: 'p1', document: raw },
          { id: 'p2', document: raw },
        ],
        2,
      );
      expect(mined.some((c): boolean => c.source === '代表处' && c.pageCount === 2)).toBe(true);
    });

    it('localizes period, amount range, and period fact strings', (): void => {
      expect(formatPeriod({ start: '2026-01', end: '2026-09' }, 'en-US')).toBe(
        '2026-01 to 2026-09',
      );
      expect(formatPeriod({ start: '2026-01', end: '2026-09' }, 'zh-CN')).toBe(
        '2026-01 至 2026-09',
      );
      expect(
        appliedAmountRange({ id: 'amount', type: 'numberRange' }, { from: 10 }, new Map(), 'en-US'),
      ).toBe('10–Unlimited');
      expect(formatPeriodFact(undefined, 'main', 'latest', 0, 'en-US')).toBe(
        'Period facts unavailable',
      );
    });

    it('re-localizes dynamic filter text usages when switching runtime locale', (): void => {
      const doc = samplePage({
        i18n: {
          locales: {
            'en-US': {
              messages: { '{0} 效率概览': 'Efficiency Overview ({0})' },
            },
          },
        },
      });
      const usages = collectFilterTextValueReferences(doc);
      const localized = localizeFilterTextUsages(usages, doc as { i18n?: never }, 'en-US');
      expect(localized[0]?.composition?.value).toEqual({
        parts: ['Efficiency Overview (', { filter: 'period', format: 'period' }, ')'],
      });
    });

    it('auto-localizes high-frequency IOC terms via BUILTIN_GLOSSARY_EN_US without page i18n config', (): void => {
      for (const [source, translation] of Object.entries(BUILTIN_GLOSSARY_EN_US)) {
        expect(translation.trim().length, `empty translation for ${source}`).toBeGreaterThan(0);
        expect(translation, `CJK residual in translation for ${source}`).not.toMatch(
          /[\u4e00-\u9fff]/,
        );
      }

      const iocDoc = {
        schemaVersion: versionPolicy.current,
        id: 'ioc-glossary-auto',
        layout: 'dashboard',
        meta: { title: '伙伴健康度', description: '注：不含混合云（HCS）的数据' },
        filters: [
          { id: 'key-office', type: 'boolean', label: '仅看重点国代', default: false },
          { id: 'domestic', type: 'boolean', label: '仅国内', default: false },
          {
            id: 'region',
            type: 'dimension',
            dimension: 'region',
            label: '区域范围',
            options: [
              { value: 'CN', label: '中国区' },
              { value: 'OVERSEAS', label: '海外' },
            ],
            hierarchy: [
              { id: 'global', dimension: 'g', label: '全球' },
              { id: 'department', dimension: 'd', label: '地区部' },
              { id: 'office', dimension: 'o', label: '代表处' },
            ],
          },
          {
            id: 'customer',
            type: 'dimension',
            dimension: 'customer',
            label: '客户分类',
            options: [
              { value: 'EXCELLENT', label: '卓越NA' },
              { value: 'STRATEGIC', label: '战略NA' },
              { value: 'CORE', label: '核心NA' },
              { value: 'SMB', label: '商业客户（SMB）' },
            ],
          },
        ],
        dataSources: {
          summary: {
            fields: {
              opportunities: { type: 'number', role: 'measure', label: '机会点数' },
              win_rate: { type: 'number', role: 'measure', label: '赢单率' },
            },
            source: { type: 'inline', rows: [] },
          },
        },
        sections: [],
      };

      const localized = localizePageDocument(iocDoc, 'en-US') as typeof iocDoc;
      expect(localized.meta.title).toBe('Partner Health');
      expect(localized.meta.description).toBe('Note: Excludes Hybrid Cloud (HCS) data');
      expect(localized.filters[0].label).toBe('Key Rep Offices Only');
      expect(localized.filters[1].label).toBe('Domestic Only');
      expect(localized.filters[2].options?.map((o): string => o.label)).toEqual([
        'China',
        'Overseas',
      ]);
      expect(localized.filters[2].hierarchy?.map((h): string => h.label)).toEqual([
        'Global',
        'Regional Office',
        'Rep Office',
      ]);
      expect(localized.filters[3].options?.map((o): string => o.label)).toEqual([
        'Premier NA',
        'Strategic NA',
        'Core NA',
        'Commercial (SMB)',
      ]);
      expect(localized.dataSources.summary.fields.opportunities.label).toBe('Opportunities');
      expect(localized.dataSources.summary.fields.win_rate.label).toBe('Win Rate');

      const overridden = localizePageDocument(
        {
          ...iocDoc,
          i18n: {
            locales: {
              'en-US': {
                messages: { 仅看重点国代: 'Key Offices Only' },
              },
            },
          },
        },
        'en-US',
      ) as typeof iocDoc;
      expect(overridden.filters[0].label).toBe('Key Offices Only');
    });
  });
});

describe('adaptive-money-formats', (): void => {
  const parsePage = __m_parsePage_2;
  const fixture = (): MoneyFormatPage =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/operation-money-formats.json', 'utf8'),
    );

  it('validates the complete observable scenario and both static currency selections', (): void => {
    const input = fixture();
    const result = parsePage(input);
    expect(result.errors).toEqual([]);
    if (!result.ok) {
      throw Error('scenario must validate');
    }
    for (const currency of ['RMB', 'USD']) {
      const projected = projectSelections(
        result.page,
        new Map([['currency', { type: 'dimension', values: [currency] }]]),
      );
      const card = projected.sections[0].components[1];
      if (card.type !== 'metricCard') {
        throw Error('expected card');
      }
      expect(card.props.rows[0].unit).toBe('');
      expect(card.props.rows[0].valueField).toMatchObject({
        field: currency === 'USD' ? 'usd' : 'cny',
      });
      expect(projected.dataSources).toBe(result.page.dataSources);
    }
  });

  it.each(['cny-adaptive-trimmed', 'cny-adaptive-trimmed-no-yuan', 'usd-adaptive-km'] as const)(
    '%s is a numeric format gated at 6.88, including field defaults and text references',
    (format): void => {
      expect(formatSuitsParamType(format, 'number')).toBe(true);
      expect(formatSuitsParamType(format, 'string')).toBe(false);
      const defaults = {
        schemaVersion: '6.87',
        dataSources: { main: { fields: { amount: { defaultFormat: format } } } },
      };
      expect(requiredMinorVersion(defaults)).toBe(88);
      expect(capabilityFloorErrors(defaults)).toEqual(
        expect.arrayContaining([expect.objectContaining({ type: 'SCHEMA_ERROR' })]),
      );
      expect(
        requiredMinorVersion({
          sections: [
            {
              components: [{ id: 't', type: 'text', props: { body: { param: 'amount', format } } }],
            },
          ],
        }),
      ).toBe(88);
    },
  );

  it.each([
    ['cny-a', 'USD'],
    ['cny-b', 'USD'],
    ['usd', 'CNY'],
  ])('rejects the wrong currency on default format %s', (field, currency): void => {
    const input = fixture();
    input.dataSources.cases.fields[field].currency = currency;
    expect(parsePage(input).errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: `/dataSources/cases/fields/${field}`,
          message: '金额格式必须匹配静态货币',
        }),
      ]),
    );
  });

  it('rejects a wrong currency in a nondefault selection case', (): void => {
    const input = fixture();
    input.sections[0].components[1].props.rows[0].valueField.byFilter.cases.USD.format =
      'cny-adaptive-trimmed';
    expect(parsePage(input).ok).toBe(false);
  });

  it('rejects wrong currency on direct bindings and chart constants', (): void => {
    const input = fixture();
    input.sections[0].components[4].props.columns[1].field.format = 'usd-adaptive-km';
    expect(parsePage(input).ok).toBe(false);
    const constant = fixture();
    constant.sections[0].components[2].props.series = [
      { value: 2, format: 'usd-adaptive-km', currency: 'CNY' },
    ];
    expect(parsePage(constant).errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: '常量金额格式要求显式 currency: USD' }),
      ]),
    );
    constant.sections[0].components[2].props.series[0].currency = 'USD';
    expect(parsePage(constant).ok).toBe(true);
  });

  it('does not infer a capability from opaque query business values', (): void => {
    expect(
      requiredMinorVersion({
        dataSources: {
          main: { source: { type: 'query', query: { body: { format: 'usd-adaptive-km' } } } },
        },
      }),
    ).toBe(0);
  });
});

type FormattedReport = RawComponentPage<
  {
    title?: unknown;
    rows: Array<{ valueField: { format?: string } }>;
  },
  {
    overview: {
      fields: { gmv: { defaultFormat?: string } };
      source: { rows: Array<Record<string, unknown>> };
    };
  }
>;

describe('million-format', (): void => {
  const document = (): FormattedReport =>
    JSON.parse(readFileSync('packages/page/fixtures/contract-valid/inline-report.json', 'utf8'));

  it.each(['compact-million-0', 'compact-million-1', 'compact-million-2'] as const)(
    '%s 在字段绑定和默认格式中要求6.5',
    (format): void => {
      for (const location of ['binding', 'default', 'param']) {
        const raw = document();
        raw.schemaVersion = '6.5';
        if (location === 'binding') {
          raw.sections[0].components[1].props.rows[0].valueField.format = format;
        }
        if (location === 'default') {
          raw.dataSources.overview.fields.gmv.defaultFormat = format;
        }
        if (location === 'param') {
          raw.params = [{ id: 'target', type: 'number', required: true, default: 1234567 }];
          raw.sections[0].components[0].props.title = { param: 'target', format };
        }
        expect(validatePublicPage(raw)).toEqual([]);
        expect(requiredMinorVersion(raw)).toBe(5);
        raw.schemaVersion = '6.4';
        expect(validatePublicPage(raw).length).toBeGreaterThan(0);
      }
      expect(formatSuitsParamType(format, 'number')).toBe(true);
      expect(formatSuitsParamType(format, 'string')).toBe(false);
      expect(formatSuitsParamType(format, 'dimension')).toBe(false);
    },
  );

  it('原始数据中的format同名键不提高能力下限', (): void => {
    const raw = document();
    raw.dataSources.overview.source.rows[0].format = 'compact-million-2';
    expect(requiredMinorVersion(raw)).toBe(1);
  });
});

describe('signed-number-formats', (): void => {
  const document = (): FormattedReport =>
    JSON.parse(readFileSync('packages/page/fixtures/contract-valid/inline-report.json', 'utf8'));

  it.each([
    ['number-0', 113],
    ['number-ungrouped', 123],
    ['number-0-ungrouped', 123],
    ['number-1-ungrouped', 123],
    ['number-2-ungrouped', 123],
    ['number-3-ungrouped', 123],
    ['number-4-ungrouped', 123],
    ['number-5-ungrouped', 123],
    ['number-ungrouped-signed', 123],
    ['number-1-ungrouped-signed', 123],
    ['number-2-ungrouped-signed', 123],
    ['number-3-ungrouped-signed', 123],
    ['number-4-ungrouped-signed', 123],
    ['number-5-ungrouped-signed', 123],

    ['number-3', 107],
    ['number-4', 107],
    ['number-5', 107],
    ['number-3-signed', 107],
    ['number-4-signed', 107],
    ['number-5-signed', 107],
    ['number-signed', 17],
    ['number-1-signed', 17],
    ['number-2-signed', 18],
    ['number-grouped-signed', 18],
    ['yoy-p-signed', 87],
  ] as const)(
    '%s requires 6.%s at bindings, defaults and text references',
    (format, minor): void => {
      for (const location of ['binding', 'default', 'param', 'filter', 'detail']) {
        const raw = document();
        raw.schemaVersion = `6.${minor}`;
        if (location === 'binding') {
          raw.sections[0].components[1].props.rows[0].valueField.format = format;
        }
        if (location === 'default') {
          raw.dataSources.overview.fields.gmv.defaultFormat = format;
        }
        if (location === 'param') {
          raw.params = [{ id: 'target', type: 'number', required: true, default: 3 }];
          raw.meta = { title: { param: 'target', format } };
        }
        if (location === 'filter') {
          raw.filters = [{ id: 'range', type: 'numberRange', default: { from: 0, to: 3 } }];
          raw.meta = { title: { filter: 'range', format } };
        }
        if (location === 'detail') {
          raw.detailViews = [
            {
              id: 'detail',
              mode: 'snapshot',
              components: [
                {
                  id: 'detail-table',
                  type: 'table',
                  layout: { span: 12 },
                  data: { main: 'overview' },
                  props: { columns: [{ field: { data: 'main', field: 'gmv', format } }] },
                },
              ],
            },
          ];
        }
        expect(validatePublicPage(raw), location).toEqual([]);
        expect(requiredMinorVersion(raw)).toBe(minor);
        raw.schemaVersion = `6.${minor - 1}`;
        expect(validatePublicPage(raw), location).toContainEqual(
          expect.objectContaining({ message: expect.stringContaining(`由 6.${minor} 引入`) }),
        );
      }
      expect(formatSuitsParamType(format, 'number')).toBe(true);
      expect(formatSuitsParamType(format, 'string')).toBe(false);
    },
  );

  it('does not inspect raw data or query bodies for presentation formats', (): void => {
    const raw = document();
    raw.dataSources.overview.source.rows[0].format = 'number-1-signed';
    expect(requiredMinorVersion(raw)).toBe(1);
  });

  function collectComparisonFormats(
    section: (typeof report.sections)[number],
    formats: Array<string | undefined>,
  ): void {
    for (const component of section.components) {
      if (component.type === 'metricCard') {
        for (const row of (
          component.props as {
            rows: Array<{
              changes?: Array<{ field: { format: string }; colorRule: { mode: string } }>;
            }>;
          }
        ).rows) {
          for (const change of row.changes ?? []) {
            formats.push(change.field.format);
            expect(change.colorRule.mode).toBe('sign');
          }
        }
      }
      if (component.type === 'table') {
        for (const column of (
          component.props as { columns: Array<{ field?: { field?: string; format?: string } }> }
        ).columns) {
          if (column.field?.field === 'avg-decision-time-change') {
            formats.push(column.field.format);
          }
        }
      }
    }
  }

  it('configures exactly the eight comparison bindings without changing their source defaults', (): void => {
    expect(validatePublicPage(report)).toEqual([]);
    const formats: Array<string | undefined> = [];
    const sdtSections = report.sections.filter((section): boolean =>
      [
        'sdtc-report-header',
        'rep-office-sdt-overview',
        'rep-office-efficiency-section',
        'region-efficiency-section',
        'project-efficiency-section',
        'decision-maker-efficiency-section',
      ].includes(section.id),
    );
    for (const section of sdtSections) {
      collectComparisonFormats(section, formats);
    }
    expect(formats.filter((format): boolean => format === 'number-1-signed')).toHaveLength(5);
    expect(formats.filter((format): boolean => format === 'number-signed')).toHaveLength(3);
    const sdtSourceIds = new Set<string>(
      sdtSections.flatMap((section): string[] =>
        section.components.flatMap((component): string[] =>
          Object.values(
            ('data' in component && component.data ? component.data : {}) as Record<string, string>,
          ),
        ),
      ),
    );
    for (const sourceId of sdtSourceIds) {
      for (const field of Object.values(
        (
          report.dataSources as Record<
            string,
            { fields: Record<string, { defaultFormat?: string }> }
          >
        )[sourceId].fields,
      )) {
        if ('defaultFormat' in field) {
          expect(field.defaultFormat).not.toMatch(/signed$/);
        }
      }
    }
  });

  it.each(['number-0-signed', 'number-6', 'number-6-signed', 'number-3-signed-extra'])(
    'rejects unsupported precision %s at the binding',
    (format): void => {
      const raw = document();
      raw.schemaVersion = '6.107';
      raw.sections[0].components[1].props.rows[0].valueField.format = format;
      expect(validatePublicPage(raw)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/valueField/format',
        }),
      );
    },
  );
});

describe('semantic-formats', (): void => {
  const validate = __m_validate_2;
  const fixture: RawPageFixture = JSON.parse(
    readFileSync(
      new URL('../fixtures/contract-valid/semantic-numeric-display.json', import.meta.url),
      'utf8',
    ),
  );
  it('declares semantic formatting through existing format fields and rejects older capability versions', (): void => {
    const introduced = `6.${pageCapabilities['semantic-numeric-formats'].minor}`;
    expect(fixture.schemaVersion).toBe(introduced);
    expect(validate(fixture)).toEqual([]);
    const old = { ...fixture, schemaVersion: '6.85' };
    expect(validate(old).some((error): boolean => error.message.includes(introduced))).toBe(true);
    expect(validate({ ...fixture, schemaVersion: '5.4' }).length).toBeGreaterThan(0);
  });
});

describe('display-unit', (): void => {
  const parsePage = __m_parsePage_3;
  it('accepts explicit display units while preserving the input', (): void => {
    const before = structuredClone(unitPage);
    const parsed = parsePage(unitPage);
    expect(parsed).toMatchObject({ ok: true });
    expect(unitPage).toEqual(before);
    expect(requiredMinorVersion(unitPage)).toBe(94);
  });
  it('rejects new field series and recursive column units on older and legacy documents', (): void => {
    for (const schemaVersion of ['6.85', '6.93', '5.4']) {
      expect(parsePage({ ...unitPage, schemaVersion }).ok).toBe(false);
    }
    const paths = pageCapabilities['chart-table-display-unit'].usedAt(unitPage);
    expect(paths).toContain('/sections/0/components/5/props/columns/1/children/0/unit');
  });
  it('rejects malformed units and permits old constant and pie-legend declarations', (): void => {
    const raw = structuredClone(unitPage);
    Object.assign(raw.sections[0].components[1].props, {
      series: [{ field: 'duration', unit: 12 }],
    });
    expect(parsePage(raw).ok).toBe(false);
    const old = {
      sections: [
        {
          components: [
            { type: 'barChart', props: { series: [{ value: 1, unit: '天' }] } },
            { type: 'pieChart', props: { legend: { columns: [{ field: 'value', unit: '家' }] } } },
          ],
        },
      ],
    };
    expect(pageCapabilities['chart-table-display-unit'].usedAt(old)).toEqual([]);
  });

  it('preserves chart and table units when applied currency selects another money field', async (): Promise<void> => {
    const { default: currency } = await import('../fixtures/compat/ioc-header-scenarios/ioc-header-currency-demo.json');
    const { projectFieldSelections } = await import('../src/fields/field-selection');
    const parsed = parsePage(currency);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed.errors));
    }
    const chart = parsed.page.sections[0].components[1];
    const table = parsed.page.sections[0].components[2];
    if (chart.type !== 'barChart' || table.type !== 'table') {
      throw new Error('wrong fixture components');
    }
    chart.props.series[0].unit = '业务金额';
    const column = table.props.columns[1];
    if (column.kind === 'group') {
      throw new Error('wrong fixture column');
    }
    column.unit = '业务金额';
    const projected = projectFieldSelections(
      parsed.page,
      new Map([['currency', { type: 'dimension', values: ['USD'] }]]),
    );
    expect(projected.sections[0].components[1].props).toMatchObject({
      series: [expect.objectContaining({ unit: '业务金额' })],
    });
    expect(projected.sections[0].components[2].props).toMatchObject({
      columns: expect.arrayContaining([
        expect.objectContaining({
          unit: '业务金额',
          field: expect.objectContaining({ field: 'base-usd' }),
        }),
      ]),
    });
  });
});

describe('time-format', (): void => {
  const parsePage = __m_parsePage_4;
  it('accepts time patterns, rejects malformed declarations and gates the new format by version', (): void => {
    expect(parsePage(timeFormatPage).ok).toBe(true);
    for (const format of [
      { type: 'time', pattern: '' },
      { type: 'time', pattern: 'yyyy-MM-dd' },
      { type: 'time', pattern: 'YYYY-MM-DD', timeZone: 'UTC' },
      { type: 'other', pattern: 'YYYY' },
    ]) {
      const raw = structuredClone(timeFormatPage);
      Object.assign(raw.sections[0].components[0].props.columns[1], {
        field: { data: 'main', field: 'createdAt', format },
      });
      expect(parsePage(raw)).toMatchObject({ ok: false });
    }
    const old = structuredClone(timeFormatPage);
    old.schemaVersion = '6.101';
    const rejected = parsePage(old);
    expect(rejected).toMatchObject({ ok: false });
    if (!rejected.ok) {
      expect(
        rejected.errors.some((error): boolean => error.path.includes('/columns/1/field/format')),
      ).toBe(true);
    }
    Object.assign(old.sections[0].components[0].props, {
      columns: [{ title: 'legacy', field: { data: 'main', field: 'createdAt', format: 'date' } }],
    });
    expect(parsePage(old).ok).toBe(true);
  });
});

describe('explicit-presentation', (): void => {
  const validate = __m_validate_3;
  describe('explicit local presentation', (): void => {
    it('accepts red/green mappings, fixed colors and all three chart branches', (): void => {
      expect(validate(sample)).toEqual([]);
    });
    it('rejects new declarations on older readable schemas', (): void => {
      for (const schemaVersion of ['6.11', '6.14', '6.15']) {
        expect(validate({ ...sample, schemaVersion })).toContainEqual(
          expect.objectContaining({ type: 'SCHEMA_ERROR' }),
        );
      }
    });
    it.each([
      [
        0,
        {
          columns: [
            { field: 'delta', visual: 'signed', colorRule: { mode: 'fixed', color: 'red' } },
          ],
        },
      ],
      [0, { columns: [{ field: 'name', colorRule: { mode: 'fixed', color: 'red' } }] }],
      [
        0,
        {
          columns: [
            { field: 'delta', dangerValues: ['1'], colorRule: { mode: 'fixed', color: 'red' } },
          ],
        },
      ],
      [
        1,
        {
          rows: [
            {
              label: '值',
              valueField: 'delta',
              changes: [
                {
                  label: '变化',
                  field: 'delta',
                  tone: 'auto',
                  colorRule: { mode: 'fixed', color: 'green' },
                },
              ],
            },
          ],
        },
      ],
      [2, { showSegmentLabels: true }],
      [2, { showStackTotalLabels: true }],
      [3, { showPointLabels: true }],
    ])('rejects conflicting or nonnumeric declarations in component %s', (index, props): void => {
      const document = structuredClone(sample);
      const component = document.sections[0].components[index];
      Object.assign(component.props, props);
      expect(validate(document)).toContainEqual(expect.objectContaining({ type: 'SCHEMA_ERROR' }));
    });
    it('preserves old declarations when the new rule is absent', (): void => {
      const document = structuredClone(sample);
      const column = requiredFixture(
        document.sections[0].components[0].props.columns,
        'columns',
      )[1];
      Reflect.deleteProperty(column, 'colorRule');
      Object.assign(column, { visual: 'signed' });
      expect(validate(document)).toEqual([]);
    });
  });
});

describe('presentation-operation', (): void => {
  const input = (): RawPageFixture =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/page-visibility-region-linkage.json', import.meta.url),
        'utf8',
      ),
    );
  it('edits hidden nodes by stable identity and preserves unrelated source data', (): void => {
    const page = input();
    const before = structuredClone(page);
    const result = applyPresentationOperation(page, {
      type: 'set_presentation_condition',
      target: { kind: 'section', id: 'department-norms' },
      field: 'visibleWhen',
      condition: { permission: 'read' },
    });
    expect(result.ok).toBe(true);
    expect(page).toEqual(before);
    expect(result.document?.dataSources).toEqual(before.dataSources);
    expect(
      presentationTargets(result.document).some(
        (item): boolean => item.target.id === 'conditional-child',
      ),
    ).toBe(true);
  });
  it('rejects invalid context and ambiguous targets without returning a changed document', (): void => {
    const result = applyPresentationOperation(input(), {
      type: 'set_presentation_condition',
      target: { kind: 'section', id: 'department-norms' },
      field: 'visibleWhen',
      condition: { row: 'kind', op: 'eq', value: 'department' },
    });
    expect(result.ok).toBe(false);
    expect(result.document).toBeUndefined();
  });
  it('creates a button and conditional text through the product edit implementation', (): void => {
    const button = applyPresentationOperation(input(), {
      type: 'add_button',
      sectionId: 'controls',
      componentId: 'new-button',
      label: '返回基础',
      action: { on: 'click', writeFilter: 'mode', value: 'base' },
    });
    expect(button.ok).toBe(true);
    const text = applyPresentationOperation(button.document, {
      type: 'set_text_parts',
      componentId: 'explanation',
      parts: [
        {
          id: 'only',
          text: '地区部',
          visibleWhen: { filter: 'organization', part: 'level', op: 'eq', value: 'department' },
        },
      ],
    });
    expect(text.ok).toBe(true);
  });
});
