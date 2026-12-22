# 范式：IOC 代表处下钻多页签穿透页（`ioc-rep-office-drilldown`）

- 基线：`golden-ioc-rep-office-drilldown`（从总览/专题点击代表处下钻进入的三级穿透页）。
- 分区：
  1. `page-header-section`（`container:"plain"`）：`params.query.dimensions:[{id:"rep-office-name",dim_name:"代表处"}]`，`iocHeader(back:"auto")`。
  2. `caliber-note-section`（`container:"plain"`）：`text(variant:"plain")` 口径与联动说明。
  3. `kpi-section`（`container:"plain"`）：4 张 `metricCard(span:3)`，`rows[].action` 配 `selectTab` 与 `filterTable` 联动切换页签并定位目标客户分类。
  4. `drilldown-section`（**`container:"plain"`**，避免卡套卡）：`tabContainer(contentLayout:"grid", initialTabUrlParam:"tab")` 承载三页签：① 执行率环图（`pieChart(5)` 表格图例）+ 云服务横向柱图（`barChart(7, horizontal:true)`）；② 可搜索/多选筛选/导出的客户明细 `table`；③ 机会点父子行动态展开 `table(rowExpansion.data.type:"query")`。
