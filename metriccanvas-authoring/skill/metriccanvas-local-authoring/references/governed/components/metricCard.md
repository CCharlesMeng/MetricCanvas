# 组件：指标卡（`metricCard`）

- **形态（显式写 `variant`）**：主力 `primaryDetail`（首选：单行 `rows`+`changes`+可选 `secondaryRows`/`progress`）、`compactStack`（多主指标或配 `layout.before` 等式）、`compactStrip`（双指标+`rows[].context`）。专用 `compactSummary`/`dualSummary`（配 `panelLayout`，`match` 限 `2~4`；`> 4` 改图表/表格）、`activityProgress`；`summary`/省略仅兼容存量。
- **`changes` vs `secondaryRows`**：同比/环比放 `rows[].changes[]`（禁拆裸变化卡）；附属指标放 `secondaryRows[]`（不用即省，禁空数组）。
- **着色、箭头与显隐**：主值 `rows[].colorRule`，变化项 `changes[].colorRule`/`tone`，条件显隐 `rows[].changes[].visibleWhen`；`showTrendArrows: true` 仅作用于绝对变化。
- **定义气泡**：优先 `metricCode`+`showDefinition: true`；旧 `tipCode` 需非空 `title` 或单行主指标，与 `showDefinition: true` 互斥（非 `definitionTip`）。
- **多槽、进度环与联动**：支持 `data.compare`/`data.target`、`progress`（环裁 0–100%，字留真实值）、`actions`+`rows[].link: true`（与同行 `action` 互斥）及 `rows[].action`/`changes[].action`（`selectTab`/`filterTable`/`scrollTo`，组件与分区 ID 勿同名）；格式走 `defaultFormat` 或 `valueField.format`。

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
| `action` | 否 | object { on, selectTab, scrollTo } \| object { on, filterTable, selectTab, scrollTo } \| object { on, scrollTo } |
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
| `action` | 否 | object { on, selectTab, scrollTo } \| object { on, filterTable, selectTab, scrollTo } \| object { on, scrollTo } |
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
