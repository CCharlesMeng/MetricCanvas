# 组件：报告分析摘要（`aiSummary`）

- **形态限制**：仅用于 `layout: "report"`，通常置于报告总览或章节顶部（可选标题 `title` 与内联样式 `variant: "reportInline"`）。
- **两种正文模式**：
  - 静态/预生成正文：`props.body` 提供受控 HTML 摘要（优先展示），同时建议声明 `relatedDataSources` 或 `relatedSections` 标明数据来源。
  - 受控生成模式：声明 `promptTemplate` + `relatedSections` 或 `relatedDataSources`（或 `scope: "container"`），引用目标必须是本页真实存在的章节 ID 或数据源 ID（详见 `schemas/components/aiSummary`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`aiSummary`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/aiSummary")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `variant` | 否 | "reportInline" |
| `body` | 否 | string |
| `promptTemplate` | 否 | string |
| `scope` | 否 | "container" |
| `relatedDataSources` | 否 | string[] |
| `relatedSections` | 否 | string[] |

### 最小合法组件 JSON 片段

```json
{
  "id": "exec-summary",
  "type": "aiSummary",
  "layout": {
    "span": 12
  },
  "props": {
    "title": "核心结论摘要",
    "body": "<p>本期核心指标保持稳健增长。</p>"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
