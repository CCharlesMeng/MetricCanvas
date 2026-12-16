import { describe, expect, it } from 'vitest';
import fixture from '../../../../pages/capabilities/report/report-filters-and-queries.json';
import { parsePage } from '@metriccanvas/page';
import {
  collectFilterTextValueReferences,
  type ReportHeaderProps,
  resolveParamTextValues,
} from '@metriccanvas/page/internal';
import {
  createFilterState,
  initialFilterValues,
  initializePageParams,
  resolvePageParams,
} from '../../runtime/src';
import { filterTextPage } from '../src/filters/filter-text';
import {
  localizeRuntimeDeclaration,
  parseAndValidateDocument,
} from '../src/surface/page-document-init';

describe('composed report title state and export', (): void => {
  it('updates multiple references in whole text slots, preserves parameter text and freezes an export capture', (): void => {
    const parsed = parsePage(fixture);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const params = resolvePageParams('', parsed.page.params ?? []);
    const loaded = initializePageParams(parsed.page, params.values);
    const bindings = collectFilterTextValueReferences(
      resolveParamTextValues(fixture, { values: params.values }),
    );
    const state = createFilterState(initialFilterValues(loaded.filters ?? []));
    let shown = loaded;
    const stop = state.subscribe((values): void => {
      shown = filterTextPage(loaded, bindings, values);
    });
    function titleProps(page: typeof shown): ReportHeaderProps {
      const section = page.sections.find((s): boolean => s.id === 'title-composition');
      const header = section?.components[0];
      if (header?.type !== 'reportHeader') {
        throw new Error('组合标题缺少报告页头');
      }
      return header.props;
    }
    const title = (): string => titleProps(shown).title;
    expect(title()).toBe('2026-09 经营分析报告');
    state.write('rdf-report-month', { type: 'timePoint', granularity: 'month', value: '2026-10' });
    state.write('report-range', { type: 'timeRange', from: '2026-02', to: '2026-04' });
    expect(title()).toBe('2026-10 经营分析报告');
    const instructions = shown.sections.find((s): boolean => s.id === 'instructions')?.components[1];
    if (instructions?.type !== 'text') {
      throw new Error('缺少说明正文');
    }
    expect(instructions.props.body).toBe(
      '当前：2026-10；对照：2026-02 至 2026-04',
    );
    const capture = structuredClone(shown);
    state.write('report-range', { type: 'timeRange', from: '2026-03', to: '2026-03' });
    expect(titleProps(shown).asOf?.value).toBe('2026-03 对照分析');
    state.write('rdf-report-month', { type: 'timePoint', granularity: 'month', value: 'invalid' });
    expect(title()).toBe('2026-10 经营分析报告');
    state.write('rdf-report-month', null);
    expect(title()).toBe('全部期间 经营分析报告');
    expect(titleProps(capture).title).toBe('2026-10 经营分析报告');
    expect(titleProps(shown).subtitle).toBe(
      '打开时名称：经营分析报告；已应用月份：全部期间',
    );
    expect(shown.dataSources).toBe(loaded.dataSources);
    expect(params.values.get('report-name')).toBe('经营分析报告');
    const original = fixture.sections.find((s): boolean => s.id === 'title-composition')?.components[0];
    if (!original || !('title' in original.props)) {
      throw new Error('原始页头缺少标题');
    }
    const originalTitle = original.props.title;
    if (!originalTitle || typeof originalTitle !== 'object' || !('parts' in originalTitle)) {
      throw new Error('原始标题不再是组合文本');
    }
    expect(originalTitle.parts).toHaveLength(3);
    stop();
  });

  it('localizes param-only, mixed param+filter, and filter-only parts compositions before param flattening', (): void => {
    const raw = {
      schemaVersion: '6.150',
      id: 'i18n-parts-runtime',
      layout: 'report',
      params: {
        query: {
          dimensions: [{ id: 'regions', dim_name: 'region', dim_value_list: ['APAC', 'EU'] }],
          times: [{ id: 'window', granularity: 'month', start: '2026-01', end: '2026-06' }],
        },
        display: [{ id: 'rep-office', type: 'string', value: 'Germany' }],
      },
      filters: [
        {
          id: 'mtime',
          type: 'timePoint',
          label: '月份',
          granularity: 'month',
          default: '2026-10',
        },
      ],
      dataSources: {},
      sections: [
        {
          id: 'main',
          title: { parts: ['本月合同：', { filter: 'mtime' }] },
          components: [
            {
              id: 'hdr',
              type: 'reportHeader',
              layout: { span: 12 },
              props: {
                title: { parts: ['代表处：', { param: 'rep-office' }] },
                subtitle: { parts: [{ param: 'rep-office' }, '合同（', { filter: 'mtime' }, '）'] },
                asOf: { label: '范围', value: { param: 'window' } },
                badge: { param: 'regions' },
              },
            },
            {
              id: 'note',
              type: 'text',
              layout: { span: 12 },
              props: {
                body: '说明正文',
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
              月份: 'Month',
              范围: 'Window',
              说明正文: 'Summary note',
              '代表处：{0}': 'Rep Office: {0}',
              '{0}合同（{1}）': '{1} Contracts for {0}',
              '本月合同：{0}': 'Monthly Contracts: {0}',
            },
            overrides: {
              'section:main.title': 'Active Contracts ({0})',
            },
          },
        },
      },
    };

    const parsed = parseAndValidateDocument(raw, '', undefined, undefined);
    if (!parsed.ok) {
      throw new Error(JSON.stringify(parsed));
    }

    const { localized, usages } = localizeRuntimeDeclaration(
      parsed.loaded,
      raw,
      parsed.params,
      collectFilterTextValueReferences(
        resolveParamTextValues(raw, { values: parsed.params.values }),
      ),
      'en-US',
    );
    const values = initialFilterValues(localized.filters ?? []);
    const shown = filterTextPage(localized, usages, values, new Set(), 'en-US');

    const hdr = shown.sections[0].components[0];
    expect(hdr.type).toBe('reportHeader');
    if (hdr.type !== 'reportHeader') {
      return;
    }
    expect(hdr.props.title).toBe('Rep Office: Germany');
    expect(hdr.props.subtitle).toBe('2026-10 Contracts for Germany');
    expect(hdr.props.asOf?.value).toBe('2026-01 to 2026-06');
    expect(hdr.props.badge).toBe('APAC, EU');
    expect(shown.sections[0].title).toBe('Active Contracts (2026-10)');
  });
});
