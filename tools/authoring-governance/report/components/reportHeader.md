# 组件：报告页头（`reportHeader`）

- **形态限制**：仅用于 `layout: "report"`，置于首 `section`（推荐 `container: "plain"`）。
- **核心属性**：必填 `props.title`；可选 `subtitle`、`subtitleFormat`（`"semanticHtml"`）、`badge`、`asOf`、`tags`（可引用 `{ "param": "<id>" }` 展示全局参数标签）、`generatedBy`、`variant`、`decoration`。
- **筛选与导出**：`props.filterIds` **仅允许绑定顶层已声明的日期筛选器（`timeRange`/`timePoint`）**（部门/口径等维度请用顶层 `params`）；导出配 `exportButtons: [{ format: "png" }, { format: "pdf" }]` 及可选 `pdfExport` / `pngExport`（详见 `schemas/components/reportHeader`）。
