# 组件：指标卡（`metricCard`）

- **默认形态**：`variant: "primaryDetail"`，可选 `title` 与 `secondaryTitle`；`rows` 放主指标，次级同比/环比放 `secondaryRows`；双栏排布用 `panelLayout`。
- **达成进度条/环**：`progress: { valueField, label?, ringPercent? }`（`ringPercent` 范围 `0–100`）。
- **行级变化与页签联动**：行内 `changes` 跟随主指标着色；趋势箭头开 `showTrendArrows`；行级点击写 `rows[].action`（支持 `selectTab: { componentId, tabId }` 切页签与 `filterTable: { componentId, field, values }` 同步目标表格表头筛选，二者可组合），整卡级动作写 `props.actions`。
- **指标定义气泡**：卡级使用 `tipCode`（配 `progress` 或多元素时须同时提供非空 `props.title`；不要写成 `definitionTip`）。
- **子属性完整字典**：按需查 `schemas/components/metricCard`。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`metricCard`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/metricCard")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `tipCode` | 否 | string |
| `variant` | 否 | "summary" \| "activityProgress" \| "compactSummary" \| "dualSummary" \| "compactStrip" \| "compactStack" \| "primaryDetail" |
| `secondaryTitle` | 否 | TextValue (string \| ref) |
| `rows` | 是 | object { label, context, valueField, showDefinition, … }[] |
| `secondaryRows` | 否 | object { label, context, valueField, showDefinition, … }[] |
| `panelLayout` | 否 | "stacked" \| "twoColumn" |
| `showTrendArrows` | 否 | boolean |
| `progress` | 否 | object { valueField, label, ringPercent } |
| `actions` | 否 | ComponentAction[] |

### 高频嵌套结构

#### `props.rows[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | TextValue (string \| ref) |
| `context` | 否 | TextValue (string \| ref) |
| `valueField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `showDefinition` | 否 | boolean |
| `link` | 否 | boolean |
| `action` | 否 | object { on, selectTab } \| object { on, filterTable, selectTab } |
| `unit` | 否 | TextValue (string \| ref) |
| `changes` | 否 | object { label, field, unit, tone, … }[] |
| `colorRule` | 否 | object { mode, color } \| object { mode, positive, negative } |

#### `props.secondaryRows[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | TextValue (string \| ref) |
| `context` | 否 | TextValue (string \| ref) |
| `valueField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `showDefinition` | 否 | boolean |
| `link` | 否 | boolean |
| `action` | 否 | object { on, selectTab } \| object { on, filterTable, selectTab } |
| `unit` | 否 | TextValue (string \| ref) |
| `changes` | 否 | object { label, field, unit, tone, … }[] |

#### `props.progress`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `valueField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `label` | 否 | TextValue (string \| ref) |
| `ringPercent` | 否 | number |

### 最小合法组件 JSON 片段

```json
{
  "id": "kpi-card",
  "type": "metricCard",
  "layout": {
    "span": 4
  },
  "data": {
    "main": "kpi-summary"
  },
  "props": {
    "title": "核心指标",
    "rows": [
      {
        "label": "签约额",
        "valueField": "amount"
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
