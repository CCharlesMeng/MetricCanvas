# 范式：IOC 代表处下钻多页签页（`ioc-rep-office-drilldown`）

- 基线：`golden-ioc-rep-office-drilldown`（从总览/专题点击代表处下钻进入的三级穿透页）。
- 分区：
  1. `page-header-section`（`plain`）：`params.query.dimensions:[{id:"rep-office-name",dim_name:"代表处"}]`，`iocHeader(back:"auto")`。
  2. `top-note-section`（`plain`）：`text(variant:"plain")` 口径提示。
  3. `kpi-section`（`plain`）：4 张 `metricCard(span:3)`，`rows[].action` 配 `selectTab` 联动切换下方页签。
  4. `detail-section`（`card`）：`tabContainer(contentLayout:"grid")` 放多维明细表、分布图及 `pagedJoin.records` 关联表（豁免写 `notApplicableFilters`）。
