# 组件：独立筛选组（`filterGroup`）

- **必需配置**：无 `data` 槽；`props.filterId` 必须在顶层 `filters[]` 中已声明，且页面至少有一个查询数据源通过 `filterBindings` 或查询模式消费该筛选器。
- **呈现方式**：
  - `display: "buttons"`（或省略）：在 `props.options` 显式列出按钮候选项 `[{ label, value }]`（如中国区 `"国内"` / 海外 `"海外"`）；对应顶层 `filters[]` 项必须是**独立非层级维度筛选器**（仅声明 `id` / `type: "dimension"` / `dimension` / `label` / `default: ["<首选项>"]`）。
  - `display: "select"`：支持内联 `props.options`（如卡内右侧口径下拉 `商务`/`合同` 驱动 `source.query.queryModes`）或绑定顶层 `candidates`；**币种切换（CNY/USD）严禁使用 `display: "select"`**（必须用 `"buttons"` 或省略，否则 `page.lint` 报 `CURRENCY_FILTER_DROPDOWN_FORBIDDEN`）。
  - `align: "left"|"right"` 控制对齐；在 `compositeCard(variant:"metricGrid")` 中常左置 `span:6` `align:"left"` 按钮组 + 右置 `span:6` `display:"select"` `align:"right"` 下拉组，下方放 `span:12` `barChart`。
- **4 条硬约束（高频踩坑）**：
  1. **顶层筛选器禁用字段全集**（固定 `options` 模式下，顶层 `filters[]` 该项严禁包含以下任一键）：`hierarchy`、`dependsOn`、`candidateContext`、`clearOnChangeOf`、`options`、`selection`、`initialParam`、`candidateWindow`、`candidates`。
  2. **一筛选器仅一组 & 禁止丢给页头**：同一个 `filterId` 整页只能声明**一个** `filterGroup`；多张图各有独立切换时，每张图必须声明独立 `filterId`（如 `chart1-site`/`chart2-site`），且**严禁**把这些无 `options` 的卡内筛选器塞入 `iocHeader.props.filterIds`（否则会被运行时可信门禁标 `BLOCKED` 导致 0 DQE 请求，`page.validate` 硬报 `UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES`）。
  3. **与页头互斥**：已由 `filterGroup` 承载的 `filterId` 禁止再放入 `iocHeader.props.filterIds`。
  4. **初值必须命中候选项**：顶层 `default` 必须为长度为 1 的数组，且值在 `props.options[].value` 中。若某静态选项需要代表“不限/全部”且直接下推 DQE，请在顶层 `selection.allBehavior` 使用 `"unrestricted"` 而非把字面量 `"全部"` 传给 DQE。
- **正例（配合独立筛选器 `site-scope`）**：

```json mc-valid:component
{
  "id": "site-switch",
  "type": "filterGroup",
  "layout": { "span": 6 },
  "props": {
    "filterId": "site-scope",
    "display": "buttons",
    "align": "left",
    "options": [
      { "label": "国内", "value": "国内" },
      { "label": "海外", "value": "海外" }
    ]
  }
}
```

- **反例（顶层筛选器误带 `options` 与 `selection`，被 `filterGroup` 校验拒绝）**：

```json mc-invalid:page expect=冲突字段
{
  "schemaVersion": "6.144",
  "id": "bad-filter-group-demo",
  "layout": "dashboard",
  "filters": [
    {
      "id": "site-scope",
      "type": "dimension",
      "dimension": "site_scope",
      "label": "区域范围",
      "selection": { "mode": "single" },
      "options": [{ "label": "国内", "value": "国内" }],
      "default": ["国内"]
    }
  ],
  "dataSources": {
    "sales": {
      "fields": { "region": { "type": "string", "role": "dimension", "queryField": "地区部" } },
      "source": {
        "type": "query",
        "query": {
          "language": "dqe",
          "filterBindings": { "site-scope": { "target": "dimension", "queryField": "站点" } },
          "body": { "dsl_list": [{ "output_dims": ["地区部"], "output_metrics": [], "filter": { "dims": [], "metrics": [] }, "order": {} }] }
        }
      }
    }
  },
  "sections": [
    {
      "id": "main",
      "components": [
        {
          "id": "site-switch",
          "type": "filterGroup",
          "layout": { "span": 6 },
          "props": { "filterId": "site-scope", "display": "buttons", "options": [{ "label": "国内", "value": "国内" }] }
        }
      ]
    }
  ]
}
```

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`filterGroup`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/filterGroup")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `filterId` | 是 | string |
| `display` | 否 | "buttons" \| "select" |
| `align` | 否 | "left" \| "right" |
| `options` | 否 | object { label, value }[] |

### 高频嵌套结构

#### `props.options[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | string |
| `value` | 是 | string |

### 最小合法组件 JSON 片段

```json
{
  "id": "region-switch",
  "type": "filterGroup",
  "layout": {
    "span": 6
  },
  "props": {
    "filterId": "region-filter",
    "display": "buttons",
    "options": [
      {
        "label": "中国区",
        "value": "cn"
      },
      {
        "label": "海外",
        "value": "intl"
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
