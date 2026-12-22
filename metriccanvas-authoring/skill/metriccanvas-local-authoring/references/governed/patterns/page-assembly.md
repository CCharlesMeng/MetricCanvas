# 整页拼装总蓝图（`page-assembly`）

> 纪律：① 看板数据源一律用真实 DQE（`query`/`pagedJoin`/`pagedUnion`），禁 `inline` 与 `source.initial`；② 禁混入 `report` 能力（`container:"panel"`、`aiSummary`、`rankingDetailCard` 大段评语）。

## 1. IOC 四级场景选型

| 层级 | 结构 | 首选克隆基线 |
| :--- | :--- | :--- |
| L1 全球总览 | `plain` 页头 → `plain` 6 张白卡 `metricCard` + `8:4` 地图与排名表 | `golden-ioc-contract-business-overview` |
| L2 专题看板 | `plain` 页头 → `plain` 口径条 → `card` 满宽表 → `card` 双轴柱线图（卡内按钮切换+红线） | `golden-ioc-governance-efficiency-board` |
| L3 代表处下钻 | `plain` 返回页头 → `plain` 口径条 → `plain` 4 张 `metricCard`（`selectTab`）→ `card` `tabContainer` | `golden-ioc-rep-office-drilldown` |
| L4 明细与档案 | `pagedJoin`/`pagedUnion` 宽表，或 `plain` `table`+`compositeCard` + `card` 表 + `fieldText` | ``scripts/cli.mjs scaffold`` / `golden-ioc-project-detail-profile` |

## 2. 分区容器（`section.container`）铁律

- **省略 `container`（图表并排首选）**：每个组件单元格自动白卡底，2+ 图表并排必须省略，避免双层套卡。
- **`container:"card"`**：整分区共用一张白卡，承载单张满宽 `table`/`tabContainer`/`compositeCard`。
- **`container:"plain"`（严禁放裸图表）**：仅用于① 首分区 `iocHeader`；② 无框 `text(variant:"plain")`；③ 自带白卡的组件并排（`metricCard`、`mapChart+table`、`table+compositeCard`）。裸放图表触发 `PLAIN_SECTION_BARE_CHART`。
- 看板禁 `container:"panel"`。

## 3. 页头、输入与嵌套约束

- 页头：`iocHeader(presentation:{layout:"inline",collapse:"none"})`，`filterIds` 序 `[范围开关, 时间, 其余...]`，多下拉配 `emptyLabel`。
- 输入：`params.query.dimensions`（`dim_value_list`）+ `params.display`（`value`）；卡内局部切换放 `compositeCard` 内 `filterGroup`（同 `filterId` 整页唯一）。
- 仅 4 类嵌套：`sections[].components`、`compositeCard.props.components`、`tabContainer.props.tabs[].components`、`table.props.rowExpansion.table`。
- 禁忌：禁 `inline`；禁 `pieChart.ring` 填布尔；禁 `table` 同开 `rowExpansion` 与 `toolbar.export`；后端分页表禁 `props.defaultSort`。
