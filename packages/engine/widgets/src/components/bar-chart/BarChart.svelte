<svelte:options css="injected" />
<script lang="ts">
  import type { EChartsOption } from 'echarts';
  import type { BarChartProps, Row } from '@metriccanvas/page/internal';
  import type { MainDataSlots } from '../../shared/component-data';
  import { resolveField } from '../../shared/component-data';
  import { formatRowFieldValue } from '../../shared/formatting/field-presentation';
  import EChart from '../../shared/charts/EChart.svelte';
  import { type ChartDiagnostic, type ChartSource } from '../../shared/charts/chart-option-extension';
  import { groupChartRows } from '../../shared/charts/chart-series-grouping';
  import { cartesianChartSource } from '../../shared/charts/chart-series-presentation';
  import { CATEGORICAL_PALETTE_PROPERTY, readColorList } from '../../shared/charts/chart-palette';
  import { chartLegendVisible } from '../../shared/formatting/display-unit';
  import { useRuntimeLocale } from '../../shared/contexts/locale-context';
  import { barDisplayRows, barLegendProjection, barOption, barSeriesOrder } from './options';

  /**
   * 柱状图(纯渲染,ECharts):点击柱条只上抛行上下文,
   * 由运行时按页面 interactions 回写筛选状态/跳转,组件不感知联动逻辑。
   */
  interface Props {
    /** 已解析的 main 数据槽(加载/错误/空态由统一运行时呈现) */
    data: MainDataSlots;
    props: BarChartProps;
    diagnostic?: ChartDiagnostic;
    /** 柱条点击,携带该柱对应的数据行 */
    onbarclick?: (context: { row: Row }) => void;
  }

  const { data, props, onbarclick, diagnostic }: Props = $props();

  /* 形态色板从绘图容器的计算样式读(见 shared/chart-palette.ts)。 */
  let chartContainer = $state<HTMLDivElement>();
  const readLocale = useRuntimeLocale();
  const rows = $derived(barDisplayRows(data, props.order));
  const resolvedDiagnostic = $derived(
    diagnostic ?? {
      componentId: 'direct-bar-chart',
      componentType: 'barChart' as const,
      path: '/props/echartsOption',
    },
  );
  const grouped = $derived(
    props.seriesField !== undefined
      ? groupChartRows(rows, data, props.categoryField, props.seriesField, resolvedDiagnostic)
      : undefined,
  );
  type LegendProjection = (
    option: EChartsOption,
    selection?: Record<string, boolean>,
  ) => EChartsOption;
  const projectLegend = $derived.by((): LegendProjection | undefined => {
    void readLocale();
    return props.stacked && props.showStackTotalLabels
      ? (((option, selection): EChartsOption =>
          barLegendProjection(option, data, props, { selection, rows, preGrouped: grouped })) satisfies NonNullable<
          import('svelte').ComponentProps<typeof EChart>['projectLegend']
        >)
      : undefined;
  });
  const palette = $derived(readColorList(chartContainer, CATEGORICAL_PALETTE_PROPERTY));
  const source = $derived.by((): ChartSource => {
    void readLocale();
    const seriesOrder = grouped ? grouped.series.map((_, index): number => index) : barSeriesOrder(props);
    return cartesianChartSource(
      (): EChartsOption => barOption(data, props, palette, rows, grouped),
      props,
      resolvedDiagnostic,
      seriesOrder,
    );
  });
  const forecast = $derived(props.series.some((series): boolean => series.role === 'forecast'));
  const category = $derived(resolveField(props.categoryField, data));
  const categories = $derived(
    grouped
      ? grouped.categories.filter(Boolean)
      : rows
          .map((row): string =>
            formatRowFieldValue(row, category, {
              displayDictionaries: data.main.displayDictionaries,
            }),
          )
          .filter(Boolean),
  );
  const seriesLabels = $derived(
    grouped
      ? grouped.series.map((item): string => item.name)
      : props.series.map((series): string | undefined => series.label).filter(Boolean),
  );
  function handleItemClick(dataIndex: number, _name?: string, seriesIndex = 0): void {
    if (grouped) {
      const groupedRow = grouped.series[seriesIndex]?.rows[dataIndex];
      if (groupedRow) {
        onbarclick?.({ row: groupedRow });
      }
      return;
    }
    const series = props.series[barSeriesOrder(props)[seriesIndex]];
    if (series && 'aggregate' in series && series.aggregate === 'avg') {
      return;
    }
    const row = rows[dataIndex];
    if (row) {
      onbarclick?.({ row });
    }
  }

  const legendVisible = $derived(
    grouped ? grouped.series.length > 0 : chartLegendVisible(props.series),
  );
</script>

<div
  class:forecast
  class:report-forecast={props.variant === 'reportForecast'}
  class:expanded={props.showValueLabels === true || props.categoryLabels?.mode === 'all'}
  class="bar-chart"
  data-series-count={grouped ? grouped.series.length : props.series.length}
  data-month-count={grouped ? grouped.categories.length : data.main.snapshot.rows.length}
  data-tooltip="axis"
  data-legend={legendVisible ? 'visible' : 'hidden'}
  data-stack-order={props.series.map((series, index): number => series.stackOrder ?? index).join(',')}
  data-stack-join={props.rounded && props.stacked ? 'flush' : 'default'}
  data-segment-labels={props.showSegmentLabels === true ? 'true' : 'false'}
  data-total-labels={props.showStackTotalLabels === true ? 'true' : 'false'}
>
  {#if props.title}<h3 class="mc-data-heading">{props.title}</h3>{/if}
  <span class="chart-semantics">
    {seriesLabels.join(' ')} {categories.join(' ')}
  </span>
  <EChart
    loading={data.main.sourceStatus === 'loading'}
    {source}
    {projectLegend}
    cartesian
    expandForLabels={props.showValueLabels === true || props.categoryLabels?.mode === 'all'}
    bind:container={chartContainer}
    onitemclick={handleItemClick}
  />
</div>

<style>
  .bar-chart {
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }
  h3 {
    margin: 0 0 var(--mc-chart-title-margin-bottom, 10px);
    color: var(--mc-card-title-color, var(--mc-color-report-heading, #121e3b));
    font-family: inherit;
    font-size: var(--mc-card-title-font-size, 16px);
    font-weight: var(--mc-card-title-font-weight, 600);
    line-height: var(--mc-card-title-line-height, 24px);
    letter-spacing: 0;
    text-align: left;
  }
  .forecast {
    min-height: 292px;
  }
  .report-forecast {
    height: 270px;
    min-height: 270px;
    flex: none;
  }
  .report-forecast.expanded {
    height: auto;
    flex: 1;
  }
  .chart-semantics {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>
