<svelte:options css="injected" />
<script lang="ts">
  import { getContext } from 'svelte';
  import { useUiMessages } from '../../shared/contexts/locale-context';
  import { STATIC_EXPORT_CONTEXT } from '../../shared/contexts/widget-contexts';
  const staticExport = Boolean(getContext(STATIC_EXPORT_CONTEXT));
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  import type { Snippet } from 'svelte';
  import { compositeCardFlow } from './flow';
  import opportunityIconUrl from '../../assets/ioc-card-title-opportunity.svg?inline';
  import managementIconUrl from '../../assets/ioc-card-title-tiered-management.svg?inline';
  import reviewIconUrl from '../../assets/ioc-card-title-review.svg?inline';

  const titleIcons = {
    opportunity: opportunityIconUrl,
    tieredManagement: managementIconUrl,
    review: reviewIconUrl,
  } as const;

  /**
   * 组合卡(纯呈现):卡壳、可选标题、卡内 12 列自动流与派生的分隔线。
   * 子组件由统一运行时按类型分发,本组件只按落位下发单元格——它不认识
   * 子组件类型,也不认识数据槽。
   */
  interface Props {
    title?: string;
    titleIcon?: keyof typeof titleIcons;
    variant?: 'compact' | 'projectNorms' | 'metricGrid';
    /** 子组件声明的 `layout.span`,数组顺序即自动流顺序。 */
    spans: readonly number[];
    /** 子组件 ID 列表（与 spans 对齐），用于精准页内锚点定位。 */
    itemIds?: readonly string[];
    /** Runtime projects leading controls to intrinsic-width alignment groups. */
    toolbar?: { left: number[]; right: number[]; count: number };
    /** Layout-owned drawing space; absent entries retain intrinsic sizing. */
    minHeights?: readonly number[];
    /** 相邻子组件之间是否分隔;位置由自动流落位派生,不由声明给出。 */
    dividers?: boolean;
    /** 按落位渲染第 index 个子组件。 */
    children: Snippet<[number]>;
  }

  const { title, titleIcon, variant, spans, itemIds, toolbar, minHeights, dividers, children }: Props =
    $props();

  const contentOffset = $derived(toolbar?.count ?? 0);
  const slots = $derived(compositeCardFlow(spans.slice(contentOffset)));
  const hasMinHeights = $derived(minHeights?.some((height): boolean => height > 0) ?? false);
</script>

<div
  class:compact={variant === 'compact'}
  class:project-norms={variant === 'projectNorms'}
  class:metric-grid={variant === 'metricGrid'}
  class:with-min-heights={hasMinHeights}
  class:static-export={staticExport}
  class="composite-card"
