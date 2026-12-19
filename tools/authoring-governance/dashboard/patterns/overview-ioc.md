# 范式：IOC 概览与经营指挥页（`overview-ioc`）

- **克隆基线**：IOC 合同商务 L1 总览首选 `examples/golden-ioc-contract-business-overview.json`；机会点管线与按父行动态查询子表格展开（`rowExpansion.data.type:"query"`）参考 `examples/golden-dashboard-ioc-overview.json`（均采用真实 DQE 查询定义）。
- **典型业务场景**：集团/产业线/项目群作战大盘，需要在首屏呈现核心 KPI 与目标达成进度，中段展示趋势与构成图表，底部通过多页签切换区域排行与可下钻的明细宽表。
- **12 列栅格与嵌套拓扑**：
  - 首内容分区：`iocHeader(span:12, filterIds)` + `compositeCard(span:12)`（内嵌 2–3 张 `metricCard`，带 `tipCode`、`progress` 或行级 `selectTab` 联动）；
  - 中段分析分区：`barChart(span:7, 双轴量+率)` + `pieChart(span:5, ring:"60%")` + `categoryBreakdown(span:12, swatches:true)`；
  - 底部收口分区：`tabContainer(span:12)` 页签切换 `table`（带 `navigate` 将行主键、当前筛选与外部 `params` 透传下级页）与 `rankingCard` / `barChart`。
- **克隆改写要点**：复制基线后依次替换 `/id`、`/params`、`/filters`、`/dataSources`（自由 DQE 优先用 `dataSource.build` + `page.bind` 生成零 `initial` 的真实查询契约；具备标准 `DataContext` 时走 `results.normalize.v2` + `page.bind`）与各组件字段名；需要多组内容分区整体切换时在根级声明 `sectionGroups`（详见 `schemas/page-root`）。
