# 组件：排行榜卡（`rankingCard`）

- **必需配置**：`data.main` + `props.nameField` + `props.valueField`（可选标题 `title`、变化字段 `changeField` 与点击动作 `actions`）。
- **与明细表区分**：`rankingCard` 仅展示简洁条目名称、主值与变化值；需要多列明细、搜索排序或下钻时改用 `table`（看板不使用报告点评卡 `rankingDetailCard`）。
- **排序约定**：卡片按数据源已返回行序展示，排序应在查询 `order_by_field` 或上游数据阶段完成（详见 `schemas/components/rankingCard`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`rankingCard`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/rankingCard")`。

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
