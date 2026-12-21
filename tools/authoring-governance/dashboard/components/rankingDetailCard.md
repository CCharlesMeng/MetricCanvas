# 组件：明细排行榜卡（`rankingDetailCard`）

- **必需配置**：`data.main` + `props.nameField` + `props.valueField`（可选卡片标题 `title`；如需行点击动作请改用 `rankingCard`）。
- **丰富字段**：支持 `changeField`、`badgeFields`（最多 2 个）、`descriptionField`、`semanticDescriptionField`（受控语义 HTML）及 `details`（绑定 `recordList` 嵌套明细字段）。
- **外观参数**：`variant: "report"` 用于报告排版风格；`metricLabel` 标注主指标名；`tone: "positive"|"negative"|"neutral"` 控制语义色调（详见 `schemas/components/rankingDetailCard`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`rankingDetailCard`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/rankingDetailCard")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `variant` | 否 | "report" |
| `metricLabel` | 否 | TextValue (string \| ref) |
| `tone` | 否 | "positive" \| "negative" \| "neutral" |
| `nameField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `valueField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `changeField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `badgeFields` | 否 | (FieldBinding (string \| { field, format?, ... }))[] |
| `descriptionField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `semanticDescriptionField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `details` | 否 | object { field, titleField, valueField, descriptionField, … } |

### 高频嵌套结构

#### `props.details`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `field` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `titleField` | 是 | string |
| `valueField` | 否 | object { field, format } |
| `descriptionField` | 否 | string |
| `defaultExpanded` | 否 | boolean |

### 最小合法组件 JSON 片段

```json
{
  "id": "top-detail-ranking",
  "type": "rankingDetailCard",
  "layout": {
    "span": 6
  },
  "data": {
    "main": "region-summary"
  },
  "props": {
    "title": "排行点评",
    "nameField": "region",
    "valueField": "amount"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
