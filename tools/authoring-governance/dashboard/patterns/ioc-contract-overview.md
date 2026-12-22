# 范式：IOC 合同商务总览（`ioc-contract-overview`）

- 基线：`golden-ioc-contract-business-overview`（全球总览：`plain` 页头 + 口径条 + 6 张指标卡 + `8:4` 中国地图与地区部排名表）。
- 联动：
  - `iocHeader`：`keyOfficeFilter` + `periodFilter`（`periodModes`）+ `regionFilter`（含 `officeNavigate` 选代表处直接下钻）。
  - `metricCard × 6(span:2)`：`metricCode`/`showDefinition` 与 `tipCode` 气泡，`changes[].visibleWhen` 按 `part:"mode"` 切同比/环比，点击 `navigate` 下钻专题页。
  - `mapChart(8) + table(4)`：地图源走省份粒度且**严禁挂 `rowFilter(in:"region-dept")`**；右侧地区部排名表源挂 `rowFilter:[{field:"region-dept",in:"region-dept"}]`，点击地区部下钻代表处穿透页。
