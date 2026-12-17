import { describe, expect, it } from 'vitest';
import fixture from '../../../../page/fixtures/contract-valid/report-date-filters-page.json';
import { parsePage } from '@metriccanvas/page';
import {
  type ReportHeaderComponent,
  collectFilterTextValueReferences,
  resolveParamTextValues,
} from '@metriccanvas/page/internal';
import {
  createFilterState,
  initialFilterValues,
  initializePageParams,
  resolvePageParams,
  type FilterValues,
  type FilterValue,
} from '../../../runtime/src';
import { filterText, filterTextPage } from '../../src/filters/filter-text';
import { headerPeriod } from '../../src/report-date-header';

describe('filter text presentation and export capture', (): void => {
  it.each([
    ['month', '2026-01', '2026-05'],
    ['date', '2026-01-01', '2026-05-31'],
  ] as const)(
    'displays %s singles, ranges and equal endpoints consistently',
    (granularity, from, to): void => {
      const state = createFilterState();
      const ref = { filter: 'period', format: 'period' } as const;
      state.write('period', { type: 'timePoint', granularity, value: from });
      let values: FilterValues = initialFilterValues([]);
      const stop = state.subscribe((next): void => {
        values = next;
      });
      expect(filterText(ref, values)).toBe(from);
      state.write('period', { type: 'timeRange', from, to });
      expect(filterText(ref, values)).toBe(`${from} 至 ${to}`);
      state.write('period', { type: 'timeRange', from, to: from });
      expect(filterText(ref, values)).toBe(from);
      state.write('period', { type: 'timeRange', from: to, to: from });
      // invalid draft never enters applied state
      expect(filterText(ref, values)).toBe(from);
      state.write('period', null);
      expect(filterText(ref, values)).toBe('全部期间');
      stop();
    },
  );
  it('updates multiple text slots, preserves static text and parameters, and freezes exported text', (): void => {
    const raw: {
      schemaVersion: string;
      sections: Array<{
        id: string;
        title?: unknown;
        components: Array<{
          id: string;
          type: string;
          layout: { span: number };
          props: Record<string, unknown>;
        }>;
      }>;
      params: Record<string, unknown>;
    } = structuredClone(fixture);
    raw.schemaVersion = '6.15';
    raw.sections[0].components[0].props.asOf = {
      label: '报告期间',
      value: { filter: 'period-filter', format: 'period' },
    };
    raw.sections[0].components[0].props.subtitle = { param: 'period', format: 'period' };
    raw.params.display = [{ id: 'optional-tag', type: 'string', required: false }];
    raw.sections[0].components[0].props.tags = [
      { param: 'optional-tag' },
      { filter: 'period-filter', format: 'period' },
    ];
    raw.sections.push({
      id: 'caption',
      title: { filter: 'period-filter', format: 'period' },
      components: [
        {
          id: 'caption-text',
          type: 'text',
          layout: { span: 12 },
          props: { body: { filter: 'period-filter', format: 'period' } },
        },
      ],
    });
    const parsed = parsePage(raw);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const params = resolvePageParams('', parsed.page.params ?? []);
    const loaded = initializePageParams(parsed.page, params.values);
    const bindings = collectFilterTextValueReferences(
      resolveParamTextValues(raw, { values: params.values }),
    );
    const state = createFilterState(initialFilterValues(loaded.filters ?? []));
    let shown = loaded;
    const stop = state.subscribe((values): void => {
      shown = filterTextPage(loaded, bindings, values);
    });
    state.write('period-filter', { type: 'timeRange', from: '2026-02', to: '2026-04' });
    function reportHeader(page: typeof shown): ReportHeaderComponent {
      const candidate = page.sections[0].components[0];
      if (candidate.type !== 'reportHeader') {
        throw Error('header');
      }
      return candidate;
    }
    const header = reportHeader(shown);
    expect(header.props.asOf?.value).toBe('2026-02 至 2026-04');
    expect(header.props.subtitle).toBe('2026-01 至 2026-06');
    expect(header.props.tags).toEqual(['2026-02 至 2026-04']);
    expect(shown.sections[2].title).toBe('2026-02 至 2026-04');
    expect(params.values.get('period')).toEqual({ start: '2026-01', end: '2026-06' });
    expect(shown.dataSources).toBe(loaded.dataSources);
    const capture = structuredClone(shown);
    state.write('period-filter', { type: 'timeRange', from: '2026-03', to: '2026-05' });
    expect(reportHeader(capture).props.asOf?.value).toBe('2026-02 至 2026-04');
    expect(reportHeader(shown).props.asOf?.value).toBe('2026-03 至 2026-05');
    stop();
  });
  it('gates implicit legacy header overriding instead of inventing text in new pages', (): void => {
    const props = {
      title: '报告',
      filterIds: ['period'],
      asOf: { label: '版本', value: '静态初稿' },
    };
    const values = new Map([
      ['period', { type: 'timeRange' as const, from: '2026-01', to: '2026-05' }],
    ]);
    const filters = [{ id: 'period', type: 'timeRange' as const }];
    expect(headerPeriod(props, filters, values, '6.14')).toBe('2026-01 至 2026-05');
    expect(headerPeriod(props, filters, values, '6.15')).toBeUndefined();
  });
});

it.each([
  [{}, '—'],
  [{ from: 0 }, '≥ 0'],
  [{ to: 15 }, '≤ 15'],
  [{ from: 10, to: 10 }, '10'],
  [{ from: -2, to: 10 }, '-2 至 10'],
] as const)('presents applied numeric bounds consistently %j', (range, expected): void => {
  expect(filterText({ filter: 'n' }, new Map([['n', { type: 'numberRange', ...range }]]))).toBe(
    expected,
  );
});

it('projects only selected dimensions and nonempty searches into visible text', (): void => {
  const reference = { filter: 'region' };
  expect(filterText(reference, new Map())).toBe('—');
  expect(
    filterText(
      reference,
      new Map([['region', { type: 'dimension', dimension: 'area', values: [] }]]),
    ),
  ).toBe('—');
  const values: FilterValues = new Map([
    ['region', { type: 'dimension', dimension: 'area', values: ['A', 'B'] }],
  ]);
  expect(filterText(reference, values, [], 'en-US')).toBe('A, B');
  expect(filterText(reference, new Map([['region', { type: 'search', query: '' }]]))).toBe('—');
  expect(filterText(reference, new Map([['region', { type: 'search', query: '杭州' }]]))).toBe(
    '杭州',
  );
});

it('compares formatted bounds and preserves the locale separator for distinct values', (): void => {
  const reference = { filter: 'n', format: 'number-1' } as const;
  const text = (to: number): string =>
    filterText(
      reference,
      new Map([['n', { type: 'numberRange', from: 1.21, to }]]),
      [],
      'en-US',
    );
  expect(text(1.24)).toBe('1.2');
  expect(text(2.31)).toBe('1.2 to 2.3');
});

it('uses the applied currency scale before formatting ordinary numeric bounds', (): void => {
  const values: FilterValues = new Map<string, FilterValue>([
    ['amount', { type: 'numberRange', from: 0, to: 20000 }],
    ['currency', { type: 'dimension', dimension: 'currency', values: ['CNY'] }],
  ]);
  expect(
    filterText({ filter: 'amount', format: 'number-1' }, values, [
      {
        id: 'amount',
        type: 'numberRange',
        units: {
          filterId: 'currency',
          cases: { CNY: { label: '万元', scale: 10000, currency: 'CNY' } },
        },
      },
    ]),
  ).toBe('0～2万元');
});
