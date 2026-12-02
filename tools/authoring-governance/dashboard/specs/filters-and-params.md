# 机制：筛选、参数与时间（封闭集 2/4）

> 绑定 Schema 真源：`packages/page/src/schema/{filter,page}.ts` · 进阶字段完整字典查 `schemas/filters-and-params` 与 `schemas/page-root`

## 1. 筛选器类型与唯一落点（`/filters`）

| 需求特征 | 筛选类型 `type` | 关键边界与进阶能力 |
| :--- | :--- | :--- |
| 期间/月份/截止日选择 | `timeRange` / `timePoint` | `display:"period"` 时指标型 DQE 仅保留 `filter.time.is_aggregate`，**禁止同时写死 `start`/`end`**；禁选区间 `blockedRanges` 查 `schemas/filters-and-params` |
| 单选/多选/树形/级联维度 | `dimension` | `display` 仅接受 `select\|tabs\|tree\|search`；级联联动配 `dependsOn` + `clearOnChangeOf`；层级配 `hierarchy` + `defaultLevel` + 查询 `levelQueryFields` |
| 开关型条件 | `boolean` | 条件显隐用 `part:"value"` + `op:"eq"`；查询绑定用 `whenTrue` / `whenFalse` |
| 金额或数值范围 | `numberRange` | 按 Schema 声明区间与预设，查询绑定通过 `metric` 或 `metricByFilter` 下推 |
| 关键词搜索 | `search` | 条件显隐用 `part:"value"`；查询绑定下推 `contains` |

## 2. 典型筛选器最小合法片段

- **期间选择器（`timeRange`）**：

```json mc-valid:filter
{ "id": "period", "type": "timeRange", "display": "period", "precision": "month", "label": "统计期间", "required": true, "default": { "mode": "month" } }
```

- **层级维度筛选器（`dimension` + `hierarchy`）**：

```json mc-valid:filter
{
  "id": "org-tree",
  "type": "dimension",
  "dimension": "org_tree",
  "label": "组织",
  "hierarchy": [
    { "id": "geo", "dimension": "geo_dept", "label": "地区部" },
    { "id": "office", "dimension": "rep_office", "label": "代表处" }
  ],
  "defaultLevel": "geo"
}
```

- **供 `filterGroup` 按钮组引用的极简独立维度筛选器（严禁加 `options`/`selection`/`hierarchy`/`candidates`）**：

```json mc-valid:filter
{ "id": "caliber-btn", "type": "dimension", "dimension": "caliber", "label": "口径", "default": ["商务"] }
```

## 3. `filters` vs `filterGroup` vs `params` vs `sectionGroups` 分工

- **页头全局筛选（`filters` + `iocHeader.props.filterIds`）**：跨分区全局生效；同一个筛选器若挂入 `iocHeader.props.filterIds`，**禁止**再由 `filterGroup` 重复声明。
- **局部筛选按钮组（`filterGroup`）**：放在正文或 `compositeCard` 内切换局部维度；**同一个 `filterId` 整页只能声明一个 `filterGroup`**，多张图需独立切换时应各用独立 `filterId`。
- **页面参数（`params`）**：承接 URL 或上级下钻输入，不自动渲染筛选栏。`params.query.dimensions` 默认值字段为 `dim_value_list`（经 `paramBindings` 落查询）；`params.display` 初始值字段为 `value`；严格校验开关为根级 `strictURLInputs`。
- **整组分区切换**：根级声明 `sectionGroups` + `defaultSectionGroup` + `sectionGroupParam`（详见 `schemas/page-root`）；同页内按口径显隐单个分区也可用 `section.visibleWhen`。
- **多源豁免纪律**：`pagedJoin` 补列源不支持某筛选时必须走 `records` + `notApplicableFilters`，禁止硬塞虚假绑定。
