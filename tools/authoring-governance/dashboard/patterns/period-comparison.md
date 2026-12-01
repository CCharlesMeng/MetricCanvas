# 范式：派生比率计算与同比格式页（`period-comparison`）

- **克隆基线**：`examples/golden-dashboard-period-comparison.json`。
- **典型业务场景**：预算执行率、回款率、转化率、毛利率等需对完整返回行做分子/分母派生计算，并展示同比百分点（pp）或带正负号增幅的经营对标页。
- **关键结构与克隆改写点**：
  - **数据源层派生计算**：在完整结果数据源声明 `compute:[{op:"ratio",numerator:"<分子字段ID>",denominator:"<分母字段ID>",output:"<输出字段ID>",scale:100,onZeroDenominator:"null"}]`（其他计算算子详见 `schemas/data-sources/fields-and-inline`）；
  - **规范格式选型**：百分点变化用 `points-1-signed` 或 `yoy-p-signed`；比率百分比用 `percent-1`；带符号增速用 `percent-adaptive-signed`；年份/编号等不加千分位整数用 `number-ungrouped`；
  - **跨期同源查询**：若需在同一 DQE 查询源配置多时间模式或期间聚合，详见 `schemas/data-sources/dqe-query`（`periodAggregation`、`timeModes`）。
