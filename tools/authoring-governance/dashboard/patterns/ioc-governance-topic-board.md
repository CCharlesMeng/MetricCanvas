# 范式：IOC 行权效率与商审治理专题（`ioc-governance-topic-board`）

- 基线：`examples/golden-ioc-governance-efficiency-board.json`（上两级表头汇总表 + 居中趋势弹窗，下卡内双筛选 `queryModes` 双轴红线柱线图）。
- 分区契约：
  1. `page-header-section`（`container:"plain"`）：`iocHeader(inline, collapse:"none", back:"auto")`，含 `data-cutoff-tag` 与 `keyOfficeFilter` → `periodFilter` → `regionFilter` → 动态多选 `customer-category`（局部切换禁放进页头）。
  2. `scope-notice-section`（`container:"plain"`）：`text(variant:"plain")` 口径与交互说明。
  3. `rep-office-governance-section`（`container:"card"`）：满宽 `table`（`expand:true`、两级 `kind:"group"` 表头、`badgeField`、本地分页、搜索导出，点击代表处触发 `openDetail(surface:"modal")` 打开居中 `detailViews` 月度趋势折线图）。
  4. `caliber-efficiency-section`（`container:"card"`）：`compositeCard(variant:"metricGrid", filterLayout:"toolbar")` 内左 `filterGroup` 切中国区/海外、右 `filterGroup(display:"select")` 切商务/合同驱动 `queryModes`，下方单数据子组件 `barChart`（不重复写 `props.title`，`dualAxis:true` + 2 天达标红线常量系列）。
