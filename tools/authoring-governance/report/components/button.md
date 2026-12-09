# 组件：按钮（`button`）

- **必需配置**：无 `data` 槽；`props.label`（非空文本取值）+ `props.action`（点击动作）。
- **报告常用动作**：`navigate`（携带 `href` 与可选 `query` 跳转到完整报表或关联页面）或 `writeFilter`（切换已声明的报告筛选器）。
- **约束**：报告 Profile 已裁剪 `detailViews` 与 `sectionGroups`，不在报告按钮中使用对应目标动作。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`button`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/button")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | TextValue (string \| ref) |
| `action` | 是 | ComponentAction |

### 最小合法组件 JSON 片段

```json
{
  "id": "go-detail",
  "type": "button",
  "layout": {
    "span": 3
  },
  "props": {
    "label": "查看明细",
    "action": {
      "on": "click",
      "navigate": {
        "href": "/pages/detail"
      }
    }
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
