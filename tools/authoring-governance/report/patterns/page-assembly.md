# 报告整页拼装总蓝图：全局参数筛选、章节叙事流与组件搭档（`page-assembly`）

> 支持两条高稳路径：① 受控流水线 `query.prepare → results.normalize.v2 → page.compose.v2`；② 直接复制 `examples/golden-report-query-full-scene.json` 黄金模板替换数据源与章节字段。

## 1. 全局参数（`params`）与页头日期筛选（`filters`）分工

> **核心规则**：`reportHeader.props.filterIds` **仅允许挂载日期型筛选器（`timeRange` / `timePoint`）**！部门、战区、业务口径等非日期公共条件统一声明为顶层 `params`：

- **全局参数（`/params`）**：
  - `params.query.dimensions`：公共查询维度（默认值写 `dim_value_list: ["all"]`），经各数据源 `query.paramBindings` 绑定 `queryField`；
  - `params.query.times`：无页头控件的外部时间参数；
  - `params.display`：展示文本参数（初始值写 `value`），可在 `reportHeader.props.tags` / `subtitle` 或 `text` 中通过 `{ "param": "<id>" }` 引用；批量参数化重跑调 `page.parameters`。
- **页头日期筛选（`/filters` + `reportHeader`）**：
  - 顶层声明报告期间（如 `type: "timeRange", precision: "month", default: { from, to }`），挂入 `reportHeader.props.filterIds`；
  - 月份范围查询体须写 `filter.time: { period: "month", is_aggregate: 1 }`（按月趋势序列用 `is_aggregate: 0`）。
- **查询与快照双轨（`/dataSources`）**：同时保留 `query`（`filterBindings` + `paramBindings`）与 `initial: { capturedAt, rows }`（键名对齐 `queryField`），保障静态打开与 PDF/PNG 导出确定可复现。

## 2. 报告章节标准叙事流与栅格排布（限用 15 类报告组件）

| 章节顺序 | 容器设置（必写） | 推荐组件组合与 `layout.span` | 叙事职责（区别于看板盯盘流） |
| :--- | :--- | :--- | :--- |
| 页头与综述区 | `"container": "plain"` | `reportHeader(12)`（`filterIds`、`tags`、`exportButtons`）+ `aiSummary(12, relatedDataSources)` | 定宽居中报告页眉、口径标签、期间筛选与执行摘要 |
| 核心指标进展章 | **`"container": "panel"`** + `title` | `metricCard × 3/4`（带同比与达成 `progress`） | 蓝紫渐变居中图标章节框 + 核心 KPI |
| 趋势归因章 | **`"container": "panel"`** + `title` | `barChart(7, 月度序列双轴)` + `pieChart(5, ring:"60%")` + `categoryBreakdown(12, swatches:true)` | 时间趋势演进与结构拆解归因 |
| 对标复盘章 | **`"container": "panel"`** + `title` | `rankingDetailCard(5, variant:"report")` + `table(7, 本地分页)` + 行动建议 `text(12)` | 标杆/落后单元点评 + 明细快照与建议 |

## 3. 组件搭配黄金准则与混搭禁忌

- **同源色点配对**：`pieChart`（`ring` 填 `"60%"` 等百分比字符串，禁填布尔值）与 `categoryBreakdown(swatches: true)` 须绑定同一数据源同一 `categoryField`（类别 `≤8` 且无负数）。
- **摘要有据与双轴单位**：`aiSummary` 声明 `relatedDataSources`，数字须源于真实查数；`dualAxis: true` 度量字段必配 `unit` 且 `barChart` 禁配 `order`；`table` 用数组 `defaultSort: [{ field, direction }]` 与 `columns[].title`。
