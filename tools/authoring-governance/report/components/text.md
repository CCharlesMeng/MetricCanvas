# 组件：静态文本（`text`）

- **必需配置**：无 `data` 槽；`props.body` 或 `props.parts`（分段组合文本取值）。
- **受控语义 HTML**：`bodyFormat: "semanticHtml"` 时仅允许白名单标签与语义类（如 `detail-title`、`tone-positive`、`tone-negative`），禁止内联样式或任意 HTML；含数值高亮时使用无属性 `<data>` 标签。
- **与 `aiSummary` 分工**：普通说明/口径注释用 `text`；报告页面级或模块级 AI 摘要（无论静态预生成正文或动态生成）优先使用 `aiSummary`（模块内配 `variant: "reportInline"`，无图标、与页面级渲染一致）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`text`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/text")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `body` | 否 | TextValue (string \| ref) |
| `parts` | 否 | object { id, text, visibleWhen }[] |
| `bodyFormat` | 否 | "semanticHtml" |
| `variant` | 否 | "plain" \| "heading" \| "insight" \| "reportInline" \| "riskNotice" |
| `maxWidth` | 否 | integer |
| `links` | 否 | object { visibleWhen, enabledWhen, href, validateTargetInputs, … }[] |

### 高频嵌套结构

#### `props.parts[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `id` | 是 | string |
| `text` | 是 | TextValue (string \| ref) |
| `visibleWhen` | 否 | Condition |

#### `props.links[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `visibleWhen` | 否 | Condition |
| `enabledWhen` | 否 | Condition |
| `href` | 是 | string |
| `validateTargetInputs` | 否 | true |
| `query` | 否 | object |
| `label` | 是 | TextValue (string \| ref) |

### 最小合法组件 JSON 片段

```json
{
  "id": "note-text",
  "type": "text",
  "layout": {
    "span": 12
  },
  "props": {
    "body": "统计口径说明文本。"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
