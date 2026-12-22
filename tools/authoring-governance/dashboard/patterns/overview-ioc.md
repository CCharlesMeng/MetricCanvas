# 范式：IOC 概览与经营指挥页（`overview-ioc`）

- 基线：`golden-ioc-contract-business-overview`（L1 总览）；父行展开子表（`rowExpansion.data.type:"query"`）参考 `golden-dashboard-ioc-overview`。
- 栅格拓扑：首区 `iocHeader` + `compositeCard`（内嵌 `metricCard` 带 `tipCode`/`progress`/`selectTab`）；中段 `barChart(7)` + `pieChart(5, ring:"60%", legend.type:"table")`；底部 `tabContainer` 切 `table(navigate)` 与 `rankingDetailCard`。
- 改写：替换 `/id`/`/params`/`/filters`/`/dataSources`（保持零 `initial` 真实 DQE 查询）；多组视角切换在根级声明 `sectionGroups`。
