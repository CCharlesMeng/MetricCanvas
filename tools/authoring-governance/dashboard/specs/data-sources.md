# 机制：页面数据源选型与边界（封闭集 1/4）

> 绑定 Schema 真源：`packages/page/src/schema/{data-source,paged-join,paged-union,compute}.ts`
> 职责边界：描述 5 种 `dataSource.type` 选型判据、`query` 最小合法结构、分页排序耦合边界，以及 `dataSource.build` / `results.normalize.v2` 接数路径；完整字段字典查 `schemas/data-sources/*`。

## 1. 五种数据源唯一选型矩阵

| 需求特征 | 唯一正确 `source.type` | 关键判据与禁忌 |
| :--- | :--- | :--- |
| 静态演示/常量配置 | `inline` | Dashboard 真实接数场景禁止用 `inline` 冒充真实查询 |
| 单一查询源（指标汇总 / 单对象明细） | `query` | 大结果明细走 `pagination.mode:"query"`；本地排序/全量计算才声明 `resultScope:"complete"`；**Dashboard 创作态已裁剪 `source.initial`，禁止固化静态初始行** |
| 同行对象按业务键**横向补列**（多指标表） | `pagedJoin` | 优先用 `table.scaffold` 生成；一对多主记录或补列源不支持部分筛选时必须开 `records` + `notApplicableFilters` |
| 多来源记录**纵向合并**并全局排序（多对象表） | `pagedUnion` | 优先用 `table.scaffold` 生成；每成员独立声明 `rowKey` / `rowKeyFields` / `rowKeyGeneration`，统一 `ordering` |
| 对**已完整读取**的源做派生计算（比率/聚合） | `compute` | 禁止拿当前分页切片当完整输入；需要后端分页按页计算时走 `pagedJoin` 行计算 |

## 2. 最小合法 `query` 数据源正例（平铺 `fields`、零 `initial`）

优先调用 `dataSource.build` + `page.bind` 确定性生成；手工编排须遵守：
- **`fields` 唯一合法形态为平铺字典** `{ "<fieldId>": { type, role, label, queryField } }`——创作态已裁剪 `{ dimensions, measures }` 分组变体，误写将被 `page.validate` 报 `GROUPED_QUERY_FIELDS_FORBIDDEN` 拦截。
- **DQE `filter.dims` / `filter.metrics` 静默失效硬拦截**：错键名或标量会被 DQE 静默忽略并拉回未过滤全量数据，`dataSource.build` 与 `page.validate` 均硬拦（若已用错 DSL 查过 DQE，必须修正后重新取数）：
  - `filter.dims[]` 必须用 `{"dim_name": "<维度中文名>", "dim_value_list": ["<值1>"]}`（数组或 `{ param }`），**严禁** `name`/`values`/`value`（报 `FILTER_DIMS_INVALID`）。
  - `filter.metrics[]` 必须用 `{"metric_name": "<指标名>", "operator": ">", "metric_value_list": [0.25]}`（**非空数组，严禁数字/字符串标量**，报 `FILTER_METRICS_INVALID`）。
- **完整结果命名集合行过滤（`6.151` `rowFilter`）**：对 `inline` 或 `resultScope:"complete"` 的数据源按需声明 `rowFilter: [{ field, in: "region-dept" | "rep-office" | "<valueSetId>" }]`，同时作用于共享该源的表格、地图与导出；集成应用 `valueSets` 优先，未传入时 `"region-dept"` / `"rep-office"` 自动桥接 IOC 页头候选树，候选不可用时保留源数据。
- **单数据源切换口径（`source.query.queryModes`）**：图表内需要切换商务/合同等不同指标口径时，用 `queryModes: { filterId: "<modeFilterId>", cases: { "商务": { body, filterBindings, fieldMappings }, "合同": { ... } } }` 复用同一数据源与同一 `barChart`，避免拆成 6 个数据源。

