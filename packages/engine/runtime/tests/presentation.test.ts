import { readFileSync } from 'node:fs';
import { projectChartSeries } from '@metriccanvas/data-execution/runtime';
import { parsePage, validate } from '@metriccanvas/page';
import {
  type Component,
  type FieldValue,
  type Page,
  type BarChartComponent,
  type BarChartProps,
  type ConditionContext,
  type LineChartProps,
} from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import legacyMetrics from '../../../page/tests/fixtures/metric-before-legacy.json';
import sample from '../../../page/fixtures/contract-valid/chart-series-visibility.json';
import example from '../../../page/fixtures/contract-valid/metric-card-change-visibility.json';
import { metricConnectionItems } from '../../runtime-ui/src/section-layout/metric-connections';
import { barOption, barSeriesOrder } from '../../widgets/src/components/bar-chart/options';
import { lineOption } from '../../widgets/src/components/line-chart/options';
import { cartesianChartSource } from '../../widgets/src/shared/charts/chart-series-presentation';
import { type MainDataSlots } from '../../widgets/src/shared/component-data';
import { compilePresentation, resolvePresentationRow } from '../src/presentation';
import type { BarSeriesOption, EChartsOption, LineSeriesOption } from 'echarts';
import { requiredFixture } from './required-fixture';

