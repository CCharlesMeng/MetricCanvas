<svelte:options css="injected" />
<script lang="ts">
  import { getContext } from 'svelte';
  import { automaticMapFocus, type OrganizationSelection } from './auto-focus';
  import { resolveComponentValue } from '../../shared/component-value';
  import { useRuntimeLocale, useUiMessages } from '../../shared/contexts/locale-context';
  import { STATIC_EXPORT_CONTEXT } from '../../shared/contexts/widget-contexts';
  import { ownEntry, type MapChartProps, type Row } from '@metriccanvas/page/internal';
  import type { MainDataSlots } from '../../shared/component-data';
  import { resolveField, slotRows } from '../../shared/component-data';
  import EChart from '../../shared/charts/EChart.svelte';
  import { MAP_SCALE_PROPERTY, readColorList } from '../../shared/charts/chart-palette';
  import { formatRowFieldValue } from '../../shared/formatting/field-presentation';
  import { formatChartNumber } from '../../shared/charts/chart-option';
  import {
    mapOption,
    projectionRect,
    withMapViewport,
    type MapViewport,
    type MapSafeArea,
  } from './options';
  import { mapRows, type GeographyInput } from './geography';
  import { mapLegendFrameStyle, mapLegendLevels } from './legend';
  import { ensureBasemap, type BasemapMeta, type BasemapName } from './basemap';
  import { regionalOverviewFrameStyle } from './regional-overview';
  import regionalPinUrl from '../../assets/ioc-map-region-pin.svg?inline';

  /**
   * 地图(纯渲染,ECharts map):区域着色 + 散点叠加,点击区域只上抛行上下文。
   * 底图 geojson 是随包入库的静态展示资产(按需懒加载),不是数据请求,
   * 不违纯渲染原则——数据仍只来自快照。
   */
  interface Props {
    /** 已解析的 main 数据槽(加载/错误/空态由统一运行时呈现) */
    data: MainDataSlots;
    props: MapChartProps;
    /** 层级下钻后的底图,缺省用 props.map */
    map?: 'china' | 'world';
    selection?: OrganizationSelection;
    viewport?: MapViewport;
    geography?: GeographyInput;
    /** 区域/散点点击,携带该区域对应的数据行 */
    onregionclick?: (context: { row: Row }) => void;
    /** 地图下钻后返回上一级的回调;顶层或只读态缺席 */
    onback?: () => void;
  }

  const { data, props, map, viewport, selection, geography, onregionclick, onback }: Props = $props();
  const readLocale = useRuntimeLocale();
  const locale = $derived(readLocale());
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  const staticExport = getContext<boolean>(STATIC_EXPORT_CONTEXT) ?? false;
  const basemapId = $derived(map ?? props.map);

  /**
   * 底图是懒加载的:`ensureBasemap` 之后才 `registerMap`。所以交给 option 的
   * 底图名必须是**已注册的那个**,不能是刚切过去、还没加载完的那个——层级下钻
   * 时后者会让 ECharts 抛 `Map china not exists`,图表当场报废且不会自己恢复
   * (`{#if basemap}` 只挡得住首次挂载,切换时 basemap 还持有上一张的值)。
   * 因此把「已解析的底图 id」和它的 meta 一起存,option 只用已解析的那个:
   * 切换过程中继续画旧底图,新底图就绪后一次换过去。
   */
  let basemap = $state<{ id: BasemapName; meta: BasemapMeta }>();
  const chartProps = $derived({ ...props, map: basemap?.id ?? props.map });
  const loading = $derived(data.main.sourceStatus === 'loading' && !data.main.progress);

  $effect((): () => void => {
    let alive = true;
    const requested = basemapId;
    void ensureBasemap(requested).then((meta): void => {
      if (alive) {
        basemap = { id: requested, meta };
      }
    });
    return (): void => {
      alive = false;
    };
  });

  /**
   * 区域名 → 数据行。**同时收录映射后的底图区域名与原始维度值**:区域着色系列
   * 上抛的 name 是底图区域名,而散点系列上抛的是原始维度值(见 options.ts 的
   * 「双名」注释)。只收一种的话,另一种点击会静默找不到行。
   */
  const locations = $derived(
    mapRows(slotRows(data.main), resolveField(props.nameField, data).field, chartProps, geography),
  );

  const focus = $derived(
    viewport ??
      (basemap && selection && chartProps.variant === 'regionalOverview'
        ? automaticMapFocus(chartProps, selection, geography ?? {}, locations, basemap.meta)
        : undefined),
  );

  function handleClick(_dataIndex: number, name?: string, seriesIndex?: number): void {
    const row = name && (seriesIndex === 1 ? locations.points : locations.areas).get(name);
    if (row) {
      onregionclick?.({ row });
    }
  }

  /**
   * 安全区:从自身容器的 computed style 读 IFC 约定的四个自定义属性
   * (`--mc-backdrop-safe-x/-y/-w/-h`,由 `RuntimeSection` 写在 backdrop 单元格上,
   * 经继承对本容器可见)。**四者同时缺席**表示没有安全区约束,退回全容器渲染。
   *
   * 自定义属性变化不触发任何观察器,所以重读时机挂在会伴随它变化的信号上:
   * 挂载后的下一帧(此时生产方的同步量测已写入)、容器尺寸变化、窗口尺寸变化。
   */
  let host = $state<HTMLElement | null>(null);
  let safeArea = $state<MapSafeArea | undefined>();
  const projection = $derived(projectionRect(safeArea));

  /* 形态分档色与安全区共用这一个读样式锚点(见 shared/chart-palette.ts):
       两者都是经继承可见的自定义属性,只是分档色不随几何变化,读一次即定。 */
  const mapScale = $derived(readColorList(host, MAP_SCALE_PROPERTY));

  /* 图例只在拿到分档色板时画:档位色取自分档色板,报表形态不定义它,
       那里的地图仍是连续渐变加图表库自带的视觉映射条(见 options.ts)。 */
  const legendLevels = $derived(
    props.legend && mapScale ? mapLegendLevels(props.legend.bands, mapScale) : undefined,
  );

  interface SummaryField {
    label: string;
    value: string;
  }
  const pinnedSummary = $derived.by((): { title: string; fields: SummaryField[] } | undefined => {
    const declaration = props.pinnedSummary;
    if (!declaration) {
      return undefined;
    }
    const match = resolveField(declaration.matchField, data);
    const row = slotRows(data.main).find(
      (candidate): boolean => ownEntry(candidate, match.field) === declaration.matchValue,
    );
    if (!row) {
      return undefined;
    }
    const title = resolveField(declaration.titleField, data);
    return {
      title: formatRowFieldValue(row, title, {
        displayDictionaries: data.main.displayDictionaries,
        locale,
      }),
      fields: declaration.fields.map((entry): SummaryField => {
        const field = resolveComponentValue(entry, data, props.emptyBehavior);
        return {
          label: entry.label,
          value: formatChartNumber(
            field.read(row),
            { format: field.format ?? 'number', missingText: field.missingText, unit: field.unit, locale },
          ),
        };
      }),
    };
  });

  /**
   * regionalOverview 只固定一个“地域注释帧”，其几何由运行时安全区派生，
   * 页面文档仍不能写坐标。安全区未就绪的首帧用同等右下回退。
   */
  const regionalFrameStyle = $derived(regionalOverviewFrameStyle(safeArea));

  function readSafeArea(element: HTMLElement): MapSafeArea | undefined {
    const style = getComputedStyle(element);
    const px = (property: string): number | undefined => {
      const raw = style.getPropertyValue(property).trim();
      if (!raw) {
        return undefined;
      }
      const parsed = Number.parseFloat(raw);
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    const x = px('--mc-backdrop-safe-x');
    const y = px('--mc-backdrop-safe-y');
    const width = px('--mc-backdrop-safe-w');
    const height = px('--mc-backdrop-safe-h');
    if (x === undefined || y === undefined) {
      return undefined;
    }
    if (width === undefined || height === undefined) {
      return undefined;
    }
    return { x, y, width, height };
  }

  $effect((): (() => void) | undefined => {
    const element = host;
    if (!element) {
      return undefined;
    }

    let active = true;
    let frame: number | undefined;
    const schedule = (): void => {
      if (!active) {
        return;
      }
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame((): void => {
        frame = undefined;
        const next = readSafeArea(element);
        const changed =
          next?.x !== safeArea?.x ||
          next?.y !== safeArea?.y ||
          next?.width !== safeArea?.width ||
          next?.height !== safeArea?.height;
        if (changed) {
          safeArea = next;
        }
      });
    };

    schedule();
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(element);
    /* RuntimeSection 把安全区写在 backdrop 单元格的 style 上。窗口 resize 时生产方
         和消费方的回调没有先后保证：只听 window 可能先读到上一视口的四个值，且
         display:contents 的 probe 本身不一定产生 ResizeObserver 事件。直接观察 IFC
         生产节点的 style 变化，让 projection 与安全区落在同一轮更新。 */
    const safeAreaSource = element.closest<HTMLElement>('[data-component]');
    const mutationObserver = safeAreaSource ? new MutationObserver(schedule) : undefined;
    if (safeAreaSource) {
      mutationObserver?.observe(safeAreaSource, {
        attributes: true,
        attributeFilter: ['style'],
      });
    }
    const onResize = (): void => schedule();
    window.addEventListener('resize', onResize);

    return (): void => {
      active = false;
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
      resizeObserver.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  });
</script>

<!-- `display: contents` 的读样式锚点:自定义属性靠继承可读,而它不生成盒,
     所以既拿到了 `getComputedStyle` 的入口,又不改变单元格内的布局。 -->
<div class="safe-area-probe" bind:this={host} data-export-pending={staticExport ? !basemap : undefined}>
  {#if props.title}<h3 class="mc-data-heading">{props.title}</h3>{/if}
  {#if basemap}
    <!-- 图例贴在绘图区左下角(图表库自带那块视觉映射条原来的位置),所以
         这里要有一个定位参照物;它接手 EChart 原来占的那一格弹性空间,
         `.echart` 仍是 `flex: 1`,几何与加壳之前一致。 -->
    <div
      class="map-frame" class:loading-map={loading}
      data-projection-square={projection ? String(projection.width === projection.height) : undefined}
    >
      <EChart
        {loading}
        option={withMapViewport(mapOption(
          data,
          chartProps,
          basemap.meta.centers,
          {
            projection,
            compact: false,
            scale: mapScale,
            regionalPinUrl,
            geography: locations,
            locale,
          },
        ), basemap.id === basemapId ? focus : undefined)}
        onitemclick={onregionclick ? handleClick : undefined}
      />
      {#if onback && !staticExport}
        <button type="button" class="map-back" data-map-back onclick={onback}>
          <span class="map-back-icon" aria-hidden="true">&lt;</span> <span>{ui.back}</span>
        </button>
      {/if}
      {#if props.variant === 'regionalOverview' && pinnedSummary}
        <div class="regional-overview-frame" style={regionalFrameStyle}>
          <div class="regional-annotations" data-map-region-annotations data-map-region-summary>
            <div class="pinned-summary">
              <strong>{pinnedSummary.title}</strong>
              <dl>
                {#each pinnedSummary.fields as field, fieldIndex (fieldIndex)}
                  <div><dt>{field.label}</dt><dd>{field.value}</dd></div>
                {/each}
              </dl>
            </div>
          </div>
        </div>
      {/if}
      {#if legendLevels}
        <div
          class="legend-frame"
          class:regional-legend-frame={props.variant === 'regionalOverview'}
          style={props.variant === 'regionalOverview' ? undefined : mapLegendFrameStyle(projection)}
        >
          <div class="map-legend" data-map-legend>
            {#if props.legend?.title}
              <div class="legend-title">{props.legend.title}</div>
            {/if}
            <ul>
              {#each legendLevels as level, levelIndex (levelIndex)}
                <li>
                  <span
                    class="legend-dot"
                    style={level.color ? `background:${level.color};` : undefined}
                  ></span>
                  <span class="legend-label">{level.label}</span>
                </li>
              {/each}
            </ul>
          </div>
        </div>
      {/if}
    </div>
  {:else}
    <div class="loading" aria-busy="true"></div>
  {/if}
</div>

<style>
  .safe-area-probe {
    display: contents;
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
  .loading {
    position: relative;
    flex: 1;
    min-height: 160px;
    display: flex;
    align-items: center;
    color: #a1a1aa;
    font-size: 13px;
  }
  .loading-map .map-legend, .loading-map .regional-annotations { filter: grayscale(1); opacity: 0.4; pointer-events: none; }
  .map-frame {
    position: relative;
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: 0;
    flex: 1;
    flex-direction: column;
  }
  .map-back {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 32px;
    padding: 0 8px 0 4px;
    border: 0;
    border-radius: 6px;
    background: rgb(255 255 255 / 0.88);
    color: var(--mc-color-report-text, #191919);
    font: inherit;
    font-size: 14px;
    font-weight: 400;
    line-height: 20px;
    cursor: pointer;
  }
  .map-back:hover {
    background: #fff;
    color: var(--mc-color-primary, #08359e);
  }
  .map-back:focus-visible {
    outline: 2px solid #1476ff;
    outline-offset: 2px;
  }
  .map-back-icon {
    font-size: 20px;
    font-weight: 400;
    line-height: 1;
  }
  .legend-frame {
    position: absolute;
    inset: 0;
    min-width: 0;
    min-height: 0;
    pointer-events: none;
  }
  .map-legend {
    position: absolute;
    bottom: 8px;
    left: 8px;
    display: flex;
    min-width: 80px;
    flex-direction: column;
    gap: 4px;
  }
  .regional-overview-frame {
    position: absolute;
    z-index: 2;
    pointer-events: none;
  }
  .regional-annotations {
    position: absolute;
    top: 60px;
    left: 273px;
    width: 650px;
    height: 303px;
  }
  .pinned-summary {
    position: absolute;
    top: 57px;
    left: 330px;
    box-sizing: border-box;
    width: 173px;
    height: 101px;
    padding: 13px 10px 14px 14px;
    background: #fff;
  }
  .pinned-summary strong {
    display: block;
    margin-bottom: 8px;
    color: var(--mc-color-report-text, #191919);
    font-size: 16px;
    font-weight: 400;
    line-height: 20px;
  }
  .pinned-summary dl {
    display: grid;
    gap: 6px;
    margin: 0;
  }
  .pinned-summary dl div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .pinned-summary dt,
  .pinned-summary dd {
    margin: 0;
    color: #595959;
    font-size: 14px;
    line-height: 20px;
    white-space: nowrap;
  }
  .pinned-summary dd {
    color: var(--mc-color-report-text, #191919);
  }
  .regional-legend-frame {
    z-index: 2;
  }
  .regional-legend-frame .map-legend {
    bottom: 12px;
    left: 12px;
  }
  .legend-title {
    color: var(--mc-color-report-text, #191919);
    font-size: 14px;
    line-height: 22px;
  }
  .map-legend ul {
    display: flex;
    margin: 0;
    flex-direction: column;
    /* 色点 13px、标签行 18px,行距 3px 时两者的行距都是 21px。 */
    gap: 3px;
    padding: 0;
    list-style: none;
  }
  .map-legend li {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .legend-dot {
    display: block;
    width: 13px;
    height: 13px;
    flex: none;
    border-radius: 999px;
    box-shadow: 0 4px 4px 0 rgb(0 0 0 / 0.12);
  }
  .legend-label {
    color: var(--mc-color-report-text, #191919);
    font-size: 12px;
    line-height: 18px;
    opacity: 0.9;
    white-space: nowrap;
  }
  /* 273px 左偏移 + 650px 注释带 + 安全余量决定切换点。 */
  /* responsive-contract: map-regional-annotations-flow */
  @container mc-component-box (max-width: 960px) {
    .legend-frame:not(.regional-legend-frame) {
      position: static;
      inset: auto !important;
      width: auto !important;
      height: auto !important;
      margin-top: 8px;
    }
    .legend-frame:not(.regional-legend-frame) .map-legend {
      position: static;
    }
  }
</style>