```json mc-valid:dataSource
{
  "fields": {
    "region": { "type": "string", "role": "dimension", "label": "地区部", "queryField": "地区部", "nullable": false },
    "norm-rate": { "type": "number", "role": "measure", "label": "商务申请规范率", "defaultFormat": "percent-1", "queryField": "商务申请规范率" }
  },
  "source": {
    "type": "query",
    "query": {
      "language": "dqe",
      "filterBindings": {
        "period": { "target": "time" },
        "biz-caliber": { "target": "dimension", "queryField": "口径" }
      },
      "body": {
        "dsl_list": [
          {
            "output_dims": ["地区部"],
            "output_metrics": ["商务申请规范率"],
            "filter": { "dims": [], "metrics": [], "time": { "is_aggregate": 0 } },
            "order": { "order_by_field": "商务申请规范率", "type": "desc", "offset": 0, "limit": 20 }
          }
        ]
      }
    }
  }
}
```

## 3. 分页 / 排序 / 搜索耦合铁律

| 表格分页模式 | 数据源必备配置 | 表格组件约束与禁忌 |
| :--- | :--- | :--- |
| `pagination: { mode: "query" }` | `dsl_list[0].order` 必含 `offset: 0` 与正整数 `limit`；不得声明 `resultScope: "complete"` | **禁止写 `pagination.pageSize`**（页大小由 `order.limit` 决定）；**禁止写 `table.props.defaultSort`**（排序归数据源 `order` / `ordering`） |
| `pagination: { mode: "local", pageSize: 20 }` | `query` 源必须显式声明 `resultScope: "complete"` 且 `order` 无 `offset`/`limit` 分页窗口 | 允许写 `table.props.defaultSort: [{ field, direction }]`（必须是数组） |
| `pagedJoin` / `pagedUnion` | 统一走数据源 `ordering` + `pagination`；默认排序与远程表头默认筛选必须落在 `canSelectPage: true` 成员 | 禁止写 `table.props.defaultSort`；补列源不支持某筛选时走 `records` + `notApplicableFilters` |
| 全表搜索 | 仅绑定含真实 `queryField` 的字段；多字段 OR 依赖数据网关 `encodeSearch` | 切换器/跨槽单字段搜索用 `toolbar.search.options` |

## 4. 高频反例（必踩坑对照）

- **反例 A（把 DSL 直接平铺在 `source.query` 下，缺少 `language:"dqe"` 与 `body.dsl_list`）**：

```json mc-invalid:dataSource expect=language
{
  "fields": { "region": { "type": "string", "role": "dimension", "queryField": "地区部" } },
  "source": {
    "type": "query",
    "query": {
      "output_dims": ["地区部"],
      "output_metrics": ["商务申请规范率"],
      "filter": { "dims": [], "metrics": [] }
    }
  }
}
```

- **反例 B（在 Dashboard 创作态固化 `source.initial` 静态数据，已被 Profile Schema 裁剪拒绝）**：

```json mc-invalid:dataSource expect=initial
{
  "fields": { "region": { "type": "string", "role": "dimension", "queryField": "地区部" } },
  "source": {
    "type": "query",
    "query": {
      "language": "dqe",
      "body": { "dsl_list": [{ "output_dims": ["地区部"], "output_metrics": [], "filter": { "dims": [], "metrics": [] }, "order": {} }] }
    },
    "initial": { "capturedAt": "2026-10-01T00:00:00Z", "rows": [{ "地区部": "华东" }] }
  }
}
```

- **其他常见错误**：① `dsl_list` 塞入多条查询（每数据源仅允许 1 条）；② 用 `source.body` 代替 `source.query` 或加 `fieldMappings`；③ 绑定 `target:"time"` 却在 `dsl.filter.time` 里写死 `start/end`（应只留 `is_aggregate`）。

## 5. 两条确定性接数路径

1. **自由 DQE 路径（Dashboard 推荐，免 `DataContext`）**：直接调 `dataSource.build`（传入 `dataSourceId`、`dsl`、可选 `sampleRows`、`filterBindings`、`paginationMode`），产出零 `initial` 的标准 `data.sources` 与 `tableHints`，再交 `page.bind` 合并进页面。
2. **标准 `DataContext` 路径**：若宿主已注入完整 `DataContext` 快照，按 `schemas/spec` 构造 `PageBuildSpec` 走 `query.prepare` → 网关查数 → `results.normalize.v2`（支持规范 `rows/totalCount` 与原始 DQE `data/total_count` 双形态，见 `schemas/executions`）→ `page.bind`。
