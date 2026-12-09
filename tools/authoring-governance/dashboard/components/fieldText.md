# 组件：字段文本（`fieldText`）

- **必需配置**：`data.main` + `props.field`（指向结果字段契约中的文本或语义 HTML 字段；可选标题 `title`）。
- **展示形态（`variant`）**：`plain`、`quote`、`narrativeShort`、`narrativeMeeting`、`narrativeRisk`、`narrativeProgress`。
- **与 `text` 的区别**：`fieldText` 动态消费数据源字段；静态口径文案或仅引用参数/筛选值的文本使用 `text`（详见 `schemas/components/fieldText`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`fieldText`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/fieldText")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `field` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `variant` | 否 | "plain" \| "quote" \| "narrativeShort" \| "narrativeMeeting" \| "narrativeRisk" \| "narrativeProgress" |

### 最小合法组件 JSON 片段

```json
{
  "id": "narrative-text",
  "type": "fieldText",
  "layout": {
    "span": 12
  },
  "data": {
    "main": "project-profile"
  },
  "props": {
    "title": "项目说明",
    "field": "summary"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
