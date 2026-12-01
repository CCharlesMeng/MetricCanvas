# 机制：筛选、参数与时间（封闭集 2/4）

> 绑定 Schema 真源：`packages/page/src/schema/{filter,page}.ts` · 进阶字段完整字典查 `schemas/filters-and-params` 与 `schemas/page-root`

## 1. 筛选器类型与唯一落点（`/filters`）

| 需求特征 | 筛选类型 `type` | 关键边界与进阶能力 |
| :--- | :--- | :--- |
| 期间/月份/截止日选择 | `timeRange` / `timePoint` | `display:"period"` 时指标型 DQE 仅保留 `filter.time.is_aggregate`；禁选区间 `blockedRanges` 与相对时间表达式查 `schemas/filters-and-params` |
| 单选/多选/树形/级联维度 | `dimension` | `display` 仅接受 `select\|tabs\|tree\|search`；级联联动配 `dependsOn` + `clearOnChangeOf`；层级选择器配 `hierarchyPicker` / `treeSelection` + `levelQueryFields` |
| 开关型条件 | `boolean` | 条件显隐中用 `part:"value"` 比较布尔值；查询绑定用 `whenTrue` / `whenFalse` |
| 金额或数值范围 | `numberRange` | 按 Schema 声明区间与预设，查询绑定通过 `metric` 或 `metricByFilter` 下推 |

## 2. 筛选（`filters`）vs 全局参数（`params`）vs 分区切换分工

- **页内筛选器（`filters`）**：渲染交互控件（全局挂首组件 `iocHeader.props.filterIds` / `filterRows`，局部挂 `filterGroup`），查询经 `filterBindings` 消费。
- **页面参数（`params`）**：承接 URL 或上级下钻输入，不自动渲染筛选栏。`params.query.dimensions` 默认值字段为 `dim_value_list`（经 `paramBindings` 落查询）；`params.display` 初始值字段为 `value`（供文本与标题动态引用）；严格参数校验开关为根级 `strictURLInputs`。
- **分区分组切换**：整组内容分区切换在根级声明 `sectionGroups` + `defaultSectionGroup` + `sectionGroupParam`（详见 `schemas/page-root`）。
- **多源豁免纪律**：`pagedJoin` 补列源不支持某筛选时必须走 `records` + `notApplicableFilters`，禁止硬塞虚假绑定。
