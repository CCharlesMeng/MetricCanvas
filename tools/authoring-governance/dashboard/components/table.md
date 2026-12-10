# 组件：表格（`table`）

> 职责边界：说明 `table` 组件选型克制、形态收敛、自身 `props` 与列定义要点；完整嵌套字典（含 `rowExpansion`）统一查 `schemas/components/table`。

- **选型克制与关键词消歧**：
  - 本质为单行 KPI 汇总或单对象属性时改用 `metricCard` / `gauge` / `keyValuePanel`（禁用 1 行表）；本质仅 2~3 类对比/占比/排名时优先 `barChart` / `pieChart` / `rankingCard` / `categoryBreakdown`（动态台账查询在当前筛选下偶然命中 1~3 行可保留 `table`）。
  - 区分分析动作词与业务度量名：「流水走势/对比/总流水」选 `lineChart` / `barChart` / `metricCard`，仅「交易/合同/审批流水明细、台账、清单、多源核对」选 `table`；多阶段用 `kind: "group"` 多级表头单表，不拆重复小表。
  - **四态收敛**：主明细/台账用默认 `table`（省略 `variant`）；详情或 Tab 内辅助明细用 `variant: "embedded"`；时间横向滚动预测矩阵用 `variant: "forecastMatrix"`。

| 能力 | 正确配置 | 常见禁忌 |
| :--- | :--- | :--- |
| 列定义与标题 | `columns: [{ field: "<id>" \| { field, format }, title?: "列头" }]`；表标题/副标题用 `title`、`subtitle` | 列头属性名是 `title`（**不是 `label`**）；格式化写在 `field: { field, format }` 对象内 |
| 后端分页 vs 本地分页 | 后端：`pagination:{mode:"query"}` + 数据源 `ordering`；本地：`pagination:{mode:"local",pageSize}` + 数组 `defaultSort:[{field,direction}]` | `defaultSort` 必须是**数组**；后端分页禁止写 `props.defaultSort`；`sortable` 列须在 `ordering.sortableFields` 且 `canSelectPage:true` |
| 全表搜索与导出 | 搜索：`toolbar.search.fields` 或切换器 `toolbar.search.options` + `defaultValue`；导出：`toolbar.export:{format:"xlsx",filename}` | 搜索仅填含真实 `queryField` 的字段；多字段 OR 依赖网关 `encodeSearch` |
| 列/行条件显隐与筛选 | 列头筛选 `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}`；列显隐 `visibleWhen`；行显隐 `rowVisibleWhen` | 属性名是 `showSearch`（非 `searchable`） |
| 置顶汇总与行展开 | 单槽置顶：`props.pinnedTop:{data:"<slot>",followFilters?}` + 列 `pinnedTop.field`/`text`；`pagedUnion` 置顶：`props.pinnedTop:{byMember:{"<m>":"<slot>"},followFilters?}` + 列 `sum`/`ratio`/`text`；行展开：`rowExpansion`（须配 `rowKey`） | 禁止前端求和冒充独立汇总源；`byMember` 须完整覆盖合并成员；`rowExpansion` 与 `toolbar.export` 互斥 |

- **反例（查询分页 `pagination.mode:"query"` 下误写 `pageSize`，触发 `UNKNOWN_FIELD`）**：

