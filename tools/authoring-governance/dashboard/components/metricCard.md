# 组件：指标卡（`metricCard`）

- **正交三态与行数运行前提（必显式写 `variant`）**：
  - `primaryDetail`（默认首选）：**严格 `rows.length === 1`**（禁把多主指标塞进 `rows`，否则报 `METRIC_CARD_PRIMARY_DETAIL_ROWS_COUNT`），纵排 `changes` + 可选多行 `secondaryRows` / 右侧 `progress` 进度环，同排有无同环比自动等高；
  - `compactStrip`：同卡 2/3/4 指标横排等分 + 内部虚线分割 + `rows[].context` / 胶囊变化项，同排等高；
  - `compactStack`：多主指标纵排（`rows >= 1`）或配 `layout.before` 等式连接。
- **`changes` vs `secondaryRows`**：同比/环比放 `rows[].changes[]`（无同环比直接省略，禁拆裸变化卡）；同卡附属业务指标放 `secondaryRows[]`（不用即省，禁空数组）。
- **着色、箭头与显隐**：主值 `rows[].colorRule`，变化项 `changes[].colorRule`/`tone`，条件显隐 `rows[].changes[].visibleWhen`；`showTrendArrows: true` 仅作用于绝对变化。
- **定义气泡**：动态拉取用 `metricCode`+`showDefinition: true`（旧 `tipCode` 需非空 `title` 或单行主指标）；静态说明直接在行上写 `rows[].definition`/`secondaryRows[].definition` 或卡片级 `props.definition`（不依赖外部服务）；同卡卡片级与行级互斥、同行 `definition` 与 `showDefinition: true` 互斥（非 `definitionTip`）。
- **多槽、进度环与联动**：达成率用 `progress`（环裁 0–100%，字留真实值）；支持 `data.compare`/`data.target`、`actions`+`rows[].link: true`（与同行 `action` 互斥）及 `rows[].action`/`changes[].action`（`selectTab`/`filterTable`/`scrollTo`，组件与分区 ID 勿同名）；格式走 `defaultFormat` 或 `valueField.format`。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`metricCard`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/metricCard")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `tipCode` | 否 | string |
| `definition` | 否 | TextValue (string \| ref) |
| `variant` | 否 | "primaryDetail" \| "compactStrip" \| "compactStack" |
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
