# 组件：仪表盘（`gauge`）

- **必需配置**：`props.valueField`（配套 `data.main`）或静态常量 `props.value`（二者互斥；可选卡片标题 `title`）。
- **刻度与标签**：`min` / `max` 定义表盘量程（默认 0–100）；`unit` 与 `label` 定义表盘单位和中心说明；`variant: "mini"` 用于紧凑指标格。
- **常量分支与交互**：常量 `value` 分支支持 `format`、`currency`、`missingText` 与 `emptyBehavior: "showConstants"`；支持 `actions` 点击交互（详见 `schemas/components/gauge`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`gauge`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/gauge")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `valueField` | 条件 | FieldBinding (string \| { field, format?, ... }) |
| `title` | 否 | TextValue (string \| ref) |
| `variant` | 否 | "mini" |
| `emptyBehavior` | 否 | "default" \| "showConstants" |
| `min` | 否 | number |
| `max` | 否 | number |
| `unit` | 否 | TextValue (string \| ref) |
| `label` | 否 | TextValue (string \| ref) |
| `actions` | 否 | ComponentAction[] |
| `value` | 条件 | number \| null |
| `format` | 否 | "text" \| "number" \| "number-0" \| "number-1" \| "number-signed" \| "number-1-signed" \| …（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared） |
| `currency` | 否 | "CNY" \| "USD" |
| `missingText` | 否 | string |

### 最小合法组件 JSON 片段

```json
{
  "id": "target-gauge",
  "type": "gauge",
  "layout": {
    "span": 4
  },
  "data": {
    "main": "kpi-summary"
  },
  "props": {
    "title": "目标达成率",
    "valueField": "achievement_rate"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
