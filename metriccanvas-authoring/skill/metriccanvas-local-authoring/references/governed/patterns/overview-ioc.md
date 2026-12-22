# 范式：IOC 概览与经营指挥页（`overview-ioc`）

- 基线：`golden-ioc-contract-business-overview`（L1 总览）；父行展开子表（`rowExpansion.data.type:"query"`）参考 `golden-dashboard-ioc-overview`。
- 栅格拓扑：首区 `plain` 承载 `iocHeader` + `compositeCard`（内嵌 `metricCard` 带 `tipCode`/`showDefinition`/`selectTab`）；底部 `plain` 分区放 `tabContainer` 切换行内展开 `table(navigate)` 与排序 `barChart`。
- 改写：替换 `/id`/`/params`/`/filters`/`/dataSources`（保持零 `initial` 真实 DQE 查询）；多组视角切换在根级声明 `sectionGroups`。
