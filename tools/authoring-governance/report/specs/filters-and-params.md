# 机制：报告全局参数与页头日期筛选（报告裁剪集 3/3）

> 绑定 Schema 真源：`packages/page/src/schema/{filter,page}.ts` · 完整字段字典见 `schemas/filters-and-params` 与 `schemas/page-root`

## 1. 报告页头日期筛选（`filters` + `reportHeader.props.filterIds`）

- **硬约束**：`reportHeader.props.filterIds` **只能引用已声明的日期型筛选器（`timeRange` / `timePoint`）**；报告中不挂载维度下拉框或 `filterGroup`，非日期公共条件一律走下方全局参数 `params`。
- **月份/日期区间绑定**：顶层声明 `type: "timeRange", precision: "month", default: { from: "2026-07", to: "2026-09" }` 时，指标型 DQE 查询体除了声明 `filterBindings.<id>: { target: "time" }`，还须在 `body.dsl_list[].filter.time` 中写明 `period: "month"`（区间汇总 `is_aggregate: 1`，按月序列 `is_aggregate: 0`）。
- 高阶时间配置（禁选区间 `blockedRanges`、相对时间表达式）详见 `schemas/filters-and-params`。

## 2. 报告全局参数（`params`）做公共维度筛选与标签展示

- **`params.query.dimensions`（公共查询维度）**：声明部门、战区、业务口径等全局过滤维度，每项格式为 `{ id, dim_name, dim_value_list?: [...], required?, label? }`（注意默认值字段名是 `dim_value_list`，不是 `default`），在各数据源 `query.paramBindings.<id>: { target: "dimension", queryField }` 中消费。
- **`params.query.times`（外部时间入参）**：每项 `{ id, granularity: "month"|"date", start?, end?, required?, label? }`。
- **`params.display`（头部/正文动态文案参数）**：每项 `{ id, type: "string"|"number"|"boolean", value?, required?, label? }`（注意初始值字段名是 `value`），可在 `reportHeader.props.tags` / `subtitle` 或 `text.props.parts` 中通过 `{ "param": "<id>" }` 引用展示。
- **批量参数化重跑**：对报告模板提取参数、注入新部门/期间值并生成待执行查询时，调用 `page.parameters`（`action: "extract" | "prepare" | "resolve"`）。
