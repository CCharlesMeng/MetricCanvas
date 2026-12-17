<svelte:options css="injected" />
<script lang="ts">
  import type { EChartsOption } from 'echarts';
  import type { LineChartProps, Row } from '@metriccanvas/page/internal';
  import { slotRows, type MainDataSlots } from '../../shared/component-data';
  import EChart from '../../shared/charts/EChart.svelte';
  import { type ChartDiagnostic, type ChartSource } from '../../shared/charts/chart-option-extension';
  import { groupChartRows } from '../../shared/charts/chart-series-grouping';
  import { cartesianChartSource } from '../../shared/charts/chart-series-presentation';
  import { CATEGORICAL_PALETTE_PROPERTY, readColorList } from '../../shared/charts/chart-palette';
  import { useRuntimeLocale } from '../../shared/contexts/locale-context';
  import { lineOption } from './options';

  /** 折线图(纯渲染,ECharts):数据快照进、事件出 */
  interface Props {
    data: MainDataSlots;
    props: LineChartProps;
    diagnostic?: ChartDiagnostic;
    /** 数据点点击,携带该点对应的数据行 */
    onpointclick?: (context: { row: Row }) => void;
  }

  const { data, props, onpointclick, diagnostic }: Props = $props();

  /* 形态色板从绘图容器的计算样式读(见 shared/chart-palette.ts)。 */
  let chartContainer = $state<HTMLDivElement>();
  const readLocale = useRuntimeLocale();
  const palette = $derived(readColorList(chartContainer, CATEGORICAL_PALETTE_PROPERTY));
  const resolvedDiagnostic = $derived(
    diagnostic ?? {
      componentId: 'direct-line-chart',
      componentType: 'lineChart' as const,
      path: '/props/echartsOption',
    },
  );
  const grouped = $derived(
    props.seriesField !== undefined
      ? groupChartRows(slotRows(data.main), data, props.xField, props.seriesField, resolvedDiagnostic)
      : undefined,
  );
  const source = $derived.by((): ChartSource => {
    void readLocale();
    const seriesOrder = grouped
      ? grouped.series.map((_, index): number => index)
      : props.series.map((_, index): number => index);
    return cartesianChartSource(
      (): EChartsOption => lineOption(data, props, palette, grouped),
      props,
      resolvedDiagnostic,
      seriesOrder,
    );
  });
  function handleItemClick(dataIndex: number, _name?: string, seriesIndex = 0): void {
    const row = grouped
      ? grouped.series[seriesIndex]?.rows[dataIndex]
      : data.main.snapshot.rows[dataIndex];
    if (row) {
      onpointclick?.({ row });
    }
  }
</script>

{#if props.title}<h3 class="mc-data-heading">{props.title}</h3>{/if}
<EChart
  loading={data.main.sourceStatus === 'loading'}
  {source}
  cartesian
  expandForLabels={props.showValueLabels === true || props.categoryLabels?.mode === 'all'}
  bind:container={chartContainer}
  onitemclick={onpointclick ? handleItemClick : undefined}
/>

<style>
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
</style>
