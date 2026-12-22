# 范式：派生比率与同比格式（`period-comparison`）

- 基线：`examples/golden-dashboard-period-comparison.json`（完整结果分子/分母派生比率与同比百分点对标页）。
- 要点：
  - 数据源 `compute:[{op:"ratio",numerator:"<分子>",denominator:"<分母>",output:"<输出>",scale:100,onZeroDenominator:"null"}]`（其他算子见 `schemas/data-sources/fields-and-inline`）。
  - 格式：百分点用 `points-1-signed`/`yoy-p-signed`；比率用 `percent-1`；带号增幅用 `percent-adaptive-signed`；不加千分位整数用 `number-ungrouped`。
  - 同源多时间模式/期间聚合见 `schemas/data-sources/dqe-query`（`periodAggregation`、`timeModes`）。
