# 组件：报告分析摘要（`aiSummary`）

- **形态限制**：仅用于 `layout: "report"`（不声明 `data` 槽，也不声明 `mode` 字段）。
- **页面级 vs 模块级（Section / 组合卡 / Tab）视觉变体**：
  - **页面级总览**：省略 `props.variant`，默认渲染三层蓝紫渐变大卡（`ReportSummary`），放在页头之后的独立纯摘要分区（`container: "plain"`），且必须排在所有业务正文分区之前。
  - **模块级摘要**：声明 **`"variant": "reportInline"`**（唯一允许常量），无图标、复用与页面级一致的内容区渲染逻辑（浅紫描边圆角框、保留受控语义 HTML 段落/红绿配色与换行）；声明 `props.title` 时展示独立块级标题行。
- **位置与列宽硬约束**：
  - 模块内 `aiSummary` 必须连续排在所属 `section`、`compositeCard` 或 `tab` 的 `components` **最前（index 0，区域标题之后）**。
  - `layout.span` 必须占满所属区域全部列轨（组合卡/Tab/默认分区均为 `12`），且不能声明铺底层 `layer`。
- **两种正文模式（由 `body` 是否非空自动决定）**：
  - **静态/预生成正文**：提供非空 `props.body`（受控语义 HTML `<p>`/`<strong>`/`<span class="tone-positive|tone-negative">` 或纯文本），直接展示、不调用 AI，无需声明 `promptTemplate` 或范围字段。
  - **受控动态生成**：省略 `props.body`（或为空），必须声明非空 `props.promptTemplate` + **以下三种范围声明严格三选一（彼此互斥，禁止同时声明）**：
    1. **`"scope": "container"`**（唯一允许常量，模块内首选）：自动汇总直接所属 `section` / `compositeCard` / 活动 Tab 内可见组件引用的非明细数据源；**严禁**同时写 `relatedSections` 或 `relatedDataSources`。
    2. **`"relatedSections": ["<sectionId>"]`**：收集指定内容分区 ID 内可见组件引用的数据源。
    3. **`"relatedDataSources": ["<dataSourceId>"]`**：显式指定页面数据源 ID 数组（须在顶层 `dataSources` 中真实存在且无重复）。

## 最小合法片段

模块内动态摘要（推荐）：
```json
{
  "id": "region-section-ai",
  "type": "aiSummary",
  "layout": { "span": 12 },
  "props": {
    "title": "区域小结",
    "variant": "reportInline",
    "promptTemplate": "仅根据本区域数据概括变化趋势与重点关注项。",
    "scope": "container"
  }
}
```

模块内静态语义 HTML 摘要：
```json
{
  "id": "trend-section-ai",
  "type": "aiSummary",
  "layout": { "span": 12 },
  "props": {
    "title": "趋势结论",
    "variant": "reportInline",
    "body": "<p><strong>• 整体趋势：</strong>本月收入环比 <span class=\"tone-positive\">+12.2%</span>。</p><p><strong>• 风险关注：</strong>华北区域环比 <span class=\"tone-negative\">-1.8%</span>，需排查长尾项目。</p>"
  }
}
```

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
