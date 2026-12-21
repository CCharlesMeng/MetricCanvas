# 组件：表格（`table`）

> 职责边界：说明 `table` 选型克制、四态与 `props`；完整字典查 `schemas/components/table`。
> **克制与四态**：1 行改 `metricCard`/`gauge`/`keyValuePanel`；2~3 类对比/排行优先图/卡（动态台账偶然 1~3 行可留 `table`）；流水走势选图/卡，逐笔流水用 `table`；主表省 `variant`，内嵌 `embedded`，预测矩阵 `forecastMatrix`。

| 能力 | 正确配置 | 常见禁忌 |
| :--- | :--- | :--- |
| 列定义与标题 | `columns:[{field:"<id>"\|{field,format},title?}]`；下钻列须同时配 `link:true`+`navigate`/`openDetail`（与 `selection` 互斥）；多槽/行展开/下钻表需唯一业务键 `rowKey` | 列头是 `title`（非 `label`）；格式放 `field` 内；漏写 `link:true` 报 `TABLE_COLUMN_ACTION_CONFLICT` |
| 后端 vs 本地分页 | 后端 `mode:"query"`+`ordering`；本地 `mode:"local",pageSize`+`defaultSort:[{field,direction}]` 或 `[{field,order:"region-dept"}]`（`6.150` 命名序） | `defaultSort` 须数组且后端分页禁写；`sortable` 须在 `sortableFields` 且 `canSelectPage:true` |
| 搜索与导出 | `toolbar.search.fields` 或 `options`+`defaultValue`；`toolbar.export:{format:"xlsx",filename}` | 仅填 `queryField` 字段；多字段 OR 依赖网关 `encodeSearch` |
| 筛选与显隐 | `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}`；列 `visibleWhen`；行 `rowVisibleWhen`；页头地区部/代表处白名单过滤配 `dataSource.rowFilter:[{field,in:"region-dept"|"rep-office"}]`（`6.151`，见 `specs/data-sources.md`） | `showSearch`（非 `searchable`）；白名单过滤勿误用 `rowVisibleWhen` |
| 置顶与展开 | 单槽 `pinnedTop:{data,followFilters?}`；`pagedUnion` 用 `byMember`+`sum`/`ratio`/`text`；`rowExpansion` 配 `rowKey` | 禁前端凑数求和；`byMember` 覆盖全成员；仅带 `rowExpansion.selection` 的查询子表支持父子 Excel 导出，须显式设置 `toolbar.export.rowExpansion:{scope:"all",parentFields:[...]}`，列出非空、去重、当前可见的父表关联字段 |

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
| `defaultSort` | 否 | (object { field, direction } \| object { field, order, direction })[] |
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
| `direction` | 条件 | "asc" \| "desc" |
| `order` | 条件 | string |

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
