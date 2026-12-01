# 范式：目标达成对比与排行榜点评报告（`comparison-ranking-report`）

- **克隆基线**：`examples/golden-report-comparison-ranking.json`（需结合真实 DQE 查询与全局参数时参考 `examples/golden-report-query-full-scene.json`）。
- **典型业务场景**：各战区/团队/代表处业绩达成率PK、重点专项进度通报与红黑榜复盘报告。
- **章节拓扑（12 列栅格）**：
  - 页头 `reportHeader(12)` + 总体阶段评语 `fieldText(12, variant:"narrativeProgress")`；
  - 达成概览章：`gauge(4)` 仪表盘 + `keyValuePanel(8, columns:3)` 结构化进度面板（数据源配 `compute.ratio` 计算达成率）；
  - 结构与红黑榜章：`categoryBreakdown(12)` 分类构成 + `rankingCard(6)` 简洁榜与 `rankingDetailCard(6, variant:"report")` 带徽章/点评子明细榜并排对比。
- **关联规则**：`specs/data-sources.md`、`specs/filters-and-params.md`、`specs/formats-and-conditions.md`。
