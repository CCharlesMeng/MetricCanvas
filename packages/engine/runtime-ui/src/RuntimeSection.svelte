<svelte:options css="injected" />
<script lang="ts">
  import { getContext, onDestroy, setContext, untrack } from 'svelte';
  import {
    STATIC_EXPORT_CONTEXT,
    TABLE_EXPAND_CONTEXT,
    type TableExpandControl,
  } from '../../widgets/src/internal';
  const staticExport = Boolean(getContext(STATIC_EXPORT_CONTEXT));
  import { isChartComponent, sectionBackdrop, type Component } from '@metriccanvas/page/internal';
  import { sectionTitleLeftUrl, sectionTitleRightUrl } from '../../widgets/src';
  import { installRowAlignment } from './section-layout/row-alignment';
  import {
    backdropSafeArea,
    safeAreaCustomProperties,
    type SafeAreaRect,
  } from './section-layout/backdrop-safe-area';
  import type { RuntimeSectionProps } from './composition-types';
  import { sectionGridColumnCount, sectionGridTemplate } from './section-layout/section-grid';
  import {
    expandTableRow,
    resolveExpandedTableCell,
    restoreTableRow,
    tableExpandCell,
    type ExpandedTableRow,
  } from './section-layout/table-expand-layout';
  import MetricConnectionRow from './section-layout/MetricConnectionRow.svelte';
  import { metricConnectionItems } from './section-layout/metric-connections';
  import { PENDING_SECTION_SLOTS, type PendingSectionSlotsReader } from './surface/context-keys';

  /**
   * 内容分区 Module:Page Metadata 仍是 Section → Component 直接包含；这里为每个
   * Component 生成的 `.cell` 只是运行时布局盒，承接 Grid 落位、受控组合接缝、
   * 卡面与 containing block，不是新的元数据实体。外观唯一由
   * `section.container` 决定，不读取子组件的类型组合或 `props.variant`
   * 推断父级布局(ADR-0021)。
   */
  /* IOC 参考视口的 [29,29,22] 三轨在通用 gap 下产出 580px / 580px / 440px；
       数字是验收事实，运行时仍只消费页面声明的权重。 */
  const {
    section,
    contentOnly = false,
    hidden = false,
    componentContent,
    cellAttachment,
    cellOverlay,
    emptyContent,
    onbeforeselect,
  }: RuntimeSectionProps = $props();
  const readPendingSlots = getContext<PendingSectionSlotsReader | undefined>(PENDING_SECTION_SLOTS);
  let sectionGrid = $state<HTMLElement | null>(null);
  let expandedTable = $state.raw<ExpandedTableRow>();
  const container = $derived(contentOnly ? 'plain' : section.container);
  const layoutItems = $derived(metricConnectionItems(section.components));
  const pendingSlots = $derived(
    contentOnly || staticExport || cellAttachment ? undefined : readPendingSlots?.(section.id),
  );
  const pendingByBeforeId = $derived.by((): Map<string, NonNullable<typeof pendingSlots>[number][]> => {
    const grouped = new Map<string, NonNullable<typeof pendingSlots>[number][]>();
    for (const slot of pendingSlots ?? []) {
      const key = slot.beforeComponentId ?? '';
      const bucket = grouped.get(key);
      if (bucket) {
        bucket.push(slot);
      } else {
        grouped.set(key, [slot]);
      }
    }
    return grouped;
  });
  const expandableTableCells = $derived.by((): Set<string> => {
    const columns = sectionGridColumnCount(section.columnTracks);
    return new Set(
      section.components
        .filter(
          (component): boolean | undefined =>
            component.type === 'table' && component.props.expand && component.layout.span < columns,
        )
        .map((component): string => `${section.id}/${component.id}`),
    );
  });
  const backdropId = $derived(sectionBackdrop(section)?.id);
  const backdropOnly = $derived(
    backdropId !== undefined && section.components.every((component): boolean => component.id === backdropId),
  );

  function restoreExpandedTable(): void {
    if (expandedTable) {
      restoreTableRow(expandedTable);
    }
    expandedTable = undefined;
  }

  function toggleExpandedTable(anchor: HTMLElement): void {
    const expandCell = tableExpandCell(sectionGrid, anchor);
    if (!expandCell) {
      return;
    }
    const restoring = expandCell === expandedTable?.cell;
    restoreExpandedTable();
    if (!restoring) {
      expandedTable = expandTableRow(expandCell);
    }
  }

  setContext<TableExpandControl>(TABLE_EXPAND_CONTEXT, {
    available(anchor): boolean {
      if (staticExport || contentOnly || hidden) {
        return false;
      }
      const anchorCell = tableExpandCell(sectionGrid, anchor);
      return expandableTableCells.has(anchorCell?.dataset.component ?? '');
    },
    expanded: (anchor): boolean =>
      expandedTable !== undefined && expandedTable.cell === tableExpandCell(sectionGrid, anchor),
    toggle: toggleExpandedTable,
  });

  let previousExpandableKeys: ReadonlySet<string> = new Set();

  $effect((): void => {
    const grid = sectionGrid;
    const currentExpandable = expandableTableCells;
    // 依赖可见组件列表顺序与待定占位槽，确保同行对端组件（如地图随区域/期间切换或就绪）替换时重算隐藏集合。
    void layoutItems;
    void pendingSlots;
    const prevExpandable = previousExpandableKeys;
    previousExpandableKeys = currentExpandable;

    const current = untrack((): ExpandedTableRow | undefined => expandedTable);
    if (!current) {
      return;
    }
    if (hidden || contentOnly || !grid) {
      restoreExpandedTable();
      return;
    }
    const targetCell = resolveExpandedTableCell(
      grid,
      current.cell,
      currentExpandable,
      prevExpandable,
    );
    if (!targetCell) {
      restoreExpandedTable();
      return;
    }
    restoreTableRow(current);
    expandedTable = expandTableRow(targetCell);
  });
  onDestroy(restoreExpandedTable);

  $effect((): (() => void) | undefined => {
    if (!sectionGrid) {
      return undefined;
    }
    return installRowAlignment(sectionGrid);
  });

  /**
   * 未遮挡矩形:布局完成后量 backdrop 与浮层单元格,算出 backdrop 局部坐标系里
   * 最大的没被压住的矩形,以 IFC 约定的四个自定义属性下发给 backdrop 单元格。
   * 无解时四者一并缺席,消费方(`MapChart`)据此退回全容器渲染。
   *
   * 这里**不复用** `installRowAlignment` 的 ResizeObserver:那一处只在宽度变化
   * 超过 0.5px 时才重算(`row-alignment.ts:98-103`),而浮层高度变化不改宽度,
   * 安全区却必须跟着变。
   */
  let safeArea = $state<SafeAreaRect | null>(null);

  const gridStyle = $derived(
    `--mc-section-grid-columns:${sectionGridTemplate(section.columnTracks)};`,
  );

  const safeAreaStyle = $derived(
    safeArea
      ? Object.entries(safeAreaCustomProperties(safeArea))
          .map(([name, value]): string => `${name}:${value};`)
          .join('')
      : '',
  );
  const safeAreaAnchor = $derived(
    safeArea ? `${safeArea.x},${safeArea.y},${safeArea.width},${safeArea.height}` : undefined,
  );

  function measureSafeArea(grid: HTMLElement): void {
    const backdrop = grid.querySelector<HTMLElement>(':scope > .cell.backdrop-cell');
    if (!backdrop) {
      safeArea = null;
      return;
    }
    const frame = backdrop.getBoundingClientRect();
    const overlays = Array.from(
      grid.querySelectorAll<HTMLElement>(':scope > .cell:not(.backdrop-cell)'),
    ).map((overlayCell): SafeAreaRect => {
      const rect = overlayCell.getBoundingClientRect();
      // 归一到 backdrop 单元格自身盒的坐标系(IFC 语义)
      return {
        x: rect.left - frame.left,
        y: rect.top - frame.top,
        width: rect.width,
        height: rect.height,
      };
    });
    safeArea = backdropSafeArea({ x: 0, y: 0, width: frame.width, height: frame.height }, overlays);
  }

  $effect((): (() => void) | undefined => {
    const grid = sectionGrid;
    // section 进入依赖:组件数量或跨列数变化时重新量测(它们会改浮层的落位)
    void section.components.length;
    void pendingSlots?.length;
    void backdropId;
    if (!grid || backdropId === undefined) {
      safeArea = null;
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
        measureSafeArea(grid);
      });
    };

    // 同步量一次:effect 在 DOM 插入之后运行,此时几何已可读,消费方在下一帧
    // 就能拿到值。随后的 rAF 再校正字体与底图懒加载引起的回流。
    measureSafeArea(grid);
    schedule();

    // 宽高任一变化都重算(与行对齐那处只看宽度不同)
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(grid);
    for (const gridCell of grid.querySelectorAll<HTMLElement>(':scope > .cell')) {
      resizeObserver.observe(gridCell);
    }
    const onResize = (): void => schedule();
    window.addEventListener('resize', onResize);
    void document.fonts?.ready.then(schedule);

    return (): void => {
      active = false;
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
      resizeObserver.disconnect();
      window.removeEventListener('resize', onResize);
    };
  });

  function componentVariant(component: Component): string | undefined {
    const { variant } = component.props as { variant?: string };
    return variant;
  }