describe('presentation', (): void => {
  const parsed = parsePage(
    JSON.parse(
      readFileSync(
        new URL(
          '../../../page/fixtures/contract-valid/page-visibility-region-linkage.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  it('projects the feature page without pruning the source document or collapsing an empty parent', (): void => {
    const presentation = compilePresentation(page).evaluate({
      filters: new Map([['organization', { type: 'dimension', level: 'department', values: [] }]]),
    });
    expect(presentation.sections.some((s): boolean => s.id === 'department-norms')).toBe(false);
    const retained = presentation.sections.find((s): boolean => s.id === 'retained-container');
    expect(retained?.title).toBe('保留的父容器');
    expect(retained?.components).toEqual([]);
    expect(page.sections.find((s): boolean => s.id === 'retained-container')?.components).toHaveLength(1);
    const tabs = presentation.sections
      .flatMap((s): Component[] => s.components)
      .find((c): c is Extract<typeof c, { type: 'tabContainer' }> => c.type === 'tabContainer');
    expect(tabs?.props.tabs.map((t): string => t.id)).toEqual(['office']);
    const table = page.sections
      .flatMap((s): Component[] => s.components)
      .find((c): boolean => c.type === 'table' && c.id === 'projected-table');
    if (!table || table.type !== 'table') {
      throw Error('missing fixture table');
    }
    const source = page.dataSources.rows;
    if (source.source.type !== 'inline') {
      throw Error('missing inline source');
    }
    expect(presentation.rows(table, source.source.rows).map((r): FieldValue => r.id)).toEqual(['a', 'b']);
  });
  it('preserves the parent even when all tab conditions deny', (): void => {
    const copy = structuredClone(page);
    const tabs = copy.sections
      .flatMap((s): Component[] => s.components)
      .find((c): c is Extract<typeof c, { type: 'tabContainer' }> => c.type === 'tabContainer');
    if (!tabs || tabs.type !== 'tabContainer') {
      throw Error('missing tabs');
    }
    tabs.props.tabs.forEach(
      (tab): { permission: string } => (tab.visibleWhen = { permission: 'no' }),
    );
    const result = compilePresentation(copy).evaluate({
      filters: new Map(),
      displaySnapshot: {
        permissionRevision: 'a',
        values: {},
        permissions: { no: { status: 'ready', value: false } },
      },
    });
    const render = result.sections
      .flatMap((s): Component[] => s.components)
      .find((c): c is Extract<typeof c, { type: 'tabContainer' }> => c.type === 'tabContainer');
    expect(render?.props.tabs).toEqual([]);
  });

  it('uses nested entry conditions for both visibility and execution', (): void => {
    const result = compilePresentation(page).evaluate({
      filters: new Map([['mode', { type: 'dimension', values: ['base'] }]]),
    });
    const entry = { navigate: { href: '/page', enabledWhen: { permission: 'write' } } };
    expect(
      result.gate(entry as import('@metriccanvas/page/internal').PolicyNode, { kind: 'office' })
        .enabled,
    ).toBe(false);
  });

  it('hides a standalone button when its sole action is ineligible', (): void => {
    const copy = structuredClone(page);
    const button = copy.sections
      .flatMap((section): Component[] => section.components)
      .find(
        (component): component is Extract<typeof component, { type: 'button' }> =>
          component.type === 'button',
      );
    if (!button || button.type !== 'button') {
      throw Error('missing button');
    }
    button.props.action.visibleWhen = { permission: 'missing' };
    const result = compilePresentation(copy).evaluate({ filters: new Map() });
    expect(
      result.sections
        .flatMap((section): Component[] => section.components)
        .some((component): boolean => component.id === button.id),
    ).toBe(false);
    expect(result.component(button.id)).toMatchObject({ eligible: false, enabled: false });
  });

  it('re-resolves callback rows and rejects removed, missing or ambiguous identities', (): void => {
    const table = page.sections
      .flatMap((section): Component[] => section.components)
      .find((component): boolean => component.id === 'projected-table');
    if (!table || table.type !== 'table') {
      throw Error('missing table');
    }
    const before = { id: 'a', name: 'old' };
    const current = { id: 'a', name: 'current' };
    expect(resolvePresentationRow(table, [current], before)).toBe(current);
    expect(resolvePresentationRow(table, [], before)).toBeUndefined();
    expect(resolvePresentationRow(table, [current, { ...current }], before)).toBeUndefined();
    expect(resolvePresentationRow(table, [{}], {})).toBeUndefined();
  });

  it('hides filter controls without deleting the declared filter or its applied state', (): void => {
    const copy = structuredClone(page);
    const filter = copy.filters?.find((filter): boolean => filter.id === 'mode');
    if (!filter) {
      throw Error('missing filter');
    }
    filter.visible = true;
    filter.visibleWhen = { filter: 'organization', part: 'level', op: 'ne', value: 'department' };
    const filters: import('@metriccanvas/page/internal').ConditionContext['filters'] = new Map([
      ['organization', { type: 'dimension', level: 'department', values: [] }],
      ['mode', { type: 'dimension', values: ['base'] }],
    ]);
    const result = compilePresentation(copy).evaluate({ filters });
    expect(result.filters.some((filter): boolean => filter.id === 'mode')).toBe(false);
    expect(copy.filters?.some((filter): boolean => filter.id === 'mode')).toBe(true);
    expect(filters.get('mode')?.values).toEqual(['base']);
  });

  it('breaks original metric connections at hidden endpoints without changing the page', (): void => {
    const document = structuredClone(legacyMetrics);
    document.schemaVersion = '6.35';
    const section = requiredFixture(
      document.sections.find((item): boolean => item.id === 'equation'),
      'equation',
    );
    Object.assign(section.components[1], { visibleWhen: { permission: 'read' } });
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const program = compilePresentation(parsed.page);
    const evaluate = (value: boolean): Component[] =>
      requiredFixture(
        program
          .evaluate({
            filters: new Map(),
            displaySnapshot: {
              permissionRevision: 'a',
              values: {},
              permissions: { read: { status: 'ready', value } },
            },
          })
          .sections.find((section): boolean => section.id === 'equation'),
        'page section',
      ).components;
    const hidden = evaluate(false);
    expect(
      metricConnectionItems(hidden).map((item): string[] =>
        item.members.map((member): string => member.component.id),
      ),
    ).toEqual([[section.components[0].id], [section.components[2].id, section.components[3].id]]);
    expect(
      requiredFixture(
        parsed.page.sections.find((section): boolean => section.id === 'equation'),
        'page section',
      ).components[2].layout,
    ).toHaveProperty('before');
    expect(metricConnectionItems(evaluate(true))).toHaveLength(1);
  });
});

describe('chart-series-visibility', (): void => {
  function fixture(): { page: Page; data: MainDataSlots } {
    const parsed = parsePage(structuredClone(sample));
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const source = parsed.page.dataSources.trend;
    if (source.source.type !== 'inline') {
      throw Error('expected inline data');
    }
    const data: MainDataSlots = {
      main: { fields: source.fields, snapshot: { status: 'ready', rows: source.source.rows } },
    };
    return { page: parsed.page, data };
  }
  function input(scope = 'office', value = true): Omit<ConditionContext, 'declarations'> {
    return {
      filters: new Map([
        ['scope', { type: 'dimension', values: [scope] }],
        ['show-rate', { type: 'boolean', value }],
      ]),
    };
  }
  function mixed(props: BarChartProps, data: MainDataSlots): EChartsOption {
    const source = cartesianChartSource(
      (): EChartsOption => barOption(data, props),
      props,
      { componentId: 'mixed', componentType: 'barChart', path: '/props/echartsOption' },
      barSeriesOrder(props),
    );
    expect(source.failure).toBeUndefined();
    return requiredFixture(source.extended ?? source.base, 'series source');
  }
  type MixedSeries = BarSeriesOption | LineSeriesOption;

  function seriesOf(option: ReturnType<typeof mixed>): MixedSeries[] {
    return (Array.isArray(option.series) ? option.series : []) as MixedSeries[];
  }
  function projectedChart(
    program: ReturnType<typeof compilePresentation>,
    context: Omit<ConditionContext, 'declarations'>,
  ): BarChartComponent {
    return program.evaluate(context).sections[1].components[0] as BarChartComponent;
  }

  it('hides/restores one mixed series, legend and unused axis while preserving data, colors and patches', (): void => {
    const { page, data } = fixture();
    const before = JSON.stringify(page);
    const program = compilePresentation(page);
    const shown = mixed(projectedChart(program, input()).props, data);
    for (const context of [input('global'), input('office', false)]) {
      const chart = projectedChart(program, context);
      expect(chart.props.series.map((series): string | undefined => series.label)).toEqual(['销售额', '目标额']);
      const hidden = mixed(chart.props, data);
      expect(seriesOf(hidden).map((series): string | number | undefined => series.name)).toEqual(['销售额', '目标额']);
      expect(hidden.legend).toMatchObject({ data: ['销售额', '目标额'] });
      expect(hidden.yAxis).toEqual([
        expect.any(Object),
        expect.objectContaining({ show: false, name: '', splitLine: { show: false } }),
      ]);
      expect(seriesOf(hidden).map((series): MixedSeries['data'] => series.data)).toEqual(
        seriesOf(shown)
          .slice(0, 2)
          .map((series): MixedSeries['data'] => series.data),
      );
      expect(seriesOf(hidden)[1]).toMatchObject({
        lineStyle: { type: 'dashed' },
        itemStyle: seriesOf(shown)[1].itemStyle,
      });
    }
    const restored = mixed(projectedChart(program, input()).props, data);
    expect(seriesOf(restored)[2]).toMatchObject({
      name: '达成率',
      lineStyle: { width: 4 },
      yAxisIndex: 1,
    });
    expect(JSON.stringify(page)).toBe(before);
  });

  it('keeps original palette and patch indices when the middle line disappears', (): void => {
    const { page, data } = fixture();
    const declared = (page.sections[1].components[0] as BarChartComponent).props;
    declared.series[1].visibleWhen = { permission: 'plan' };
    const program = compilePresentation(page);
    const visible = mixed(
      projectedChart(program, {
        ...input(),
        displaySnapshot: {
          permissionRevision: '1',
          values: {},
          permissions: { plan: { status: 'ready', value: true } },
        },
      }).props,
      data,
    );
    const hidden = mixed(projectedChart(program, input()).props, data);
    expect(seriesOf(hidden).map((series): string | number | undefined => series.name)).toEqual(['销售额', '达成率']);
    expect(seriesOf(hidden)[1]).toMatchObject({
      lineStyle: { width: 4 },
      itemStyle: seriesOf(visible)[2].itemStyle,
    });
  });

  it('retains an empty chart title and removes all series without changing its source', (): void => {
    const { page, data } = fixture();
    const rendered = compilePresentation(page).evaluate(input('global')).sections[1]
      .components[1];
    if (rendered.type !== 'lineChart') {
      throw Error('expected line chart');
    }
    expect(rendered.props.title).toBe('单系列对照：隐藏后保留标题');
    expect(rendered.props.series).toEqual([]);
    const result = cartesianChartSource(
      (): EChartsOption => lineOption(data, rendered.props),
      rendered.props,
      { componentId: rendered.id, componentType: 'lineChart', path: '/props/echartsOption' },
      [],
    );
    expect(result.failure).toBeUndefined();
    expect(result.extended).toMatchObject({
      series: [],
      legend: { show: false },
      yAxis: { show: false },
    });
    expect(data.main.snapshot.rows).toHaveLength(3);
  });

  it.each(['pending', 'error'] as const)('fails closed on %s permission facts', (status): void => {
    const { page } = fixture();
    const declared = (page.sections[1].components[0] as BarChartComponent).props;
    declared.series[2].visibleWhen = { permission: 'rate' };
    const chart = projectedChart(compilePresentation(page), {
      ...input(),
      displaySnapshot: {
        permissionRevision: '1',
        permissions: { rate: { status } },
        values: {},
      },
    });
    expect(chart.props.series).toHaveLength(2);
  });

  it('preserves implicit secondary ownership and formatting when the first line is hidden', (): void => {
    const { data } = fixture();
    const original: LineChartProps = {
      xField: 'month',
      dualAxis: true,
      series: [
        { field: 'sales', visibleWhen: { permission: 'sales' } },
        { field: 'rate' },
        { value: 50, format: 'percent-0' },
      ],
    };
    const props = projectChartSeries(original, (series): boolean => !series.visibleWhen);
    const result = cartesianChartSource(
      (): EChartsOption => lineOption(data, props),
      props,
      { componentId: 'lines', componentType: 'lineChart', path: '/props/echartsOption' },
      [0, 1],
    );
    expect(
      seriesOf(requiredFixture(result.base, 'base series')).map((series): number | undefined =>
        'yAxisIndex' in series ? series.yAxisIndex : 0,
      ),
    ).toEqual([1, 1]);
    const axes = requiredFixture(result.base, 'base series').yAxis;
    expect(axes).toEqual([
      expect.objectContaining({ show: false }),
      expect.objectContaining({ alignTicks: false, splitLine: { show: true } }),
    ]);
    if (!Array.isArray(axes)) {
      throw Error('expected dual axes');
    }
    const formatter = requiredFixture(axes[1].axisLabel, 'axis label').formatter;
    expect(formatter).toBeTypeOf('function');
    expect(axes[1].name).toBeUndefined();
    expect((formatter as (value: number) => string)(25)).toBe('25%');
  });

  it('repeated presentation projection preserves declaration indices and advanced patches', (): void => {
    const { page, data } = fixture();
    const declaration = (page.sections[1].components[0] as BarChartComponent).props;
    declaration.series[1].visibleWhen = { permission: 'plan' };
    const once = projectChartSeries(declaration, (series): boolean => series !== declaration.series[1]);
    const twice = projectChartSeries(once, (series): boolean => series !== declaration.series[1]);
    expect(JSON.stringify(seriesOf(mixed(twice, data)))).toBe(
      JSON.stringify(seriesOf(mixed(once, data))),
    );
  });

  it('recalculates visible stacked totals and keeps declaration patches after stack reordering', (): void => {
    const { data } = fixture();
    const declaration: BarChartProps = {
      categoryField: 'month',
      stacked: true,
      showStackTotalLabels: true,
      series: [
        { value: 10, label: 'A', stackOrder: 2 },
        { value: 20, label: 'B', stackOrder: 0, visibleWhen: { permission: 'b' } },
        { value: 30, label: 'C', stackOrder: 1 },
      ],
      echartsOption: {
        series: [{ itemStyle: { color: '#111111' } }, {}, { itemStyle: { color: '#333333' } }],
      },
    };
    const props = projectChartSeries(declaration, (series): boolean => !series.visibleWhen);
    const result = mixed(props, data);
    expect(seriesOf(result).map((series): string | number | undefined => series.name)).toEqual(['C', 'A']);
    expect(seriesOf(result).map((series): NonNullable<MixedSeries['itemStyle']>['color'] => series.itemStyle?.color)).toEqual([
      '#333333',
      '#111111',
    ]);
    expect(seriesOf(result)[1].markPoint).toMatchObject({
      data: [{ value: 40 }, { value: 40 }, { value: 40 }],
    });
  });

  it('keeps explicit unit names aligned with projected visible series and legend entries', (): void => {
    const { page, data } = fixture();
    const chart = page.sections[1].components[0] as BarChartComponent;
    chart.props.series.forEach((series, index): void => {
      series.unit = index === 2 ? '%' : '元';
    });
    const program = compilePresentation(page);
    const hidden = mixed(projectedChart(program, input('global')).props, data);
    expect(seriesOf(hidden).map((series): string | number | undefined => series.name)).toEqual(['销售额（元）', '目标额（元）']);
    expect(hidden.legend).toMatchObject({ data: ['销售额（元）', '目标额（元）'] });
  });
});

describe('metric-card-change-visibility', (): void => {
  function filtersFor(
    mode: 'year' | 'quarter' | 'month' | 'last12Months' | undefined,
  ): ConditionContext['filters'] {
    if (!mode) {
      return new Map();
    }
    if (mode === 'last12Months') {
      return new Map([['period', { type: 'timeRange', selection: { mode } }]]);
    }
    const values = { year: '2026', quarter: '2026-Q1', month: '2026-01' };
    return new Map([['period', { type: 'timeRange', selection: { mode, value: values[mode] } }]]);
  }

  it.each([
    ['year', ['同比'], ['同比', '较目标']],
    ['quarter', ['同比'], ['同比', '较目标']],
    ['month', ['环比'], ['环比', '较目标']],
    ['last12Months', [], ['较目标']],
    [undefined, [], ['较目标']],
  ] as const)(
    'projects the main and secondary change items for %s',
    (mode, mainLabels, secondaryLabels): void => {
      const parsed = parsePage(example);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      const declared = parsed.page.sections[1].components[0];
      if (declared.type !== 'metricCard') {
        throw Error('expected metric card');
      }
      const before = structuredClone(parsed.page);
      const projected = compilePresentation(parsed.page).evaluate({ filters: filtersFor(mode) })
        .sections[1].components[0];
      if (projected.type !== 'metricCard') {
        throw Error('expected projected metric card');
      }

      expect(projected.props.rows[0].changes?.map((change): string => change.label)).toEqual(mainLabels);
      expect(projected.props.secondaryRows?.[0]?.changes?.map((change): string => change.label)).toEqual(
        secondaryLabels,
      );
      expect(projected.props.rows[0].valueField).toEqual(declared.props.rows[0].valueField);
      expect(projected.props.secondaryRows?.[0]?.valueField).toEqual(
        declared.props.secondaryRows?.[0]?.valueField,
      );
      expect(projected.data).toEqual(declared.data);
      expect(parsed.page).toEqual(before);
    },
  );

  it('reports both row paths when a 6.135 document uses the new capability', (): void => {
    const errors = validate({ ...example, schemaVersion: '6.135' });
    for (const key of ['rows', 'secondaryRows']) {
      for (const index of [0, 1]) {
        expect(errors).toContainEqual(
          expect.objectContaining({
            path: `/sections/1/components/0/props/${key}/0/changes/${index}/visibleWhen`,
            message: expect.stringContaining('由 6.136 引入'),
          }),
        );
      }
    }
  });

  it('retains the identity of an unconditional card without a secondary panel', (): void => {
    const card = structuredClone(example.sections[1].components[0]);
    const props = card.props;
    if (!('rows' in props)) {
      throw Error('expected metric card');
    }
    Reflect.deleteProperty(props, 'secondaryRows');
    for (const change of props.rows[0].changes) {
      Reflect.deleteProperty(change, 'visibleWhen');
    }
    const parsed = parsePage({
      ...example,
      schemaVersion: '6.135',
      filters: [],
      sections: [{ id: 'metrics', components: [card] }],
    });
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const projected = compilePresentation(parsed.page).evaluate({ filters: new Map() }).sections[0]
      .components[0];
    expect(projected).toBe(parsed.page.sections[0].components[0]);
  });
});

describe('pending-period-and-slot-reservation', (): void => {
  const contractOverviewRaw: unknown = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/business/dashboard/ioc/commercial/contract-business-overview.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const contractOverviewParsed = parsePage(contractOverviewRaw);
  if (!contractOverviewParsed.ok) {
    throw Error(JSON.stringify(contractOverviewParsed.errors));
  }
  const contractOverviewPage = contractOverviewParsed.page;

  it('propagates pendingPeriodModes to component visibleWhen and metricCard changes during finalization preparation', (): void => {
    const program = compilePresentation(contractOverviewPage);
    const result = program.evaluate(
      {
        filters: new Map(),
        filterRevision: 0,
        displaySnapshot: {
          permissionRevision: 's1',
          permissions: {},
          values: { regionDepartment: { status: 'ready', value: null } },
        },
      },
      new Map([['mtime', 'month']]),
    );
    const overview = requiredFixture(
      result.sections.find((s): boolean => s.id === 'overview-content'),
      'page section',
    );
    const nonMetrics = overview.components.filter(
      (c): c is Exclude<typeof c, { type: 'metricCard' }> => c.type !== 'metricCard',
    );
    expect(nonMetrics.map((c): string => `${c.type}:${c.id}`)).toEqual([
      'mapChart:world-map',
      'table:global-overview-table',
    ]);
    const discountCard = overview.components[0];
    if (discountCard.type !== 'metricCard') {
      throw Error('expected metricCard');
    }
    expect(discountCard.props.rows[0].changes?.map((c): string => c.label)).toEqual(['环比']);
    expect(result.pendingSlots.get('overview-content')).toBeUndefined();

    const withoutPendingModes = program.evaluate({ filters: new Map() });
    expect(withoutPendingModes.pendingSlots.get('overview-content')).toEqual([
      {
        id: 'overview-content:pending:global-overview-table:0',
        beforeComponentId: 'global-overview-table',
        span: 8,
        chart: true,
      },
    ]);

    const unrestrictedPeriodPage = structuredClone(contractOverviewPage);
    if (unrestrictedPeriodPage.filters?.[0]?.type === 'timeRange') {
      Reflect.deleteProperty(unrestrictedPeriodPage.filters[0], 'periodModes');
    }
    expect(
      compilePresentation(unrestrictedPeriodPage)
        .evaluate({ filters: new Map() })
        .pendingSlots.get('overview-content'),
    ).toHaveLength(1);
  });

  it('reserves an invariant span-8 chart slot before office-overview-table when regionDepartment fact is pending', (): void => {
    const program = compilePresentation(contractOverviewPage);
    const result = program.evaluate(
      {
        filters: new Map([
          [
            'region',
            { type: 'dimension', dimension: '代表处', level: 'office', values: ['上海代表处'] },
          ],
        ]),
        filterRevision: 1,
        displaySnapshot: {
          permissionRevision: 's1',
          permissions: {},
          values: { regionDepartment: { status: 'pending' } },
        },
      },
      new Map([['mtime', 'month']]),
    );
    const overview = requiredFixture(
      result.sections.find((s): boolean => s.id === 'overview-content'),
      'page section',
    );
    expect(
      overview.components
        .filter((c): c is Exclude<typeof c, { type: 'metricCard' }> => c.type !== 'metricCard')
        .map((c): string => c.id),
    ).toEqual(['office-overview-table']);
    expect(result.pendingSlots.get('overview-content')).toEqual([
      {
        id: 'overview-content:pending:office-overview-table:0',
        beforeComponentId: 'office-overview-table',
        span: 8,
        chart: true,
      },
    ]);
  });

  it.each([
    [
      'boolean fact partition',
      [
        {
          id: 'left-true',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'A' },
          visibleWhen: { fact: 'flag', op: 'eq', value: true },
        },
        {
          id: 'left-false',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'B' },
          visibleWhen: { fact: 'flag', op: 'eq', value: false },
        },
        { id: 'right', type: 'text', layout: { span: 4 }, props: { body: 'R' } },
      ],
      { permissions: {}, values: { flag: { status: 'pending' as const } } },
      [{ id: 's:pending:right:0', beforeComponentId: 'right', span: 8, chart: false }],
    ],
    [
      'numeric fact partition',
      [
        {
          id: 'pos',
          type: 'text',
          layout: { span: 6 },
          props: { body: 'A' },
          visibleWhen: { fact: 'score', op: 'gte', value: 60 },
        },
        {
          id: 'neg',
          type: 'text',
          layout: { span: 6 },
          props: { body: 'B' },
          visibleWhen: { fact: 'score', op: 'lt', value: 60 },
        },
      ],
      { permissions: {}, values: { score: { status: 'pending' as const } } },
      [{ id: 's:pending:end:0', span: 6, chart: false }],
    ],
    [
      'null vs non-null fact partition',
      [
        {
          id: 'nil',
          type: 'text',
          layout: { span: 6 },
          props: { body: 'A' },
          visibleWhen: { fact: 'dept', op: 'isNull' },
        },
        {
          id: 'non-nil',
          type: 'text',
          layout: { span: 6 },
          props: { body: 'B' },
          visibleWhen: { fact: 'dept', op: 'isNotNull' },
        },
      ],
      { permissions: {}, values: { dept: { status: 'pending' as const } } },
      [{ id: 's:pending:end:0', span: 6, chart: false }],
    ],
    [
      'array fact partition',
      [
        {
          id: 'has-cn',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'A' },
          visibleWhen: { fact: 'tags', op: 'containsAny', values: ['CN'] },
        },
        {
          id: 'no-cn',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'B' },
          visibleWhen: { not: { fact: 'tags', op: 'containsAny', values: ['CN'] } },
        },
      ],
      { permissions: {}, values: { tags: { status: 'pending' as const } } },
      [{ id: 's:pending:end:0', span: 8, chart: false }],
    ],
    [
      'permission partition (allow vs not allow)',
      [
        {
          id: 'full-view',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'A' },
          visibleWhen: { permission: 'pro' },
        },
        {
          id: 'lite-view',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'B' },
          visibleWhen: { not: { permission: 'pro' } },
        },
        { id: 'side', type: 'text', layout: { span: 4 }, props: { body: 'R' } },
      ],
      { permissions: { pro: { status: 'pending' as const } }, values: {} },
      [{ id: 's:pending:side:0', beforeComponentId: 'side', span: 8, chart: false }],
    ],
    [
      'single optional permission stays fail-closed (no slot reserved)',
      [
        {
          id: 'secret',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'A' },
          visibleWhen: { permission: 'admin' },
        },
        { id: 'side', type: 'text', layout: { span: 4 }, props: { body: 'R' } },
      ],
      { permissions: { admin: { status: 'pending' as const } }, values: {} },
      undefined,
    ],
    [
      'single optional isNotNull fact stays fail-closed (no slot reserved)',
      [
        {
          id: 'opt',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'A' },
          visibleWhen: { fact: 'dept', op: 'isNotNull' },
        },
        { id: 'side', type: 'text', layout: { span: 4 }, props: { body: 'R' } },
      ],
      { permissions: {}, values: { dept: { status: 'pending' as const } } },
      undefined,
    ],
    [
      'mismatched branch spans do not reserve an ambiguous slot',
      [
        {
          id: 'wide',
          type: 'text',
          layout: { span: 8 },
          props: { body: 'A' },
          visibleWhen: { permission: 'pro' },
        },
        {
          id: 'narrow',
          type: 'text',
          layout: { span: 6 },
          props: { body: 'B' },
          visibleWhen: { not: { permission: 'pro' } },
        },
      ],
      { permissions: { pro: { status: 'pending' as const } }, values: {} },
      undefined,
    ],
    [
      'multi-threshold numeric partition with Kleene not/any pruning',
      [
        {
          id: 'pruned',
          type: 'text',
          layout: { span: 12 },
          props: { body: 'P' },
          visibleWhen: {
            all: [
              { not: { fact: 'readyFlag', op: 'eq', value: true } },
              { fact: 'score', op: 'gt', value: 0 },
            ],
          },
        },
        {
          id: 'high',
          type: 'text',
          layout: { span: 4 },
          props: { body: 'H' },
          visibleWhen: {
            any: [
              { fact: 'readyFlag', op: 'eq', value: false },
              { fact: 'score', op: 'gte', value: 80 },
            ],
          },
        },
        {
          id: 'mid',
          type: 'text',
          layout: { span: 4 },
          props: { body: 'M' },
          visibleWhen: {
            all: [
              { fact: 'score', op: 'gte', value: 60 },
              { fact: 'score', op: 'lt', value: 80 },
            ],
          },
        },
        {
          id: 'low',
          type: 'text',
          layout: { span: 4 },
          props: { body: 'L' },
          visibleWhen: {
            any: [
              { fact: 'readyFlag', op: 'eq', value: true },
              { fact: 'score', op: 'lt', value: 0 },
            ],
          },
        },
        {
          id: 'neg',
          type: 'text',
          layout: { span: 4 },
          props: { body: 'N' },
          visibleWhen: { fact: 'score', op: 'lt', value: 60 },
        },
      ],
      {
        permissions: {},
        values: {
          readyFlag: { status: 'ready' as const, value: true },
          score: { status: 'pending' as const },
        },
      },
      [
        { id: 's:pending:end:0', span: 4, chart: false },
        { id: 's:pending:end:1', span: 4, chart: false },
      ],
    ],
    [
      'mixed scalar literal types on pending fact fail closed',
      [
        {
          id: 'num',
          type: 'text',
          layout: { span: 6 },
          props: { body: '1' },
          visibleWhen: { fact: 'mixed', op: 'eq', value: 1 },
        },
        {
          id: 'str',
          type: 'text',
          layout: { span: 6 },
          props: { body: 'a' },
          visibleWhen: { fact: 'mixed', op: 'ne', value: 'a' },
        },
      ],
      { permissions: {}, values: { mixed: { status: 'pending' as const } } },
      undefined,
    ],
    [
      'mixed array and scalar operators on pending fact fail closed',
      [
        {
          id: 'arr',
          type: 'text',
          layout: { span: 6 },
          props: { body: '1' },
          visibleWhen: { fact: 'arrOrStr', op: 'containsAny', values: ['a'] },
        },
        {
          id: 'str',
          type: 'text',
          layout: { span: 6 },
          props: { body: '2' },
          visibleWhen: { fact: 'arrOrStr', op: 'ne', value: 'a' },
        },
      ],
      { permissions: {}, values: { arrOrStr: { status: 'pending' as const } } },
      undefined,
    ],
    [
      'more than three distinct pending keys bail out safely',
      [
        {
          id: 'many-a',
          type: 'text',
          layout: { span: 6 },
          props: { body: 'A' },
          visibleWhen: {
            all: [
              { permission: 'p1' },
              { permission: 'p2' },
              { permission: 'p3' },
              { permission: 'p4' },
            ],
          },
        },
      ],
      {
        permissions: {
          p1: { status: 'pending' as const },
          p2: { status: 'pending' as const },
          p3: { status: 'pending' as const },
          p4: { status: 'pending' as const },
        },
        values: {},
      },
      undefined,
    ],
  ] as const)(
    'evaluates pending slot reservation for %s',
    (_caseName, components, snapshot, expected): void => {
      const doc = parsePage({
        schemaVersion: '6.146',
        id: 'pending-slot-test',
        layout: 'dashboard',
        dataSources: {},
        sections: [{ id: 's', container: 'plain', components }],
      });
      if (!doc.ok) {
        throw Error(JSON.stringify(doc.errors));
      }
      const res = compilePresentation(doc.page).evaluate({
        filters: new Map(),
        displaySnapshot: { permissionRevision: 'r1', ...snapshot },
      });
      expect(res.pendingSlots.get('s')).toEqual(expected);
    },
  );
});
