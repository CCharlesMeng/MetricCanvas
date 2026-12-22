# 拓扑：区域地图、筛选组与省市排名联动（`map-and-ranking`）

- **唯一黄金示例**：`examples/golden-dashboard-map-and-ranking.json`
- **适用信号**：需要中国/世界地图热力分布，并配合章节内独立筛选组（`filterGroup`）、跳转按钮（`button`）与 `8:4` 并排省市排名表（`table`）。看板不使用 `report` 专属排行卡（`rankingCard` / `rankingDetailCard`），排行一律采用 `table` 或横向 `barChart`。
- **结构要点**：
  - 顶部 `header-section`（`container: "plain"`）放 `iocHeader` + 局部 `filterGroup(display:"buttons")` + `button`（执行 `navigate` 或 `writeFilter`）。
  - 主区 `map-and-ranking-section`（`container: "plain"`，不写 `section.title` 避免双层标题）按 `8:4` 并排 `mapChart`（配 `legend.bands` 与 `tooltipFields`）和本地分页排名 `table`。
- **边界与运行前提**：地图区域名必须命中 `protocols/map-regions` 标准名或经 `nameMap`/`mapOverrides` 映射（大区/代表处若无对应底图 feature 不可硬塞地图）；**中国地图严禁挂 `rowFilter(in:"region-dept")`**；多级地理下钻时 `mapChart.props.hierarchyFilter` 指向顶层 `type: "dimension"` 且含 ≥2 级 `hierarchy` 的筛选器，数据源同步配 `levelQueryFields`。