</script>

{#snippet cell(component: Component, componentIndex: number, gridColumn?: string)}
      <article
        class:chart-cell={isChartComponent(component)}
        class:header-cell={component.type === 'reportHeader' || component.type === 'iocHeader'}
        class:ioc-header-cell={component.type === 'iocHeader'}
        class:filter-group-cell={component.type === 'filterGroup'}
        class:metric-cell={component.type === 'metricCard' || component.type === 'gauge'}
        class:metric-connection-cell={gridColumn !== undefined}
        class:table-cell={component.type === 'table' || component.type === 'tabContainer'}
        class:ranking-detail-cell={component.type === 'rankingDetailCard'}
        class:ai-summary-cell={component.type === 'aiSummary'}
        class:composite-cell={component.type === 'compositeCard'}
        class:connect-next={section.components[componentIndex + 1]?.layout
          .connectPrevious === true}
        class:connect-previous={componentIndex > 0 &&
          component.layout.connectPrevious === true}
        class:backdrop-cell={component.id === backdropId}
        class="cell"
        data-component={`${section.id}/${component.id}`}
        data-component-id={component.id}
        data-component-type={component.type}
        data-component-variant={componentVariant(component)}
        data-backdrop-safe={component.id === backdropId ? safeAreaAnchor : undefined}
        style={`grid-column: ${gridColumn ?? `span ${component.layout.span}`};${
          component.id === backdropId ? safeAreaStyle : ''
        }`}
        {@attach cellAttachment?.(component, componentIndex)}
      >
        {@render cellOverlay?.(component, componentIndex)}
        {@render componentContent(component)}
      </article>
{/snippet}

<section
  {hidden}
  class:content-only={contentOnly}
  class:container-plain={container === 'plain'}
  class:container-panel={container === 'panel'}
  class:container-card={container === 'card'}
  class:static-export={staticExport}
  class="page-section"
  data-section-id={contentOnly ? undefined : section.id}
  data-section-container={container}
>
  {#if section.title}
    <h2 class="section-title">
      {#if container === 'panel'}
        <img src={sectionTitleLeftUrl} alt="" data-decorative-icon="section-title-left" />
      {/if}
      <span>{section.title}</span>
      {#if container === 'panel'}
        <img src={sectionTitleRightUrl} alt="" data-decorative-icon="section-title-right" />
      {/if}
    </h2>
  {/if}
  <div
    bind:this={sectionGrid}
    class:has-backdrop={backdropId !== undefined}
    class:backdrop-only={backdropOnly}
    class="section-grid"
    style={gridStyle}
  >
    {#if section.components.length === 0 && !pendingSlots?.length}
      {@render emptyContent?.()}
    {/if}
    {#each layoutItems as item (item.id)}
      {#each pendingByBeforeId.get(item.members[0].component.id) ?? [] as slot (slot.id)}
        <div
          class="cell pending-slot-cell"
          class:chart-cell={slot.chart}
          data-pending-slot={slot.id}
          aria-busy="true"
          aria-hidden="true"
          style={`grid-column: span ${slot.span};`}
        ></div>
      {/each}
      {#if item.members.length > 1}
        <MetricConnectionRow {item} {cell} contained={container === 'card'} {onbeforeselect} />
      {:else}
        {@render cell(item.members[0].component, item.members[0].index)}
      {/if}
    {/each}
    {#each pendingByBeforeId.get('') ?? [] as slot (slot.id)}
      <div
        class="cell pending-slot-cell"
        class:chart-cell={slot.chart}
        data-pending-slot={slot.id}
        aria-busy="true"
        aria-hidden="true"
        style={`grid-column: span ${slot.span};`}
      ></div>
    {/each}
  </div>
</section>

<style>
  .page-section[hidden] { display:none!important; }
  /* ==== 缺省容器:通用看板外观 ====
     报表形态下是「白色分区 + 带边框组件单元格」;看板形态把分区外壳让给画布,
     由单元格自己成为模块卡片。两者都是「通用看板外观」的同一档,只是形态不同,
     因此走 --mc-section-default-* / --mc-cell-* 覆写而不是新增容器档位。 */
  .page-section {
    padding: var(--mc-section-default-padding, 18px);
    border: 0;
    border-radius: var(--mc-radius-section);
    background: var(--mc-section-default-surface, var(--mc-color-surface));
    box-shadow: var(--mc-section-default-shadow, 0 8px 24px rgb(68 85 147 / 0.06));
  }
  :global([data-page-layout-form='report']) .section-title {
    margin: 0 0 18px;
    color: var(--mc-color-primary);
    font-size: 20px;
    font-weight: 700;
    text-align: left;
  }
  :global([data-page-layout-form='report']) .section-title::before {
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-right: 9px;
    border: 3px solid #7d9fff;
    border-radius: 3px 1px 3px 1px;
    content: '';
  }
  .section-grid {
    --section-grid-gap: 16px;

    display: grid;
    align-items: stretch;
    grid-template-columns: var(--mc-section-grid-columns, repeat(12, minmax(0, 1fr)));
    gap: var(--section-grid-gap);
  }
  .section-grid > :global([data-table-expanded]) { grid-column: 1 / -1 !important; }
  .section-grid > :global([data-table-expansion-peer]) { display: none !important; }
  .cell {
    position: relative;
    display: flex;
    min-width: 0;
    min-height: 112px;
    container: mc-component-box / inline-size;
    flex-direction: column;
    gap: 6px;
    padding: var(--mc-cell-padding, 14px 16px);
    overflow: hidden;
    background: var(--mc-cell-surface, var(--mc-color-surface));
    /* 两档形态取值不同的只有宽度(看板形态无边框),色两档同为这一个值,
       因此色留字面量;只把色改透明达不到「无边框」,会留下 1px 的占位。 */
    border: var(--mc-cell-border-width, 1px) solid rgb(91 114 234 / 0.12);
    border-radius: var(--mc-cell-radius, var(--mc-radius-cell));
    box-shadow: var(--mc-cell-shadow, 0 8px 22px rgb(53 65 130 / 0.06));
  }
  .metric-cell {
    background: var(--mc-color-surface-subtle);
  }
  /* Dashboard 形态下 metricCard / gauge / keyValuePanel 自身已带白底圆角卡面，
     缺省容器下像 composite-cell 一样让出单元格外壳，避免蓝/灰套壳或双层内边距。 */
  :global([data-page-layout-form='dashboard'])
    .metric-cell:not(.metric-connection-cell):not(.connect-previous),
  :global([data-page-layout-form='dashboard'])
    .cell[data-component-type='keyValuePanel']:not(.connect-previous) {
    min-height: 0;
    padding: 0;
    overflow: visible;
    background: transparent;
    border: 0;
    box-shadow: none;
  }
  .chart-cell {
    min-height: 320px;
  }
  .ranking-detail-cell {
    min-height: 0;
  }
  .table-cell {
    --table-widget-radius-top-left: 16px;
    --table-widget-radius-top-right: 16px;
    --table-widget-radius-bottom-right: 16px;
    --table-widget-radius-bottom-left: 16px;

    min-height: 0;
  }
  .ioc-header-cell {
    grid-column: 1 / -1 !important;
    /* 页头延伸到看板两侧，同分区的正文仍沿用内容轨内距。 */
    margin-left: calc(-1 * var(--mc-page-sections-padding-left, 0px));
    margin-right: calc(-1 * var(--mc-page-sections-padding-right, 0px));
  }
  /* 看板页头后面还有同分区内容时，网格已提供行间距。 */
  :global([data-page-layout-form='dashboard'] > [data-leading-header-section])
    > .page-section > .section-grid > .ioc-header-cell:first-child:has(+ *) :global([data-ioc-header]) {
    margin-bottom: 0;
  }
  .header-cell,
  .filter-group-cell {
    min-height: 0;
    padding: 0;
    overflow: visible;
    background: transparent;
    border: 0;
    box-shadow: none;
  }
  /* 组合卡自带卡壳,单元格因此让出全部外观——否则缺省容器下(单元格本身就是
     一张白卡)会是卡里套卡。三档分区容器已经统一去了镶边,这一条补的是缺省档。 */
  .composite-cell {
    min-height: 0;
    padding: 0;
    overflow: visible;
    background: transparent;
    border: 0;
    box-shadow: none;
  }
  .cell.connect-next {
    --table-widget-radius-bottom-right: 0;
    --table-widget-radius-bottom-left: 0;

    border-bottom-color: transparent;
    border-bottom-right-radius: 0;
    border-bottom-left-radius: 0;
  }
  .cell.connect-previous {
    --table-widget-radius-top-left: 0;
    --table-widget-radius-top-right: 0;

    margin-top: calc(-1 * var(--section-grid-gap));
    padding-top: calc(14px + var(--section-grid-gap));
    background: var(--mc-color-surface);
    border-top-color: transparent;
    border-top-left-radius: 0;
    border-top-right-radius: 0;
  }
  .cell.connect-previous::before {
    position: absolute;
    top: calc(var(--section-grid-gap) / 2);
    right: 16px;
    left: 16px;
    /* 卡内分隔线:两档形态取值不同,缺省值即报表形态的既有取值。 */
    border-top: 1px dashed var(--mc-cell-divider-color, #000);
    content: '';
    pointer-events: none;
  }

  /* ==== 叠放层:一个组件铺满分区,其余组件按当前列轨叠在它之上 ====
     backdrop 用 auto 网格定位换取「包含块是网格容器的 padding box」,
     因此它铺满的是整个分区而不是自己那几列。窄屏退化见文件末尾。 */
  .section-grid.has-backdrop {
    position: relative;
    /* 建立层叠上下文:backdrop 单元格内部的定位后代(图例、面包屑)否则能越过
       浮层单元格——`position: relative` 不带 `z-index` 并不建立层叠上下文。 */
    isolation: isolate;
    /* 有浮层时由浮层的自然行高定义叠放区高度,底图随之铺满:这样右侧地图
       与左侧最后一张卡共享同一条底边,短表也由 Tab 自己的固定高度预留空白。
       没有浮层的纯 backdrop 场景另保留下限,避免绝对定位层把网格压成零高。 */
    align-content: start;
  }
  .section-grid.has-backdrop.backdrop-only {
    min-height: 560px;
  }
  .section-grid.has-backdrop > .cell {
    position: relative;
    z-index: 1;
  }
  /* 底图严格铺满由浮层自然高度定义的叠放区。 */
  .section-grid.has-backdrop > .cell.backdrop-cell {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    z-index: 0;
    height: 100%;
    grid-column: auto !important;
  }
  /* 叠放分区里的 Tab 卡纵向档位(冻结基线 R3-1,用户 2026-08-24 决定的 524):
     顶边由上一行 + 网格间距决定,这里只定高。按组件类型选中而不是按类名,
     `table-cell` 同时覆盖 table 与 tabContainer 两类。 */
  .section-grid.has-backdrop > .cell[data-component-type='tabContainer'] {
    min-height: 524px;
  }

  /* ==== 三档分区容器:单元格一律无镶边,组件自带表面 ==== */
  .container-plain .cell,
  .container-panel .cell,
  .container-card .cell {
    min-height: 0;
    gap: 0;
    padding: 0;
    overflow: visible;
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
  /* 连接组保留每张指标卡的独立卡面；连接间距量到该单元格的真实外框。 */
  .cell.metric-connection-cell {
    --mc-metric-panel-surface: #fff;
    --mc-metric-panel-border-width: 0;
    --mc-metric-panel-radius: 12px;

    box-sizing: border-box;
    background: #fff;
    border: 1px solid rgba(0, 0, 0, 0.1);
    border-radius: 12px;
  }
  .container-plain .cell.connect-previous,
  .container-panel .cell.connect-previous,
  .container-card .cell.connect-previous {
    padding-top: var(--section-grid-gap);
    background: transparent;
  }
  .container-plain .cell.connect-previous::before,
  .container-panel .cell.connect-previous::before,
  .container-card .cell.connect-previous::before {
    right: 0;
    left: 0;
  }

  /* Removing cell decoration must not remove drawing space. Text and tables
     have intrinsic content height; ECharts needs its layout owner to supply it. */
  .container-plain .chart-cell,
  .container-card .chart-cell {
    min-height: 320px;
  }

  /* 白底由容器声明，避免读取计算样式推断卡片外观。plain 继承所在容器。 */
  .container-card > .section-grid,
  .container-panel > .section-grid {
    --mc-metric-card-border: var(--mc-white-card-border, 0);
    --mc-metric-card-padding: var(--mc-white-card-padding, 0);
    --mc-metric-card-radius: var(--mc-white-card-radius, 0);
    --mc-metric-panel-border-width: var(--mc-white-metric-panel-border-width, 1px);
    --mc-metric-panel-border-color: var(--mc-white-card-border-color, var(--mc-color-report-content-frame, #d4d5ff));
  }

  /* Dashboard cards already provide the top and inline insets for their tables. */
  :global([data-page-layout-form='dashboard']) .container-card > .section-grid > .cell[data-component-type='table'] {
    --mc-table-padding-top: 0px;
    --mc-table-padding-inline: 0px;
  }

  /* plain:无容器,组件完全自带外观 */
  .page-section.container-plain {
    padding: 0;
    background: transparent;
    border-radius: 0;
    box-shadow: none;
  }
  .container-plain .section-grid {
    --section-grid-gap: var(--mc-section-plain-grid-gap, 12px);

    gap: var(--mc-section-plain-grid-gap, 12px)
      var(--mc-section-plain-grid-column-gap, 14px);
  }

  /* panel:渐变章节面板 + 居中图标标题 + 内层白底
     数值真源在 RuntimeView 根部的 --mc-section-* 变量,与 ReportHeader 摘要区、
     TextBlock(heading) 共用,不得在任一消费方重写字面量。 */
  .page-section.container-panel {
    --mc-color-positive: var(--mc-color-report-positive);
    --mc-color-negative: var(--mc-color-report-negative);

    padding: var(--mc-section-panel-padding);
    background: var(--mc-section-panel-background);
    border-radius: var(--mc-section-panel-radius, var(--mc-radius-section));
    box-shadow: none;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-title {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--mc-section-title-gap);
    margin: 0 0 15px;
    color: var(--mc-color-primary);
    font-size: var(--mc-section-title-font-size);
    font-weight: var(--mc-section-title-font-weight, 600);
    line-height: var(--mc-section-title-line-height);
    text-align: center;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-title::before {
    display: none;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-title img {
    width: var(--mc-section-title-icon-size);
    height: var(--mc-section-title-icon-size);
    flex: none;
  }
  .container-panel > .section-grid {
    --section-grid-gap: 16px;

    gap: 16px;
    padding: 20px 18px;
    background: var(--mc-color-report-content-surface, #f7f9ff);
    border-radius: var(--mc-radius-section);
  }
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .chart-cell,
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .table-cell,
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .ranking-detail-cell,
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='gauge'],
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='rankingCard'],
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='categoryBreakdown'],
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='keyValuePanel'],
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='fieldText'] {
    box-sizing: border-box;
    padding: 16px 18px;
    background: var(--mc-color-surface, #fff);
    border: 1px solid var(--mc-color-report-content-frame, #d4d5ff);
    border-radius: var(--mc-radius-report-content, 12px);
  }
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .table-cell {
    --mc-table-padding-top: 0px;
    --mc-table-padding-inline: 0px;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='keyValuePanel'],
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='fieldText'] {
    padding: 0;
    overflow: hidden;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='gauge'] {
    --mc-gauge-padding: 0;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .ranking-detail-cell {
    --mc-ranking-report-frame-border: 0;
    --mc-ranking-report-frame-padding: 0;
    --mc-ranking-report-frame-surface: transparent;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='gauge'][data-component-variant='mini'] {
    min-height: 0;
    align-items: center;
    justify-content: center;
  }
  :global([data-page-layout-form='report']) .container-panel > .section-grid > .cell[data-component-type='gauge'][data-component-variant='mini'] > :global(*) {
    display: flex;
    width: 100%;
    justify-content: center;
  }
  .container-panel .chart-cell {
    min-height: 270px;
  }
  .container-panel .cell[data-component-variant='reportForecast'],
  .container-panel .cell[data-component-variant='riskNotice'] {
    margin-top: calc(15px - var(--section-grid-gap));
  }
  .container-panel .cell[data-component-variant='riskNotice']
    + .chart-cell[data-component-variant='reportForecast'] {
    margin-top: calc(2px - var(--section-grid-gap));
  }

  /* card:白色小节卡片 + 左对齐小标题
     内边距、标题字号与网格间距经 --mc-section-card-* 可被页面布局形态覆写,
     缺省值即报表形态的既有观感;真源在 RuntimeView 根部,不在这里改字面量。 */
  .page-section.container-card {
    padding: var(--mc-section-card-padding, 20px);
    background: var(--mc-color-surface);
    border-radius: var(--mc-radius-section);
    box-shadow: none;
  }
  :global([data-page-layout-form='report']) .container-card > .section-title {
    margin: var(--mc-section-card-title-margin, 0 0 10px 9px);
    color: var(--mc-section-card-title-color, var(--mc-color-report-heading));
    font-size: var(
      --mc-section-card-title-font-size,
      var(--mc-font-size-report-level-3, 20px)
    );
    font-weight: var(--mc-section-card-title-font-weight, 400);
    line-height: var(--mc-section-card-title-line-height, 30px);
    text-align: left;
  }
  :global([data-page-layout-form='report']) .container-card > .section-title::before {
    display: none;
  }
  .container-card > .section-grid {
    --section-grid-gap: var(--mc-section-card-grid-gap, 10px);

    gap: var(--mc-section-card-grid-gap, 10px)
      var(--mc-section-card-grid-column-gap, 25px);
  }

  /* 标题由页面布局形态选择；容器只拥有外壳，不提供跨形态标题回退。 */
  :global([data-page-layout-form='dashboard']) .section-title {
    margin: var(--mc-section-card-title-margin, 0 0 12px);
    color: var(--mc-section-card-title-color, #191919);
    font-size: var(--mc-section-card-title-font-size, 16px);
    font-weight: var(--mc-section-card-title-font-weight, 500);
    line-height: var(--mc-section-card-title-line-height, 24px);
    text-align: left;
  }
  :global([data-page-layout-form='dashboard']) .section-title::before,
  :global([data-page-layout-form='dashboard']) .section-title img {
    display: none;
    content: none;
  }

  /* ==== 响应式 ==== */
  @container mc-runtime (max-width: 1050px) {
    .page-section.container-panel {
      padding-right: 20px;
      padding-left: 20px;
    }
    .container-panel > .section-grid {
      gap: 14px;
      padding: 16px 14px;
    }
    .container-card > .section-grid {
      column-gap: 16px;
    }
  }
  @container mc-runtime (max-width: 760px) {
    .page-section {
      padding: 16px;
    }
    .page-section.container-plain {
      padding: 0;
    }
    .cell {
      grid-column: 1 / -1 !important;
    }
    /* 单列宽度下叠放会让底层组件被完全遮住,因此窄屏一律取消叠放:
       backdrop 回到普通流,按它在组件数组中的位置与其余组件上下排列。
       回流后分区高度重新由内容决定,而铺满时不占高度的组件需要自己拿到
       一个高度下限,否则会被压成零高。 */
    .section-grid.has-backdrop {
      min-height: 0;
    }
    .section-grid.has-backdrop > .cell.backdrop-cell {
      position: static;
      min-height: 320px;
      /* 覆盖宽屏铺底规则的 `grid-column: auto !important`。这里只写 `.cell`
         优先级不够，会让回流后的地图仍缩在一个 12 列网格列里。 */
      grid-column: 1 / -1 !important;
      inset: auto;
    }
  }
  @container mc-component-box (max-width: 760px) {
    .content-only > .section-grid > .cell { grid-column: 1 / -1 !important; }
  }
  /* 报表形态 3-4 列窄卡（span ≤ 4，内容宽 ≤ 380px）自动微降标题字号与底距；
     1 列与 2 列（含 7+5，span 5 内容宽 ~399px）保持 16px，看板形态完全不命中。 */
  @container mc-component-box (max-width: 380px) {
    :global([data-page-layout-form='report']) .cell > :global(*) {
      --mc-card-title-font-size: 14px;
      --mc-card-title-line-height: 22px;
      --mc-card-title-margin-bottom: 10px;
      --mc-chart-title-margin-bottom: 12px;
      --mc-table-heading-min-height: 22px;
    }
  }
  .page-section.static-export { break-inside:auto; }
  .static-export .section-grid, .static-export .cell { height:auto!important; max-height:none!important; overflow:visible!important; }
</style>
