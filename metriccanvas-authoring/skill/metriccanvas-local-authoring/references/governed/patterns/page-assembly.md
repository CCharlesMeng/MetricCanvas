# 整页拼装总蓝图（`page-assembly`）

> 纪律：① 看板数据源一律用真实 DQE（`query`/`pagedJoin`/`pagedUnion`，跨源 `unionKeys` 载体除外且上游全为 DQE），禁静态 `inline` 与 `source.initial`；② 禁混入 `report` 专属能力（`container:"panel"`、`aiSummary`、`rankingCard`、`rankingDetailCard`；排行改用 `table` 或横向 `barChart`）。

## 1. IOC 场景选型

| 层级 | 结构 | 基线 |
| :--- | :--- | :--- |
| L1 总览 | `plain` 页头→口径条→6 张 `metricCard`→`8:4` 地图与地区部排名表 | `golden-ioc-contract-business-overview` |
| L2 专题 | `plain` 页头→口径条→`card` 两级表头表（`modal`）→`card` `compositeCard`（`queryModes`+红线柱线图） | `golden-ioc-governance-efficiency-board` |
| L2 多币种 | `plain` 页头（币种 `currencyFilter`/`tabs`+`timePoint`+级联+`numberRange.units`）→2 张 `metricCard`→并排双图→`card` 明细表（`i18n`） | `golden-dashboard-charts-and-filters` |
| L3 下钻 | `plain` 返回页头→口径条→4 张 `metricCard`（`selectTab`/`filterTable`）→`plain` `tabContainer` | `golden-ioc-rep-office-drilldown` |
| L4 明细/档案 | `pagedJoin`/`pagedUnion`/`pinnedTop` 宽表，或无筛页头+`primaryDetail`/`compactStrip`+档案/预测表+三栏 `fieldText` | ``scripts/cli.mjs scaffold`` / `golden-ioc-project-detail-profile` |

## 2. 分区容器与视觉红线

- **省略 `container`**：组件单元格自动白卡底，2+ 图表并排必省略，防双层套卡。
- **`container:"card"`**：整区共用一张白卡，仅放单张满宽 `table` 或 `compositeCard`（禁放 `tabContainer` 或混放 `metricCard`+图/表）。
- **`container:"plain"`（禁放裸折/柱/饼图，触发 `PLAIN_SECTION_BARE_CHART`）**：用于首区 `iocHeader`、`text(variant:"plain")`、成排 `metricCard`、`tabContainer` 外层、`mapChart(8)+table(4)` 与三栏 `fieldText`。
- **零双层标题**：单组件分区不写 `section.title`；`compositeCard` 带 `title` 时唯一数据子组件不重复写 `props.title`。
- **细节**：中国地图禁挂 `rowFilter(in:"region-dept")`（仅挂地区部表）；地图与排名表默认 `8:4`；本地 10 行表不硬编码 `<620` 截断高度；详情弹窗默认居中 `modal`。

## 3. 页头、输入与嵌套

- 页头：`iocHeader(presentation:{layout:"inline",collapse:"none"})`，主行顺序强制 `[仅看开关, 币种, 时间, 其余...]`（其余默认按 `组织/客户/行业 → 业务属性 → 数值区间 → 排序/打标 → 尾部控件` 排，允许明确例外），多下拉配 `emptyLabel`。
- 输入：`params.query.dimensions`（`dim_value_list`）+ `params.display`（`value`）；局部切换放 `compositeCard` 内 `filterGroup`（`filterId` 整页唯一）。
- 仅 4 类嵌套：`sections[].components`、`compositeCard.props.components`、`tabContainer.props.tabs[].components`、`table.props.rowExpansion.table`。
- 禁忌：禁静态 `inline`；`pieChart.ring` 禁填布尔；`table` 禁同开 `rowExpansion` 与 `toolbar.export`；后端分页表禁 `props.defaultSort`。
