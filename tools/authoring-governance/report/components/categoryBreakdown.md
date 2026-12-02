# 组件：分类明细（`categoryBreakdown`）

- **必需配置**：`data.main` + `props.categoryField` + `props.columns[]`（至少 1 列度量；可选 `title`）。
- **色点与排版**：与同源同 `categoryField` 的 `pieChart` 配对时开启 `swatches: true`；`categoryLabel` 自定义首列标题（设 `false` 可隐藏）；`variant: "compactList"` 用于高密度报告摘要（详见 `schemas/components/categoryBreakdown`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`categoryBreakdown`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/categoryBreakdown")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `variant` | 否 | "compactList" |
| `categoryField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `categoryLabel` | 否 | TextValue (string \| ref) \| false |
| `columns` | 是 | object { label, field }[] |
| `swatches` | 否 | boolean |

### 高频嵌套结构

#### `props.categoryLabel`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `param` | 否 | string |
| `format` | 否 | "text" \| "number" \| "number-0" \| "number-1" \| "number-signed" \| "number-1-signed" \| …（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared） |
| `filter` | 否 | string |
| `parts` | 否 | (string \| object { param, format } \| object { filter, format })[] |

#### `props.columns[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | TextValue (string \| ref) |
| `field` | 是 | FieldBinding (string \| { field, format?, ... }) |

### 最小合法组件 JSON 片段

```json
{
  "id": "region-breakdown",
  "type": "categoryBreakdown",
  "layout": {
    "span": 6
  },
  "data": {
    "main": "region-summary"
  },
  "props": {
    "title": "分类明细",
    "categoryField": "region",
    "columns": [
      {
        "field": "amount",
        "label": "金额"
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
