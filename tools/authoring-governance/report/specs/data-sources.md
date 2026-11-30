# 机制：报告数据源与计算（报告裁剪集 1/2）

> 绑定 Schema 真源：`packages/page/src/schema/{data-source,compute}.ts`

- 报告沉淀保留查询定义与采集时点初始行，时间范围为绝对区间。
- 比率等派生指标写在数据源的 `compute:[{op:"ratio",numerator:"<id>",denominator:"<id>",output:"<id>",scale:100,onZeroDenominator:"null"}]`，其中 `numerator` 与 `denominator` 为字段 ID 字符串。
