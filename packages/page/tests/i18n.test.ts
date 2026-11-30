import { describe, expect, it } from 'vitest';
import {
  appliedAmountRange,
  checkPageI18n,
  collectFilterTextValueReferences,
  extractPageI18n,
  formatPageI18n,
  formatPeriod,
  formatPeriodFact,
  localizeDisplayUnit,
  localizeFilterTextUsages,
  localizePageDocument,
  mineGlossaryCandidates,
  normalizeLocale,
  parsePage,
  versionPolicy,
} from '../src/internal';

function samplePage(overrides: Record<string, unknown> = {}) {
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

describe('page i18n schema 6.143 and core localization', () => {
  it('normalizes host locale variants cleanly', () => {
    expect(normalizeLocale(undefined)).toBe('zh-CN');
    expect(normalizeLocale('zh_CN')).toBe('zh-CN');
    expect(normalizeLocale('en_US')).toBe('en-US');
    expect(normalizeLocale('en')).toBe('en-US');
    expect(normalizeLocale('EN_gb')).toBe('en-GB');
  });

  it('localizes display units per ADR-0133 rules', () => {
    expect(localizeDisplayUnit('天', 'en-US')).toBe('d');
    expect(localizeDisplayUnit('分钟', 'en-US')).toBe('min');
    expect(localizeDisplayUnit('小时', 'en-US')).toBe('h');
    expect(localizeDisplayUnit('P', 'en-US')).toBe('p');
    expect(localizeDisplayUnit('个', 'en-US')).toBe('');
    expect(localizeDisplayUnit('家', 'en-US')).toBe('');
    expect(localizeDisplayUnit('人', 'en-US')).toBe('');
    expect(localizeDisplayUnit('次', 'en-US')).toBe('');
    expect(localizeDisplayUnit('万家', 'en-US')).toBe('10K');
    expect(localizeDisplayUnit('天', 'zh-CN')).toBe('天');
  });

  it('accepts valid 6.143 i18n declaration and rejects capability violation in 6.142', () => {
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
    expect(parsePage(valid).ok).toBe(true);

    const tooOld = parsePage({ ...valid, schemaVersion: '6.142' });
    expect(tooOld.ok).toBe(false);
    expect(tooOld.errors.some((e) => e.path === '/i18n')).toBe(true);
  });

  it('rejects empty locale bundles, broken placeholders, and tampered semantic HTML', () => {
    const emptyBundle = parsePage(samplePage({ i18n: { locales: { 'en-US': {} } } }));
    expect(emptyBundle.ok).toBe(false);

    const badPlaceholder = parsePage(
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

    const badHtml = parsePage(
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

    const tamperedData = parsePage(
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

  it('localizes display text, reorders parts, applies overrides, and preserves machine keys', () => {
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
    const localized = localizePageDocument(doc, 'en-US') as Record<string, any>;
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

  it('extracts, formats, checks, and mines glossary candidates deterministically', () => {
    const raw = samplePage({ schemaVersion: '6.140' });
    const glossary = { 客户分类: 'Customer Category', 代表处: 'Rep Office', 卓越NA: 'Premier NA', 核心NA: 'Core NA' };
    const extracted = extractPageI18n(raw, { locale: 'en-US', glossary });
    expect(extracted.coveredByGlossary).toBeGreaterThanOrEqual(5);
    expect(extracted.pending.some((item) => item.source === '行权效率-代表处')).toBe(true);
    expect(extracted.pending.some((item) => item.source === '{0} 效率概览')).toBe(true);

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
    expect(parsePage(formatted.document).ok).toBe(true);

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
    expect(mined.some((c) => c.source === '代表处' && c.pageCount === 2)).toBe(true);
  });

  it('localizes period, amount range, and period fact strings', () => {
    expect(formatPeriod({ start: '2026-01', end: '2026-09' }, 'en-US')).toBe('2026-01 to 2026-09');
    expect(formatPeriod({ start: '2026-01', end: '2026-09' }, 'zh-CN')).toBe('2026-01 至 2026-09');
    expect(
      appliedAmountRange(
        { id: 'amount', type: 'numberRange' },
        { from: 10 },
        new Map(),
        'en-US',
      ),
    ).toBe('10–Unlimited');
    expect(formatPeriodFact(undefined, 'main', 'latest', 0, 'en-US')).toBe('Period facts unavailable');
  });

  it('re-localizes dynamic filter text usages when switching runtime locale', () => {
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
});
