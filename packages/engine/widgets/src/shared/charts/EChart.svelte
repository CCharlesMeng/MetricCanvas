<svelte:options css="injected" />
<script lang="ts">
  import { getContext, onMount, untrack } from 'svelte';
  import { EXPORT_SCALE_CONTEXT, STATIC_EXPORT_CONTEXT } from '../contexts/widget-contexts';
  import { loadingChartSource } from './chart-loading';
  import * as echarts from './echarts-runtime';
  import type { EChartsOption, SeriesOption, XAXisComponentOption } from 'echarts';
  import { withChartTextStyle } from './chart-option';
  import { cartesianFrame } from './chart-presentation';
  import {
    copyChartOption,
    logChartFailure,
    type ChartSource,
    type ChartStage,
  } from './chart-option-extension';

  /**
   * ECharts 宿主(包内私有):初始化/尺寸自适应/销毁与点击上抛。
   * 图表组件只负责把数据快照翻译成 option(纯渲染),不直接接触 echarts 实例。
   */
  interface Props {
    loading?: boolean;
    option?: EChartsOption;
    source?: ChartSource;
    cartesian?: boolean;
    expandForLabels?: boolean;
    projectLegend?: (option: EChartsOption, selection?: Record<string, boolean>) => EChartsOption;
    /** replace 用于完整图表快照；merge 用于需要保留前后状态的数值过渡。 */
    updateMode?: 'replace' | 'merge';
    /**
     * 绘图容器,供图表组件读取形态色板一类经继承可见的自定义属性。
     * 容器归本宿主所有,所以它也是这些属性的合法读取锚点;图表组件因此
     * 不必为了拿一个读样式的入口而自己加壳。
     */
    container?: HTMLDivElement;
    /**
     * 数据项点击,上抛数据行下标、数据项名与系列下标(组件据此映射回 Row)。
     * 地图点击可能来自 geo 组件(无 dataIndex),此时靠 name 定位区域
     */
    onitemclick?: (dataIndex: number, name?: string, seriesIndex?: number) => void;
  }

  let {
    loading = false,
    option,
    source,
    cartesian = false,
    expandForLabels = false,
    projectLegend,
    updateMode = 'replace',
    container = $bindable(),
    onitemclick,
  }: Props = $props();

  const staticExport = getContext<boolean>(STATIC_EXPORT_CONTEXT) ?? false;
  const exportScale = getContext<number>(EXPORT_SCALE_CONTEXT) ?? 2;
  let mounted = $state(false);
  let minHeight = $state<number>();
  let instance: echarts.ECharts | undefined;
  let paintedSize: { width: number; height: number } | undefined;
  let stopped = false;
  let current: ChartSource | undefined;
  let legendSelection: Record<string, boolean> | undefined;
  let mode: 'extended' | 'base' | 'failed' = 'base';
  let stage: ChartStage = 'layout';

  const ECHART_INSTANCE_SYMBOL = Symbol.for('metriccanvas.echartInstance');

  function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || !window.matchMedia) {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function applyChartInstance(target: HTMLElement, chart: echarts.ECharts): void {
    (target as unknown as Record<symbol, unknown>)[ECHART_INSTANCE_SYMBOL] = chart;
  }

  function nextChartOption(chartOption: EChartsOption, forStaticExport: boolean): EChartsOption {
    const styled = withChartTextStyle(chartOption);
    const base = forStaticExport ? exportOption(styled) : styled;
    return !forStaticExport && prefersReducedMotion() ? { ...base, animation: false } : base;
  }

  function dispose(): void {
    if (container) {
      delete (container as unknown as Record<symbol, unknown>)[ECHART_INSTANCE_SYMBOL];
    }
    if (instance && !instance.isDisposed()) {
      instance.dispose();
    }
    instance = undefined;
    paintedSize = undefined;
  }
  function markFailure(): void {
    if (!staticExport || !container) {
      return;
    }
    container.dataset.exportChartErrorCode = 'CHART_RENDER_FAILED';
    container.dataset.exportChartError = `图表 ${current?.diagnostic?.componentId ?? ''} 自定义呈现未能完整导出`;
    container.dataset.exportChartReady = 'false';
  }
  function markerPatch(series: SeriesOption): SeriesOption {
    if (series.type !== 'bar') {
      return series;
    }
    return { type: 'bar', markPoint: series.markPoint ?? { data: [] } };
  }
  function exportSeries(input: EChartsOption['series']): SeriesOption[] | undefined {
    if (input === undefined) {
      return undefined;
    }
    const entries = Array.isArray(input) ? input : [input];
    return entries.map((item): SeriesOption => ({ ...item, animation: false }));
  }

  function exportOption(chartOption: EChartsOption): EChartsOption {
    const series = exportSeries(chartOption.series);
    const fit = (axis: XAXisComponentOption): XAXisComponentOption =>
      axis.type === 'category'
        ? {
            ...axis,
            axisLabel: {
              ...axis.axisLabel,
              hideOverlap: axis.axisLabel?.hideOverlap ?? true,
              showMinLabel: true,
              showMaxLabel: true,
              alignMinLabel: 'left',
              alignMaxLabel: 'right',
            },
          }
        : axis;
    let xAxis: XAXisComponentOption | XAXisComponentOption[] | undefined;
    if (chartOption.xAxis !== undefined) {
      xAxis = Array.isArray(chartOption.xAxis)
        ? chartOption.xAxis.map(fit)
        : fit(chartOption.xAxis);
    }
    return {
      ...chartOption,
      dataZoom: [],
      animation: false,
      ...(series ? { series } : {}),
      ...(xAxis ? { xAxis } : {}),
    };
  }
  function apply(el: HTMLDivElement, value: EChartsOption, markersOnly = false): void {
    stage = 'layout';
    const chartOption = copyChartOption(projectLegend?.(value, legendSelection) ?? value);
    if (markersOnly && instance && Array.isArray(chartOption.series)) {
      stage = 'apply';
      instance.setOption({ series: chartOption.series.map(markerPatch) });
      return;
    }
    const frame = cartesian
      ? cartesianFrame(chartOption, el.clientWidth, expandForLabels, el.clientHeight)
      : { option: chartOption, minHeight: undefined };
    minHeight = frame.minHeight;
    const chartConfig = nextChartOption(frame.option, staticExport);
    stage = 'init';
    if (!instance) {
      instance = echarts.init(
        el,
        undefined,
        staticExport ? { devicePixelRatio: exportScale } : undefined,
      );
      applyChartInstance(el, instance);
      instance.on('legendselectchanged', (event): void => {
        if (!projectLegend) {
          return;
        }
        legendSelection = (event as { selected: Record<string, boolean> }).selected;
        paint(true);
      });
      instance.on('click', (params): void =>
        onitemclick?.(
          params.dataIndex,
          typeof params.name === 'string' ? params.name : undefined,
          params.seriesIndex,
        ),
      );
    }
    stage = 'apply';
    instance.setOption(chartConfig, { notMerge: staticExport || updateMode === 'replace' });
    paintedSize = { width: el.clientWidth, height: el.clientHeight };
    if (staticExport && !el.dataset.exportChartError) {
      el.dataset.exportChartReady = 'true';
    }
  }
  function canPaint(el?: HTMLDivElement): el is HTMLDivElement {
    return (
      !stopped &&
      !!el &&
      el.clientWidth > 0 &&
      el.clientHeight > 0 &&
      Boolean(current) &&
      mode !== 'failed'
    );
  }
  function exceedsExportBudget(el: HTMLDivElement): boolean {
    if (!staticExport) {
      return false;
    }
    const width = Math.ceil(el.clientWidth * exportScale);
    const height = Math.ceil(el.clientHeight * exportScale);
    return (
      width > 8192 ||
      height > 8192 ||
      el.clientWidth * el.clientHeight * (exportScale ** 2) > 16_777_216
    );
  }
  function selectChartOption(active: ChartSource): EChartsOption {
    if (active.failure && mode === 'extended') {
      stage = active.failure.stage;
      throw active.failure.cause;
    }
    const selected = mode === 'extended' ? active.extended : active.base;
    if (!selected) {
      stage = active.failure?.stage ?? 'build';
      throw active.failure?.cause ?? Error('缺少基础图表配置');
    }
    return selected;
  }
  function handlePaintFailure(cause: unknown, active: ChartSource, el: HTMLDivElement): void {
    dispose();
    let activeCause = cause;
    if (mode === 'extended' && active.base) {
      mode = 'base';
      markFailure();
      el.dataset.chartRenderMode = 'degraded';
      logChartFailure(active, stage, activeCause, true, active.failure?.path);
      try {
        apply(el, active.base);
        return;
      } catch (baseCause) {
        activeCause = baseCause;
        dispose();
      }
    }
    mode = 'failed';
    el.dataset.chartRenderMode = 'failed';
    markFailure();
    logChartFailure(active, stage, activeCause, false, active.failure?.path);
  }
  function hasRenderableBox(target: HTMLDivElement): boolean {
    return target.clientWidth > 0 && target.clientHeight > 0;
  }
  function hasUnchangedExportSize(target: HTMLDivElement): boolean {
    if (!staticExport || !instance || !paintedSize) {
      return false;
    }
    return paintedSize.width === target.clientWidth && paintedSize.height === target.clientHeight;
  }
  function paint(markersOnly = false): void {
    if (!canPaint(container) || !current) {
      return;
    }
    if (exceedsExportBudget(container)) {
      container.dataset.exportChartError = '图表尺寸超出图片导出支持范围';
      return;
    }
    try {
      apply(container, selectChartOption(current), markersOnly);
    } catch (cause) {
      handlePaintFailure(cause, current, container);
    }
  }
  onMount((): () => void => {
    stopped = false;
    mounted = true;
    const el = container;
    if (!el) {
      throw new TypeError('A mounted chart requires its container.');
    }
    let resizeFrame: number | undefined;
    const observer = new ResizeObserver((): void => {
      if (resizeFrame !== undefined) {
        cancelAnimationFrame(resizeFrame);
      }
      resizeFrame = requestAnimationFrame((): void => {
        resizeFrame = undefined;
        // 同行表格放大时容器会暂时隐藏，恢复尺寸后再调整图表。
        if (stopped || mode === 'failed' || !hasRenderableBox(el)) {
          return;
        }
        if (hasUnchangedExportSize(el)) {
          return;
        }
        // Repaint the selected mode: resizing never re-enables a failed extension.
        try {
          instance?.resize();
        } catch (cause) {
          dispose();
          if (current) {
            logChartFailure(current, 'resize', cause, mode === 'extended');
          }
          if (mode === 'extended') {
            mode = 'base';
            el.dataset.chartRenderMode = 'degraded';
            markFailure();
          } else {
            mode = 'failed';
            el.dataset.chartRenderMode = 'failed';
            markFailure();
          }
        }
        paint();
      });
    });
    observer.observe(el);
    const freeze = (): void => {
      stopped = true;
      observer.disconnect();
      if (resizeFrame !== undefined) {
        cancelAnimationFrame(resizeFrame);
      }
      dispose();
    };
    if (staticExport) {
      el.addEventListener('metriccanvas:freeze-export-chart', freeze, { once: true });
    }
    return (): void => {
      freeze();
      el.removeEventListener('metriccanvas:freeze-export-chart', freeze);
    };
  });
  $effect((): void => {
    const declared = source ?? { base: option };
    const input = loading && !staticExport ? loadingChartSource(declared) : declared;
    if (!mounted) {
      return;
    }
    untrack((): void => {
      current = input;
      mode = input.extended || (input.failure && input.base) ? 'extended' : 'base';
      if (container) {
        container.dataset.chartRenderMode = mode === 'extended' ? 'extended' : 'base';
        delete container.dataset.exportChartError;
        delete container.dataset.exportChartErrorCode;
        if (staticExport) {
          container.dataset.exportChartReady = 'false';
        }
      }
      paint();
    });
  });
</script>

<div
  class="echart-frame"
  style:min-height={minHeight ? `${minHeight}px` : undefined}
  class:loading={loading && !staticExport}
  aria-busy={loading && !staticExport}
  inert={loading && !staticExport}
>
  <div bind:this={container} class="echart" data-export-chart={staticExport ? '' : undefined}></div>
</div>

<style>
  .echart-frame {
    position: relative;
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    width: 100%;
  }
  .loading .echart {
    filter: grayscale(1);
    opacity: 0.4;
    pointer-events: none;
  }
  .echart {
    flex: 1;
    min-width: 0;
    min-height: 0;
    width: 100%;
    transition: filter 160ms ease, opacity 160ms ease;
  }
  @media (prefers-reduced-motion: reduce) {
    .echart { transition: none; }
  }
</style>
