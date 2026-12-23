# 组件：按钮（`button`）

- **必需配置**：无 `data` 槽；`props.label`（非空文本取值）+ `props.action`（单一点击动作）。
- **支持的动作**：
  - `writeFilter`：写入指定页面筛选器（配常量 `value`，无数据行上下文不可用 `field`）。
  - `navigate`：跨页导航（`href` + 可选 `query` 参数来源 `param`/`filter`/`literal`）。
  - `openDetail`：打开页内 `detailViews` 弹窗/抽屉（`surface: "modal"|"drawer"` + `view`）。
  - **边界**：`button` 仅支持上述 3 种动作；页内切 Tab（`selectTab`）、筛表（`filterTable`）与滚动定位（`scrollTo`）仅挂在 `metricCard` 行/变化项动作，整页视角切换由根级 `sectionGroups` 承载。
- **权限与显隐**：可在组件级或动作级声明 `visibleWhen` / `enabledWhen`，引用已声明筛选器或权限事实。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`button`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/button")`。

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
