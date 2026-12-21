# 范式：对比排名与计算指标报告

- L1 黄金示例：[golden-report-comparison-ranking.json](../examples/golden-report-comparison-ranking.json)
- 拓扑顺序：`reportHeader`（`header`，`container: "plain"`）→ 独立报告摘要版块（`report-summary`，`container: "plain"`，分点 `semanticHtml` 红绿着色）→ 业务分析版块（`container: "panel"`，`fieldText` 总体评语 + `metricCard(primaryDetail + progress)` 达成率进度 + `barChart` 团队对比 + `rankingCard` + `rankingDetailCard` 含 `variant: "report"` 归因点评）。
- 关联规则：`components/rankingDetailCard.md`、`specs/data-sources.md`、`specs/formats-and-conditions.md`
