# 组件：报告明细表（`table`）

- **报告数据与分页排序**：默认消费冻结采集时点的完整快照，配 `rowKey`、数组形式 `defaultSort: [{ field, direction }]` 与 `pagination: { mode: "local", pageSize: 10 }`（可选 `title`、`subtitle`）。
- **列定义规范**：`columns: [{ field: "<id>" | { field, format }, title?: "列头" }]`（列头字段名是 `title` 而非 `label`）。
- **常用增强与可选 `props`**：`rowNumber`、`arrowRule: { mode: "sign", positive, negative }`、`fixed`、`mergeBy`、`toolbar`、`pinnedTop`、`rowExpansion`（与导出互斥）、`rowVisibleWhen`、`height`、`expand`、`fit`、`variant`、`bottomFade`、`compoundCellLayout`、`rowKindField`、`actions`（详见 `schemas/components/table`）。
