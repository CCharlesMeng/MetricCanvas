# 组件：页签容器（`tabContainer`）

- **必需配置**：无自身 `data` 槽；`props.tabs[]`（每项含唯一 `id`、`label` 与 `components[]`；可选容器标题 `title`）。
- **默认页签与 URL 初始态**：`defaultTab` 必须匹配 `tabs[].id` 之一；`initialTabUrlParam` 支持通过 URL 参数指定初始激活页签。
- **布局与容器铁律**：外层 `section` **一律使用 `container: "plain"`**（`tabContainer` 自带页签白卡底，严禁外层再套 `container: "card"` 形成双层套卡）；`contentLayout` 控制页签内堆叠排布；`variant: "compact"` 启用紧凑页签栏。
- **联动注意**：外部 `metricCard` 的 `rows[].action` / `changes[].action` 可通过 `selectTab: { componentId, tabId }` 切换本容器激活页签（`button` 不支持 `selectTab`；详见 `schemas/components/tabContainer`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`tabContainer`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/tabContainer")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `contentLayout` | 否 | "grid" |
| `variant` | 否 | "compact" \| "analysisStack" |
| `defaultTab` | 否 | string |
| `initialTabUrlParam` | 否 | string |
| `tabs` | 是 | object { id, visibleWhen, label, components }[] |

### 高频嵌套结构

#### `props.tabs[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `id` | 是 | string |
| `visibleWhen` | 否 | Condition |
| `label` | 是 | TextValue (string \| ref) |
| `components` | 是 | (object { id, type, layout, visibleWhen, … } \| object { id, visibleWhen, type, layout, … })[] |

### 最小合法组件 JSON 片段

```json
{
  "id": "detail-tabs",
  "type": "tabContainer",
  "layout": {
    "span": 12
  },
  "props": {
    "title": "专题明细",
    "tabs": [
      {
        "id": "tab-overview",
        "label": "概览",
        "components": [
          {
            "id": "tab-note",
            "type": "text",
            "layout": {
              "span": 12
            },
            "props": {
              "body": "页签内容区"
            }
          }
        ]
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
