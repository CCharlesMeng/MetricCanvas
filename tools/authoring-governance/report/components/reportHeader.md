# 组件：报告页头（`reportHeader`）

- **形态限制**：仅用于 `layout: "report"`，置于首 `section`（推荐 `container: "plain"`）。
- **核心属性**：必填 `props.title`；可选 `subtitle`、`subtitleFormat`（`"semanticHtml"`）、`badge`、`asOf`、`tags`（可引用 `{ "param": "<id>" }` 展示全局参数标签）、`generatedBy`、`variant`、`decoration`。
- **筛选与导出**：`props.filterIds` **仅允许绑定顶层已声明的日期筛选器（`timeRange`/`timePoint`）**（部门/口径等维度请用顶层 `params`）；导出配 `exportButtons: [{ format: "png" }, { format: "pdf" }]` 及可选 `pdfExport` / `pngExport`（详见 `schemas/components/reportHeader`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`reportHeader`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/reportHeader")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 是 | TextValue (string \| ref) |
| `filterIds` | 否 | string[] |
| `exportButtons` | 否 | object { format, label, filename, scale }[] |
| `pdfExport` | 否 | object { label, filename } |
| `pngExport` | 否 | object { filename, scale } |
| `subtitle` | 否 | TextValue (string \| ref) |
| `subtitleFormat` | 否 | "semanticHtml" |
| `generatedBy` | 否 | TextValue (string \| ref) |
| `badge` | 否 | TextValue (string \| ref) |
| `asOf` | 否 | object { label, value } |
| `tags` | 否 | (TextValue (string \| ref))[] |
| `variant` | 否 | "projectDetail" |
| `decoration` | 否 | "shortBar" |

### 高频嵌套结构

#### `props.exportButtons[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `format` | 是 | "pdf" \| "png" |
| `label` | 否 | TextValue (string \| ref) |
| `filename` | 否 | TextValue (string \| ref) |
| `scale` | 否 | unknown |

#### `props.pdfExport`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 否 | TextValue (string \| ref) |
| `filename` | 否 | TextValue (string \| ref) |

#### `props.pngExport`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `filename` | 否 | TextValue (string \| ref) |
| `scale` | 否 | unknown |

#### `props.asOf`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | TextValue (string \| ref) |
| `value` | 是 | TextValue (string \| ref) |

### 最小合法组件 JSON 片段

```json
{
  "id": "report-top-header",
  "type": "reportHeader",
  "layout": {
    "span": 12
  },
  "props": {
    "title": "月度经营分析报告",
    "subtitle": "覆盖核心区域指标与趋势",
    "exportButtons": [
      {
        "format": "pdf"
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
