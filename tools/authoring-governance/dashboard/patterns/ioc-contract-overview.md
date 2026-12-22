# 范式：IOC 合同商务总览（`ioc-contract-overview`）

- 基线：`golden-ioc-contract-business-overview`（全球总览：页头 + 6 张指标卡 + `8:4` 地图与排名表）。
- 联动：
  - `iocHeader`：`mtime(display:"period", periodModes)` + 三级组织树 `region(levelQueryFields)`。
  - `metricCard × 6(span:2)`：`metricCode`/`tipCode` 气泡，`changes[].visibleWhen` 按 `part:"mode"` 切同比/环比，点击 `navigate` 下钻。
  - `mapChart(8) + table(4)`：地区部源配 `rowFilter:[{field:"region-dept-name",in:"region-dept"}]`，点击区域名下钻代表处页。
