# 组件：报告明细表（`table`）

- **报告数据与分页排序**：默认消费冻结采集时点的完整快照，配 `rowKey`、数组形式 `defaultSort: [{ field, direction }]` 与 `pagination: { mode: "local", pageSize: 10 }`（可选 `title`、`subtitle`）。
- **列定义规范**：`columns: [{ field: "<id>" | { field, format }, title?: "列头" }]`（列头字段名是 `title` 而非 `label`）。
- **常用增强与可选 `props`**：`rowNumber`、`arrowRule: { mode: "sign", positive, negative }`、`fixed`、`mergeBy`、`toolbar`、`pinnedTop`、`rowExpansion`（与导出互斥）、`rowVisibleWhen`、`height`、`expand`、`fit`、`variant`、`bottomFade`、`compoundCellLayout`、`rowKindField`、`actions`（详见 `schemas/components/table`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`table`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/table")`。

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
