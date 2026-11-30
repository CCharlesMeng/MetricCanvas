# 组件：报告页头（`reportHeader`）

- **形态限制**：仅用于 `layout: "report"`，置于首 `section`（推荐 `container: "plain"`）。
- **必需配置**：`props.title`；可选 `subtitle`、`badge`、`asOf`、`tags`、`generatedBy`、`variant`、`decoration`。
- **筛选与导出**：`props.filterIds` 仅绑定顶层已声明的报告日期筛选器；`props.exportButtons` 声明 `[{ format: "png" }, { format: "pdf" }]`（可配 `pdfExport` / `pngExport` 细化参数）。
