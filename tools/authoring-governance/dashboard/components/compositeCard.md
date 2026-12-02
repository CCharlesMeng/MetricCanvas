# 组件：组合卡（`compositeCard`）

- **必需配置**：无自身 `data` 槽；`props.components[]`（子组件沿用 12 列自动流网格）。
- **层次边界**：组合卡是**组件级容器**，可与其他组件在同一分区横向并排；分区级 `container: "card"` 只能纵向堆叠，二者不可混用。
- **外观与内嵌筛选**：`variant: "compact"` 启用紧凑卡面；`filterLayout` 控制卡内 `filterGroup` 排布；`dividers` 控制子组件分隔线；`titleIcon` 可选内置符号图标。
- **嵌套禁忌**：不要在 `compositeCard` 内放 `iocHeader` 或重复嵌套多余外框。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`compositeCard`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/compositeCard")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `titleIcon` | 否 | "opportunity" \| "tieredManagement" \| "review" |
| `variant` | 否 | "compact" \| "projectNorms" \| "metricGrid" |
| `filterLayout` | 否 | "toolbar" |
| `dividers` | 否 | boolean |
| `components` | 是 | (object { id, type, layout, visibleWhen, … } \| object { id, visibleWhen, type, layout, … })[] |

### 高频嵌套结构

#### `props.components[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `id` | 是 | string |
| `type` | 是 | "filterGroup" \| "barChart" \| "lineChart" \| "mapChart" \| "metricCard" \| "pieChart" \| "gauge" \| "keyValuePanel" \| "categoryBreakdown" |
| `layout` | 是 | object { span, connectPrevious, layer } \| object { span, connectPrevious, layer, before } |
| `visibleWhen` | 否 | Condition |
| `props` | 是 | object { filterId, display, align, options } \| object { title, emptyBehavior, echartsOption, variant, … } \| object { title, emptyBehavior, echartsOption, xField, … } \| object { valueField, value, title, emptyBehavior, … } \| object { valueField, value, format, unit, … } \| object { title, tipCode, variant, secondaryTitle, … } \| object { valueField, value, sort, categoryOrder, … } \| object { valueField, value, format, unit, … } \| object { valueField, value, title, variant, … } \| object { valueField, value, format, unit, … } \| object { title, titleIcon, variant, columns, … } \| object { title, variant, categoryField, categoryLabel, … } |
| `data` | 条件 | object { main } \| object { main, compare, target } |

### 最小合法组件 JSON 片段

```json
{
  "id": "kpi-group-card",
  "type": "compositeCard",
  "layout": {
    "span": 12
  },
  "props": {
    "title": "指标组合卡",
    "components": [
      {
        "id": "inner-kpi",
        "type": "metricCard",
        "layout": {
          "span": 6
        },
        "data": {
          "main": "kpi-summary"
        },
        "props": {
          "title": "签约额",
          "rows": [
            {
              "label": "本期签约额",
              "valueField": "amount"
            }
          ]
        }
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
