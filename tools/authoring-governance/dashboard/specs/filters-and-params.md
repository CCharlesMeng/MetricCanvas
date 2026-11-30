# 机制：筛选、参数与时间（封闭集 2/4）

> 绑定 Schema 真源：`packages/page/src/schema/{filter,page}.ts`

## 1. 筛选器类型与唯一落点

| 需求特征 | 筛选类型 `type` | 关键边界 |
| :--- | :--- | :--- |
| 期间/月份/截止日选择 | `timeRange`（`display:"period"`） | 指标型 DQE 消费 `filterBindings.<id>={target:"time"}` 时查询体仅保留 `filter.time.is_aggregate`，不可重复写死 `period/start/end` |
| 单选/多选/树形/级联维度 | `dimension` | `display` 仅接受 `select\|tabs\|tree\|search`；层级筛选通过 `levelQueryFields` 逐级绑定 |
| 开关型条件 | `boolean` | 条件显隐中用 `part:"value"` 比较布尔值 |
| 金额或数值范围 | `numberRange` | 单位与预设按 Schema 声明，不可写未定义 `unit` 根键 |

## 2. 筛选 vs 页面参数（`params`）分工

- **筛选器（`filters`）**：页面内交互控件，由 `iocHeader.props.filterIds` 或 `filterGroup` 呈现，查询通过 `filterBindings` 消费。
- **查询参数（`params.query.dimensions`）**：URL/下钻传入条件，不自动生成顶部控件或枚举候选值，查询通过 `paramBindings` 消费；在 `pagedJoin.records` 中允许仅由适用成员消费。
- **豁免纪律**：`pagedJoin` 补列源不支持某筛选时必须走 `records` + `notApplicableFilters`，禁止硬加虚假绑定。