```json mc-invalid:component expect=pageSize
{
  "id": "bad-query-table",
  "type": "table",
  "layout": { "span": 12 },
  "data": { "main": "sales-query" },
  "props": {
    "pagination": { "mode": "query", "pageSize": 20 },
    "columns": [{ "field": "region", "title": "地区部" }]
  }
}
```
| 其余可选 `props` 与列属性 | 顶层 `props`：`rowNumber`、`mergeBy`、`height`、`expand`、`fit`、`variant`、`bottomFade`、`compoundCellLayout`、`rowKindField`、`actions`；列级 `columns[]`：`fixed`、`arrowRule`、`colorRule` | 趋势箭头属性名是 `arrowRule`（非 `trendArrow`），写在 `columns[]` 列对象上 |

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`table`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/table")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `defaultSort` | 否 | object { field, direction }[] |
| `rowVisibleWhen` | 否 | Condition |
| `title` | 否 | TextValue (string \| ref) |
| `subtitle` | 否 | TextValue (string \| ref) |
| `height` | 否 | integer |
| `expand` | 否 | boolean |
| `toolbar` | 否 | object { search, export } |
| `variant` | 否 | "reportCompact" \| "embedded" \| "forecastMatrix" |
| `bottomFade` | 否 | boolean |
| `compoundCellLayout` | 否 | "inline" |
| `rowNumber` | 否 | object { title, width, fixed } |
| `pinnedTop` | 否 | object { data, additionalData, followFilters } \| object { byMember, followFilters } |
| `rowKey` | 否 | string |
| `rowKindField` | 否 | string |
| `mergeBy` | 否 | string |
| `fit` | 否 | "content" \| "container" |
| `columns` | 是 | (object { pinnedTop, visibleWhen, kind, enumValues, … } \| object { visibleWhen, kind, id, title, … })[] |
| `pagination` | 否 | object { mode } \| object { mode, pageSize } |
| `rowExpansion` | 否 | object { selection, mode, data, table } |
| `actions` | 否 | ComponentAction[] |

### 高频嵌套结构

#### `props.defaultSort[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `field` | 是 | string |
| `direction` | 是 | "asc" \| "desc" |

#### `props.toolbar`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `search` | 否 | object { visibleWhen, enabledWhen, fields, placeholder } \| object { visibleWhen, enabledWhen, options, defaultValue } |
| `export` | 否 | object { visibleWhen, enabledWhen, format, rowExpansion, … } |

#### `props.rowNumber`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `width` | 否 | integer |
| `fixed` | 否 | "left" |

#### `props.pinnedTop`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `data` | 条件 | string |
| `additionalData` | 否 | string[] |
| `followFilters` | 否 | boolean |
| `byMember` | 条件 | object |

#### `props.columns[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `pinnedTop` | 否 | object { field, secondaryField, badgeField } \| object { text } \| object { sum } \| object { ratio } |
| `visibleWhen` | 否 | Condition |
| `kind` | 条件 | "field" \| "group" |
| `enumValues` | 否 | object { value, label }[] |
| `field` | 条件 | FieldBinding (string \| { field, format?, ... }) |
| `unit` | 否 | TextValue (string \| ref) |
| `secondaryField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `badgeField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `dangerValues` | 否 | string[] |
| `selection` | 否 | object { visibleWhen, enabledWhen, writes } |
| `title` | 条件 | TextValue (string \| ref) |
| `width` | 否 | integer |
| `fixed` | 否 | "left" \| "right" |
| `sortable` | 否 | boolean |
| `filterable` | 否 | object { mode, showSelectAll, showSearch, defaultValues, … } \| object { mode } |
| `link` | 否 | boolean |
| `openDetail` | 否 | object { surface, visibleWhen, enabledWhen, title, … } |
| `navigate` | 否 | object { visibleWhen, enabledWhen, href, validateTargetInputs, … } |
| … | — | 其余 9 项见对应 `schemas/components/*` 分片 |

#### `props.pagination`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `mode` | 是 | "none" \| "local" \| "query" |
| `pageSize` | 条件 | integer |

### 最小合法组件 JSON 片段

```json
{
  "id": "detail-table",
  "type": "table",
  "layout": {
    "span": 12
  },
  "data": {
    "main": "detail-list"
  },
  "props": {
    "title": "明细表",
    "columns": [
      {
        "field": "region",
        "title": "区域"
      },
      {
        "field": "amount",
        "title": "金额"
      }
    ],
    "pagination": {
      "mode": "local",
      "pageSize": 10
    }
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
