# 组件：排行榜卡（`rankingCard`）

- **必需配置**：`data.main` + `props.nameField` + `props.valueField`（可选 `title`、`changeField` 与 `actions`）。
- **定位区分**：用于简洁名称 + 主值 + 变化排行；需点评说明、徽章或子明细时改用 `rankingDetailCard`（详见 `schemas/components/rankingCard`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`rankingCard`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/rankingCard")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `nameField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `valueField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `changeField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `actions` | 否 | ComponentAction[] |

### 最小合法组件 JSON 片段

```json
{
  "id": "top-ranking",
  "type": "rankingCard",
  "layout": {
    "span": 4
  },
  "data": {
    "main": "region-summary"
  },
  "props": {
    "title": "Top 排行",
    "nameField": "region",
    "valueField": "amount"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
