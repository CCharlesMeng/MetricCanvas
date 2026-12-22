# 拓扑：区域地图、筛选组与省市排名（`map-and-ranking`）

- 基线：`examples/golden-dashboard-map-and-ranking.json`（地图热力 + `filterGroup` + `button` + `8:4` 省市排名 `table`；看板禁 `rankingCard`/`rankingDetailCard`，排行用 `table` 或横向 `barChart`）。
- 结构：
  - 首区 `plain` 放 `iocHeader` + `filterGroup(display:"buttons")` + `button`（`navigate`/`writeFilter`）。
  - 主区 `plain`（禁 `section.title`）`8:4` 并排 `mapChart`（`legend.bands` + `tooltipFields`）与本地分页排名 `table`。
- 边界：地名须命中 `protocols/map-regions` 或经 `nameMap`/`mapOverrides` 映射；**中国地图禁挂 `rowFilter(in:"region-dept")`**；地理下钻时 `hierarchyFilter` 指向 ≥2 级 `hierarchy` 筛选器并配 `levelQueryFields`。
