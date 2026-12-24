# 组件：指标卡（`metricCard`）

- **正交两态（必显式写 `variant`）**：
  - **`primaryDetail`（默认首选）**：单主指标 `rows` 恰好 1 行 + 纵排 `changes` + 可选多行 `secondaryRows` + 可选右侧 `progress` 进度环（达成率统一用此形态，同排有无同环比自动等高）。
  - **`compactStack`**：紧凑单值或多主指标纵排；单源多对象 `match` 限 `2~4` 个已知对象（`> 4` 改 `barChart`/`table`）。
- **`changes` vs `secondaryRows` 与拆卡红线**：同比/环比/较目标等变化项放 `rows[].changes[]`（无同环比直接省略，**禁拆独立裸变化卡**）；同卡附属指标放 `secondaryRows[]`（不用即省，禁空数组）。
- **着色、箭头与条件显隐**：主值 `rows[].colorRule`，变化项 `changes[].colorRule` / `tone`，条件显隐 `rows[].changes[].visibleWhen`；`showTrendArrows: true` 仅对绝对变化显示箭头。
- **指标定义气泡**：优先结果字段 `metricCode` + 行级 `showDefinition: true`；旧 `tipCode` 与 `showDefinition: true` 互斥（非 `definitionTip`）。
- **多槽、进度环与格式**：支持 `data.compare` / `data.target` 与 `props.progress: { valueField, label?, ringPercent? }`（环裁 0–100%，文字留真实值）；数值格式走 `defaultFormat` 或 `valueField.format`。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`metricCard`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/metricCard")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `tipCode` | 否 | string |
| `definition` | 否 | TextValue (string \| ref) |
| `variant` | 否 | "primaryDetail" \| "compactStack" |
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
| `definition` | 否 | TextValue (string \| ref) |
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
| `definition` | 否 | TextValue (string \| ref) |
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
    "variant": "primaryDetail",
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
