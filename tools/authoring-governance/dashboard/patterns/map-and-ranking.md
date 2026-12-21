# 拓扑：区域地图、筛选组与排行联动（`map-and-ranking`）

- **唯一黄金示例**：`examples/golden-dashboard-map-and-ranking.json`
- **适用信号**：需要中国/世界地图热力分布，并配合章节内独立筛选组（`filterGroup`）、跳转按钮（`button`）、省市排行卡（`rankingCard` / `rankingDetailCard`）与分类明细（`categoryBreakdown`）。
- **结构要点**：
  - 顶部 `iocHeader` 负责页标题；局部切换用 `filterGroup` 绑定已声明的顶层 `filters[]`，右侧配 `button` 执行 `navigate` 或 `writeFilter`。
  - 主区按 7:5 并排 `mapChart`（配 `legend.bands` 与 `tooltipFields`）和 `categoryBreakdown`；下排 6:6 并排 `rankingCard` 与 `rankingDetailCard`。
- **边界与运行前提**：地图区域名必须命中 `protocols/map-regions` 标准名或经 `nameMap`/`mapOverrides` 映射（大区/代表处若无对应底图 feature 不可硬塞地图）；多级地理下钻时 `mapChart.props.hierarchyFilter` 指向顶层 `type: "dimension"` 且含 ≥2 级 `hierarchy` 的筛选器，数据源同步配 `levelQueryFields`。
