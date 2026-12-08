# 范式：标准业务经营分析报告

- L1 黄金示例：[golden-report-business-overview.json](../examples/golden-report-business-overview.json)
- 默认拓扑顺序：`reportHeader`（`header` 分区，`container: "plain"`）→ 独立报告摘要版块（`report-summary` 分区，`container: "plain"`，防双层套框）→ 核心指标卡（`overview`，`container: "panel"`）→ 趋势/对比/结构分析（`trend-and-share`，`container: "panel"`）→ TOP 客户归因与明细核对。
- 摘要语义规范：正文分点输出核心结论，使用 `semanticHtml` 红绿着色——增长/向好标绿（`<span class="tone-positive">`），下降/预警标红（`<span class="tone-negative">`）。
- 指标卡 1-A 排布：默认一行 4 卡（`span: 3`），单卡严格封顶 `span ≤ 4`（1–3 张用 `span: 4`，4 张用 `span: 3`，超过 4 张按 `ceil(N/4)` 均分无孤行）；非卡片行补满 12 列不留白；报告末尾保持干净，不追加无意义的跳转按钮。
- TOP 客户归因装配：多维多度量排行使用 `rankingDetailCard` + `variant: "report"`，完整呈现对象名、主指标、环比变化、行业/等级徽标与归因说明。
- 关联规则：`components/reportHeader.md`、`components/aiSummary.md`、`components/rankingDetailCard.md`、`specs/formats-and-conditions.md`
