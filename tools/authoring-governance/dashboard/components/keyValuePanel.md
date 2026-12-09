# 组件：键值面板（`keyValuePanel`）

- **必需配置**：`data.main` + `props.items[]`（至少 1 项，每项含 `label` 与 `field`）。
- **列数与形态**：`columns` 支持 `1 | 2 | 3 | 4 | 6` 列网格；`variant` 支持 `counterStrip`、`detailSummary`、`detailNormMatrix`。
- **单位与格式**：单项可覆盖 `unit` 或 `field: { field, format }`；`titleIcon: "reward"` 可选标题图标。
- **单行语义**：面板默认读取 `data.main` 首行记录展示关键属性；多行维度分布改用 `categoryBreakdown` 或 `table`。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`keyValuePanel`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/keyValuePanel")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `titleIcon` | 否 | "reward" |
| `variant` | 否 | "counterStrip" \| "detailSummary" \| "detailNormMatrix" |
| `columns` | 否 | 1 \| 2 \| 3 \| 4 \| 6 |
| `items` | 是 | object { label, field, unit, icon }[] |

### 高频嵌套结构

#### `props.items[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | TextValue (string \| ref) |
| `field` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `unit` | 否 | TextValue (string \| ref) |
| `icon` | 否 | "goldMedal" \| "silverMedal" \| "redCard" \| "yellowCard" |

### 最小合法组件 JSON 片段

```json
{
  "id": "profile-kv",
  "type": "keyValuePanel",
  "layout": {
    "span": 6
  },
  "data": {
    "main": "project-profile"
  },
  "props": {
    "title": "基础档案",
    "items": [
      {
        "label": "项目名称",
        "field": "project_name"
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
