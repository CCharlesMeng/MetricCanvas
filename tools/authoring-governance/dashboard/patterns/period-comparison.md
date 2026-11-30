# 范式：计算指标与同比格式页（Compute & Period Comparison）

- L1 黄金示例：[golden-dashboard-period-comparison.json](../examples/golden-dashboard-period-comparison.json)
- 关键结构：比率算子写在数据源的 `compute:[{op:"ratio",numerator:"<id>",denominator:"<id>",output:"<id>",scale:100,onZeroDenominator:"null"}]`（`numerator`/`denominator` 为字段 ID 字符串）；同比百分点用 `yoy-p-signed`，不分组整数用 `number-ungrouped`。
- 关联规则：`specs/data-sources.md`、`specs/formats-and-conditions.md`