>
  {#if title || (toolbar && contentOffset > 0)}
    <div class="composite-header" class:has-left-controls={Boolean(toolbar?.left.length)}>
      {#if title}<h3 class="mc-data-heading">
        {#if titleIcon}<img src={titleIcons[titleIcon]} alt="" aria-hidden="true" />{/if}
        <span>{title}</span>
      </h3>{/if}
      {#if toolbar && contentOffset > 0}
        <div class="filter-toolbar" role="group" aria-label={ui.localFilterToolbarAria}>
          {#if toolbar.left.length}<div class="toolbar-start">
            {#each toolbar.left as index}<div class="toolbar-item" data-component-id={itemIds?.[index]}>{@render children(index)}</div>{/each}
          </div>{/if}
          {#if toolbar.right.length}<div class="toolbar-end">
            {#each toolbar.right as index}<div class="toolbar-item" data-component-id={itemIds?.[index]}>{@render children(index)}</div>{/each}
          </div>{/if}
        </div>
      {/if}
    </div>
  {/if}
  <div class:with-dividers={dividers === true} class="composite-grid">
    {#each slots as slot, index}
      <div
        class:divider-above={dividers === true && slot.precededByRow}
        class:divider-before={dividers === true && slot.precededInRow}
        class:bleed-start={slot.precededInRow}
        class:bleed-end={slot.followedInRow}
        class="composite-slot"
        data-component-id={itemIds?.[index + contentOffset]}
        style:min-height={minHeights?.[index + contentOffset] ? `${minHeights[index + contentOffset]}px` : undefined}
        style={`grid-column: span ${slot.span};`}
      >
        {@render children(index + contentOffset)}
      </div>
    {/each}
  </div>
</div>

<style>
  .composite-header { display:flex; flex-wrap:wrap; align-items:center; gap:12px; min-width:0; }
  .composite-header > h3 { min-width:0; flex:0 1 auto; }
  .composite-header.has-left-controls > .filter-toolbar { flex-basis:100%; }
  .filter-toolbar {
    --mc-filter-group-margin-bottom: 0px;

    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
  }
  .toolbar-start, .toolbar-end { display:flex; flex-wrap:wrap; align-items:center; gap:12px; min-width:0; max-width:100%; }
  .toolbar-end { margin-left:auto; justify-content:flex-end; }
  .toolbar-item { display:flex; min-width:0; max-width:100%; }
  .composite-card {
    /* 卡内行距与列距同取卡壳自己的间距:分隔线画在它的中线上,
       所以线位与间距是同一个量,不能各写一份。 */
    --composite-card-gap: 12px;

    box-sizing: border-box;
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: 280px;
    flex: 1;
    flex-direction: column;
    gap: var(--composite-card-gap);
    padding: 13px 20px 16px 16px;
    background: var(--mc-color-surface, #fff);
    border: var(--mc-metric-card-border, 0);
    border-radius: var(--mc-radius-section, 16px);

    /* 卡里不套卡:指标面板、仪表与信息面板各自是「白底 + 圆角 + 自己的内边距」,
       套进卡壳就成了两层卡面。这里只在卡内作用域改写它们**已有**的量,不改它们
       的文件,也不动形态定义点。白名单里另两种(饼图、分类明细)本来就没有自己
       的表面,因此这份清单与白名单的对应关系由测试钉住。 */
    --mc-metric-panel-surface: transparent;
    --mc-metric-panel-padding: 0;
    --mc-metric-panel-border-width: 0;
    --mc-metric-panel-radius: 0;
    --mc-gauge-surface: transparent;
    --mc-gauge-padding: 0;
    --mc-gauge-border: 0;
    --mc-gauge-radius: 0;
    --mc-key-value-panel-surface: transparent;
    --mc-key-value-panel-padding: 0;
    --mc-key-value-panel-radius: 0;
  }
  .compact {
    height: 280px;
    min-height: 280px;
  }
  .compact > .composite-header > h3 {
    text-shadow: 0 1px 5px rgb(0 0 0 / 0.05);
  }
  .metric-grid {
    --composite-card-gap: 20px;
    --mc-metric-panel-min-height: 0;
    --mc-metric-label-color: #191919;
    --mc-metric-label-font-size: 14px;
    --mc-metric-label-line-height: 20px;
    --mc-metric-value-color: #191919;
    --mc-metric-value-font-size: 28px;
    --mc-metric-value-font-weight: 400;
    --mc-metric-value-line-height: 34px;
    --mc-metric-unit-color: #191919;
    --mc-metric-unit-font-size: 14px;
    --mc-metric-unit-font-weight: 400;
    --mc-metric-unit-line-height: 20px;

    min-height: 0;
    padding: 20px;
    background: #fff;
    border-radius: 16px;
  }
  .metric-grid > .composite-grid {
    --mc-compact-summary-flow: row;

    flex: none;
    grid-auto-rows: auto;
    gap: 20px;
  }
  .project-norms {
    --composite-card-gap: 26px;

    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: 360px;
    min-height: 360px;
    flex: none;
    gap: 16px;
    padding: 16px 19px 26px;
    overflow: visible;
    background: #fff;
    border-radius: 16px;
  }
  .project-norms > .composite-header > h3 {
    margin-left: 2px;
    color: #191919;
    font-size: 16px;
    font-weight: 500;
    line-height: 24px;
  }
  .project-norms > .composite-grid {
    min-height: 278px;
    flex: 0 0 278px;
    grid-auto-rows: 126px;
    column-gap: 0;
    row-gap: 26px;
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0;
    color: var(--mc-card-title-color, #191919);
    font-size: var(--mc-card-title-font-size, 16px);
    font-weight: var(--mc-card-title-font-weight, 500);
    line-height: var(--mc-card-title-line-height, 24px);
  }
  h3 img {
    width: 20px;
    height: 20px;
    flex: none;
  }
  .composite-grid {
    --mc-metric-card-border: 0;
    --mc-metric-card-padding: 0;
    --mc-metric-card-radius: 0;
    /* 满宽 compactSummary 的指标组按设计横排；窄卡由 MetricCard 自己的
       容器查询退回纵排。量只在组合卡作用域下发，不影响报表顶层指标卡。 */
    --mc-compact-summary-flow: column;
    --mc-compact-summary-row-columns: minmax(0, 1fr);
    --mc-compact-summary-row-direction: column;
    --mc-metric-panel-min-height: 60px;
    --mc-gauge-dial-size: 64px;

    display: grid;
    min-width: 0;
    flex: 1;
    align-items: stretch;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    /* 行下限:绘图型子组件没有固有高度(ECharts 容器是 `flex: 1`),行按内容
       定高就会把它们压成零高。分区单元格靠 `.cell`/`.chart-cell` 的 min-height
       解决同一件事,卡内的对应物就是这一行。取 90px——设计源里组合卡第一行的
       竖分隔线正是 `h-[90px]`,行装得下就照内容长。 */
    grid-auto-rows: minmax(60px, auto);
    gap: var(--composite-card-gap);
  }
  .with-min-heights { height: auto; }
  .with-min-heights > .composite-grid { grid-auto-rows: auto; }
  .composite-slot {
    position: relative;
    display: flex;
    min-width: 0;
    container: mc-component-box / inline-size;
    flex-direction: column;
  }
  /* 横线画在行边界上,即上一行与本行之间那道间距的中线。行内有邻居时向那一侧
     跨过列间距,相邻单元格的两段因此连成一条,而不是被列间距断开。 */
  .composite-slot.divider-above::before {
    position: absolute;
    top: calc(-1 * var(--composite-card-gap) / 2);
    right: 0;
    left: 0;
    border-top: 1px dashed var(--mc-cell-divider-color, #dcdbdb);
    content: '';
    pointer-events: none;
  }
  .composite-slot.divider-above.bleed-start::before {
    left: calc(-1 * var(--composite-card-gap) / 2);
  }
  .composite-slot.divider-above.bleed-end::before {
    right: calc(-1 * var(--composite-card-gap) / 2);
  }
  /* 竖线画在同一行相邻子组件之间那道间距的中线上,高度即该行行高。 */
  .composite-slot.divider-before::after {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(-1 * var(--composite-card-gap) / 2);
    border-left: 1px dashed var(--mc-cell-divider-color, #dcdbdb);
    content: '';
    pointer-events: none;
  }

  /* projectNorms 的高度只由自身布局盒决定；卡内 12 列结构始终服从子组件
     声明的 span。组合卡无法从统一宽度阈值推断任意子组件的内容下限，因而
     不在这里把所有 variant 强制改成单列。 */
  /* responsive-contract: composite-project-norms-height */
  @container mc-component-box (max-width: 900px) {
    .project-norms {
      height: auto;
      min-height: 0;
      padding-right: 16px;
      padding-left: 16px;
    }
    .project-norms > .composite-grid {
      min-height: 0;
      flex: none;
      grid-auto-rows: auto;
    }
  }
  .composite-card.static-export { height:auto!important; max-height:none!important; overflow:visible!important; }
</style>
