# 范式：标准经营归因分析报告（`business-report`）

- **克隆基线**：携带真实 DQE 查询与全局参数首选 `examples/golden-report-query-full-scene.json`；纯内联最小快照参考 `examples/golden-report-business-overview.json`。
- **典型业务场景**：月度/季度经营复盘、产品线营收归因、客户续费诊断报告，要求页头可切统计期间并导出 PDF/PNG，正文先给 AI 诊断结论再展开趋势、结构与战区明细表。
- **四段式章节拓扑（12 列栅格）**：
  - `header`（`container:"plain"`）：`reportHeader(12)` 挂载日期筛选 `filterIds`、全局展示标签 `tags`（引用 `params.display`）与 `exportButtons`；
  - `executive-overview`：`aiSummary(12, relatedDataSources)` + `metricCard × 3 (4+4+4)`（含主指标、同比 `secondaryRows` 与预算达成 `progress`）；
  - `trend-and-mix`：`barChart(7, dualAxis:true)` + `pieChart(5, ring:"60%")` + `categoryBreakdown(12, swatches:true)`；
  - `detail-review`：`rankingDetailCard(5, variant:"report")` + 本地分页 `table(7)` + 口径说明 `text(12)`。
- **克隆改写要点**：部门/口径等非日期公共条件统一写入顶层 `params.query.dimensions`（默认值用 `dim_value_list`）+ `paramBindings`；严禁把维度筛选塞进 `reportHeader.props.filterIds`。
