# 范式：IOC 行权效率与商审治理专题（`ioc-governance-topic-board`）

- 基线：`examples/golden-ioc-governance-efficiency-board.json`（两级表头汇总表+居中趋势弹窗 + 卡内 `queryModes` 双轴红线柱线图）。
- 分区：
  1. `page-header-section`（`plain`）：`iocHeader(inline,collapse:"none",back:"auto")`，含 `data-cutoff-tag`、`keyOfficeFilter`→`periodFilter`→`regionFilter`→多选 `customer-category`（局部切换禁放页头）。
  2. `scope-notice-section`（`plain`）：`text(variant:"plain")` 口径说明。
  3. `rep-office-governance-section`（`card`）：满宽 `table`（`expand:true`、两级 `kind:"group"` 表头、`badgeField`、搜索导出，`openDetail(surface:"modal")` 打开月度趋势折线图；按地区部白名单过滤明细行可在源挂 `rowFilter`）。
  4. `caliber-efficiency-section`（`card`）：`compositeCard(variant:"metricGrid",filterLayout:"toolbar")` 内双 `filterGroup` 驱动 `queryModes`，下方单子组件 `barChart`（不重复写 `props.title`，`dualAxis:true` + 2 天红线常量系列）。
