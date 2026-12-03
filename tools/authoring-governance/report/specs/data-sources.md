# 机制：报告数据源与计算（报告裁剪集 1/3）

> 绑定 Schema 真源：`packages/page/src/schema/{data-source,compute}.ts`
> 职责边界：描述报告数据源沉淀口径、派生计算与取数规格归一；完整结构查 `schemas/data-sources/*`、`schemas/spec` 与 `schemas/executions` 分片。

- 报告沉淀保留查询定义与采集时点内嵌初始行，时间范围为绝对区间，不声明动态筛选绑定。
- **`fields` 唯一合法形态为平铺字典** `{ "<fieldId>": { type, role, label, queryField } }`（禁止 `{ dimensions, measures }` 分组结构，`page.validate` 报 `GROUPED_QUERY_FIELDS_FORBIDDEN`）。
- **DQE `filter.dims` / `filter.metrics` 静默失效硬拦截**：`filter.dims[]` 必须用 `dim_name` + `dim_value_list`（数组，严禁 `name`/`values`，报 `FILTER_DIMS_INVALID`）；`filter.metrics[]` 必须用 `metric_name` + `metric_value_list`（数组，严禁标量，报 `FILTER_METRICS_INVALID`）。错误形态会被 DQE 静默忽略拉回未过滤全量，若已查过必须修正后重查。
- 比率等派生指标写在数据源的 `compute:[{op:"ratio",numerator:"<id>",denominator:"<id>",output:"<id>",scale:100,onZeroDenominator:"null"}]`，其中 `numerator` 与 `denominator` 为字段 ID 字符串。

## 取数规格（`PageBuildSpec`）与执行结果归一

`query.prepare` 消费页面构建规格（`PageBuildSpec`，完整结构与物化枚举见 `content.read(topic="schemas", key="spec")`）生成 DQE 查询；数据网关执行后，由 `results.normalize.v2` 按 `spec.units` 位置将 `executions[]` 归一为报告页面数据源与采集覆盖度（双形态契约见 `content.read(topic="schemas", key="executions")`）。

最小完整 `PageBuildSpec` 示例（含普通指标与 `formula` 临时指标、`filters`、`time`）：

```json
{
  "question": "2026年8月各区域 Tokens 请求量与单次平均 Tokens 报告",
  "dataContextVersion": "2026.09.01",
  "units": [
    {
      "dataSourceId": "region-tokens",
      "businessDomain": "运营分析",
      "metrics": [
        { "kind": "metric", "name": "Tokens请求量" },
        { "kind": "formula", "expression": "Tokens请求量 / 请求次数", "label": "单次平均Tokens", "unit": "Tokens/次" }
      ],
      "groupBy": ["区域"],
      "filters": [{ "dimension": "区域", "values": ["华东", "华南"] }],
      "time": { "granularity": "month", "start": "2026-08", "end": "2026-08", "providedBy": "user" },
      "title": "各区域 Tokens 请求量",
      "intent": "comparison",
      "pinnedComponent": "barChart"
    }
  ]
}
```

`results.normalize.v2` 支持两种 `executions[]` 单项形态（按位置与 `spec.units` 1:1 对应）：

```json
// 规范形态（canonical）
[{ "rows": [{ "区域": "华东", "Tokens请求量": 125000 }], "totalCount": 1, "capturedAt": "2026-09-02T00:00:01.000Z" }]

// DQE 原始单项形态（raw DQE）
[{ "code": "SUCCESS", "data": [{ "区域": "华东", "Tokens请求量": 125000 }], "total_count": 1, "dqe": { "cost_ms": 42 } }]
```
