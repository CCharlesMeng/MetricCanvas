# 范式：单源明细宽表（Detail Table）

- L1 黄金示例：[golden-dashboard-detail-table.json](../examples/golden-dashboard-detail-table.json)
- 关键结构：单源完整结果用 `defaultSort` + `pagination.mode:"local"`；大结果明细走 `pagination.mode:"query"`（禁 `defaultSort`）；列头多选筛选用 `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}`；趋势箭头用 `arrowRule`。
- 关联规则：`components/table.md`、`specs/data-sources.md`
