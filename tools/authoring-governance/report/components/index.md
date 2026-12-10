# Report 组件目录（1:1 契约路由表，15 类）

按报告章节呈现意图查唯一组件类型，再点查同目录 `<componentType>.md`（严格与 `schema.authoring.report.json` 15 类组件枚举 1:1 对应）。

> **表格克制铁律**：Report 快照仅 1 行严禁用 `table`（改 `metricCard`/`gauge`/`keyValuePanel`/`fieldText`）；2~3 行且 ≤ 4 列默认用 `barChart`/`pieChart`/`metricCard(match)`/`categoryBreakdown`；趋势/对比/占比/排行优先图表与卡片，「流水走势/对比/总流水」按动作词选图/卡，仅逐笔明细、宽核对或「图—表互证」使用 `table`。

| 业务意图 | 组件类型 | 契约卡 |
| :--- | :--- | :--- |
| 报告页头、基准期筛选与 PNG/PDF 导出 | `reportHeader` | `components/reportHeader.md` |
| 区域或整页 AI 分析摘要 | `aiSummary` | `components/aiSummary.md` |
| 核心 KPI 指标卡与同比/环比 | `metricCard` | `components/metricCard.md` |
| 冻结快照明细表与本地排序/分页 | `table` | `components/table.md` |
| 分类对比柱图与柱线双轴趋势图 | `barChart` | `components/barChart.md` |
| 时间序列折线趋势图 | `lineChart` | `components/lineChart.md` |
| 占比分布饼图/环图 | `pieChart` | `components/pieChart.md` |
| 单一达成率/进度仪表盘 | `gauge` | `components/gauge.md` |
| 结构化键值对进度与摘要面板 | `keyValuePanel` | `components/keyValuePanel.md` |
| 分类逐行度量明细列表 | `categoryBreakdown` | `components/categoryBreakdown.md` |
| 简洁 Top 排行榜卡片 | `rankingCard` | `components/rankingCard.md` |
| 带点评说明与子明细的排行榜卡 | `rankingDetailCard` | `components/rankingDetailCard.md` |
| 口径注释、结论文本或受控语义 HTML | `text` | `components/text.md` |
| 绑定数据源单字段的动态评语文本 | `fieldText` | `components/fieldText.md` |
| 跨页跳转或受控点击动作按钮 | `button` | `components/button.md` |
