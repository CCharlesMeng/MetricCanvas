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
- **命名集合行过滤（`6.151` `rowFilter`）**：完整源（`inline` / `resultScope:"complete"`）按需声明 `rowFilter:[{field,in:"region-dept"|"rep-office"|"<valueSetId>"}]`，同源表/图/导出一致；`valueSets` 优先，缺省自动桥接 IOC 页头候选树，失败保留源数据。
- **单源切口径（`queryModes`）**：用 `queryModes:{filterId,cases:{"商务":{body,filterBindings,fieldMappings},"合同":{...}}}` 复用同源同图。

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
| 完整源去重（6.152） | 完整结果数据源（`inline` 或 `resultScope: "complete"`）可在 `compute` 声明 `{"op":"distinct","keys":["<主键字段>"]}` | 仅合并同键且其余字段完全一致的重复行；冲突或空键直接报错，禁用于服务端分页源 |
| 对象日期范围期间策略（6.152） | 对象查询 `filterBindings.<period>` 可同时声明 `queryField` + `valueFormat`（如 `compact`）与 `periodPolicy` | 按年/季/月动态覆写 `周期类型`（`yearly`/`quarterly`/`monthly`）并下推对应日历闭区间 `>= / <=`，不改变存量短码账期或普通日期绑定 |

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

- **其他禁忌**：① `dsl_list` 仅限 1 条；② 禁 `source.body` 或多余 `fieldMappings`；③ `target:"time"` 时 `dsl.filter.time` 禁写死 `start/end`。

## 5. 接数路径

1. **自由 DQE（推荐）**：`dataSource.build` 产出零 `initial` 的 `data.sources` 与 `tableHints`，交 `page.bind` 合并。
2. **标准 `DataContext`**：构造 `PageBuildSpec` 走 `query.prepare` → 查数 → `results.normalize.v2` → `page.bind`。
