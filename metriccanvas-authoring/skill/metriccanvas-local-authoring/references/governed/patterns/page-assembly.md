# 整页拼装总蓝图（`page-assembly`）

> 纪律：① 看板数据源一律用真实 DQE（`query`/`pagedJoin`/`pagedUnion`，跨源 `unionKeys` 派生载体除外且上游全为 DQE），禁静态 `inline` 与 `source.initial`；② 禁混入 `report` 专属能力（`container:"panel"`、`aiSummary`、`rankingCard`、`rankingDetailCard`；看板排行改用 `table` 或横向 `barChart`）。

## 1. IOC 四级场景选型

| 层级 | 结构 | 首选克隆基线 |
| :--- | :--- | :--- |
| L1 全球总览 | `plain` 页头 → `plain` 口径条 → `plain` 6 张白卡 `metricCard` → `plain` `8:4` 地图与地区部排名表 | `golden-ioc-contract-business-overview` |
| L2 专题看板 | `plain` 页头 → `plain` 口径条 → `card` 两级表头汇总表（居中 `modal`）→ `card` `compositeCard`（卡内双 `filterGroup` + `queryModes` + 红线双轴柱线图） | `golden-ioc-governance-efficiency-board` |
| L2 多币种趋势 | `plain` 页头（`timePoint`+币种 `tabs`+级联+`numberRange.units`）→ `plain` 4 指标卡 → 默认双图并排 → `card` CAGR 明细表（`i18n`） | `golden-dashboard-charts-and-filters` |
| L3 代表处下钻 | `plain` 返回页头 → `plain` 口径条 → `plain` 4 张 `metricCard`（`selectTab`/`filterTable`）→ **`plain`** `tabContainer` | `golden-ioc-rep-office-drilldown` |
| L4 明细与档案 | `pagedJoin`/`pagedUnion`/`pinnedTop` 宽表，或无筛页头 + `plain` `primaryDetail`/`compactStrip` + `card` 档案/预测表 + `plain` 三栏 `fieldText` | ``scripts/cli.mjs scaffold`` / `golden-ioc-project-detail-profile` |

## 2. 分区容器（`section.container`）与视觉美观 6 条硬红线

- **省略 `container`（图表并排首选）**：每个组件单元格自动白卡底，2+ 图表并排必须省略，避免双层套卡。
- **`container:"card"`**：整分区共用一张白卡，仅承载单张满宽 `table` 或 `compositeCard`（**绝不放 `tabContainer` 或混放 `metricCard`+图表/表格**）。
- **`container:"plain"`（严禁放裸折线/柱/饼图）**：用于① 首分区 `iocHeader`；② 无框 `text(variant:"plain")`；③ 独立成排的 `metricCard`；④ `tabContainer` 外层分区（避免卡套卡）；⑤ `mapChart(8)+table(4)` 与三栏 `fieldText`。裸放折/柱/饼图触发 `PLAIN_SECTION_BARE_CHART`。
- **零双层标题**：单组件分区不写 `section.title`；`compositeCard` 带 `title` 时，其唯一数据子组件不重复写 `props.title`。
- **地图、表格与弹窗细节**：中国地图禁挂 `rowFilter(in:"region-dept")`（地区部仅挂表格源），地图与排名表默认 `8:4`；本地分页 10 行表不硬编码 `< 620` 截断高度；不加未要求的页头副标题、`identity.code`、假列开关或页头 `search` 框；详情弹窗默认居中 `modal`。
- 看板禁 `container:"panel"`、禁 `rankingCard`/`rankingDetailCard`。

## 3. 页头、输入与嵌套约束

- 页头：`iocHeader(presentation:{layout:"inline",collapse:"none"})`，`filterIds` 序 `[范围开关, 时间, 其余...]`，多下拉配 `emptyLabel`。
- 输入：`params.query.dimensions`（`dim_value_list`）+ `params.display`（`value`）；卡内局部切换放 `compositeCard` 内 `filterGroup`（同 `filterId` 整页唯一）。
- 仅 4 类嵌套：`sections[].components`、`compositeCard.props.components`、`tabContainer.props.tabs[].components`、`table.props.rowExpansion.table`。
- 禁忌：禁静态 `inline`；禁 `pieChart.ring` 填布尔；禁 `table` 同开 `rowExpansion` 与 `toolbar.export`；后端分页表禁 `props.defaultSort`。
