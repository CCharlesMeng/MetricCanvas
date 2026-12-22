# Dashboard 组件目录（1:1 契约路由表，13 类）

按业务呈现意图查唯一组件类型，再点查同目录 `<componentType>.md`（严格与 `schemas/components/*` 分片 13 类组件枚举 1:1 对应）。

> **范围边界**：Top 5 排行卡（`rankingCard` / `rankingDetailCard`）属 `report` 专属，看板严禁使用；看板排行请改用 `table` 或横向 `barChart`。

## 通用容器与布局铁律（所有组件必守）

- **分区必填 `id`**：每个 `sections[]` 对象必须声明唯一 `id`（字符串）。
- **12 列栅格对象**：每个顶层与 `compositeCard` 子组件必须声明 `layout: { "span": 1..12 }`（**严禁写 `"full"` / `"half"` 等字符串**）。
- **IOC 页头唯一落点**：`iocHeader` 必须位于首 `section` 首组件，业务配置全在 `props`（`presentation.layout` 仅接受 `"inline"` | `"stacked"`）。
- **零 `inline` / 零 `initial`**：真实接数统一走 `source.type: "query"`（或 `pagedJoin`/`pagedUnion`，跨源 `unionKeys` 派生聚合除外，其上游仍须全为 DQE 查询），**禁止写入 `source.initial`**。

| 业务意图 | 组件类型 | 契约卡 |
| :--- | :--- | :--- |
| IOC 页头、标题与全局筛选承载 | `iocHeader` | `components/iocHeader.md` |
| 核心 KPI、同比/环比、指标定义气泡 | `metricCard` | `components/metricCard.md` |
| 明细宽表、排名表、多源拼表、排序/搜索/分页/展开/置顶汇总 | `table` | `components/table.md` |
| 分类对比柱图、横向排行柱图、堆叠柱图、柱线混合双轴图 | `barChart` | `components/barChart.md` |
| 时间序列折线趋势、面积渐变、双轴折线 | `lineChart` | `components/lineChart.md` |
| 占比分布饼图/环图与表格图例 | `pieChart` | `components/pieChart.md` |
| 中国/世界区域地图、色阶图例与层级下钻 | `mapChart` | `components/mapChart.md` |
| 多页签内容切换与 URL 初始页签（外层分区必用 `container:"plain"`） | `tabContainer` | `components/tabContainer.md` |
| 同卡框选多组件（横向并排于 12 列网格） | `compositeCard` | `components/compositeCard.md` |
| 章节内或卡片内独立筛选器组 | `filterGroup` | `components/filterGroup.md` |
| 显式点击交互按钮（写筛选/导航/详情视图） | `button` | `components/button.md` |
| 静态说明文本或受控语义 HTML | `text` | `components/text.md` |
| 绑定数据源单字段的动态文本段落 | `fieldText` | `components/fieldText.md` |
