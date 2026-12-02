# 组件：IOC 页头（`iocHeader`）

- **唯一规范位置**：放在首 `section` 的首组件（`type: "iocHeader"`），业务属性全部写入 `props`（`identity`、`filterIds`、`filterRows`、`components`、`presentation`、`back`、`readOnly`、`note`）。
- **身份与标题区（`identity`）**：支持 `title`（非空文本取值）、`titleNavigate`（标题下钻 `{ href, query?, visibleWhen?, enabledWhen?, validateTargetInputs? }`）、`code`（`{ label, value }`）、`description`、`tags[]` 与 `facts[]`。
- **筛选承载（`filterIds` / `filterRows`）**：单行筛选用 `props.filterIds`（非空唯一 ID 数组），多行分组筛选用 `props.filterRows`（`[{ title?, filterIds }]`）；其中所有筛选器 ID 必须在顶层 `filters[]` 中已声明。
- **返回、只读与口径备注**：下钻目标页配 `props.back: "auto"`，禁止返回时配 `props.back: false`（布尔值，**禁止**写成 `"none"`）；`props.readOnly` 为布尔开关；`props.note` 为非空字符串口径/状态说明。
- **辅助组件与布局外观**：`props.components[]` 承载页头内受控筛选控件（`type: "filterControl"` 或 `"regionFilter"`）；`props.presentation` 控制 `density`（`"normal"` | `"compact"`）、`collapse`（`"none"` | `"firstRow"` | `"overflow"`）与 `layout`（`"stacked"` | `"inline"`）。
- **严禁旧写法**：禁止使用已废弃的根级 `iocHeader` 或 `dashboardToolbar`。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`iocHeader`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/iocHeader")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `identity` | 否 | object { title, titleNavigate, code, description, … } |
| `back` | 否 | boolean \| "auto" |
| `readOnly` | 否 | boolean |
| `note` | 否 | string |
| `filterIds` | 否 | string[] |
| `components` | 否 | object { id, type, props }[] |
| `filterRows` | 否 | object { title, filterIds }[] |
| `presentation` | 否 | object { density, collapse, layout } |

### 高频嵌套结构

#### `props.identity`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `titleNavigate` | 否 | object { visibleWhen, enabledWhen, href, validateTargetInputs, … } |
| `code` | 否 | object { label, value } |
| `description` | 否 | object { text, presentation } |
| `tags` | 否 | object { id, text, tone }[] |
| `facts` | 否 | object { id, kind, label, value }[] |

#### `props.components[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `id` | 是 | string |
| `type` | 是 | "filterControl" \| "regionFilter" |
| `props` | 条件 | object { filterId } \| object { officeNavigate } |

#### `props.filterRows[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | string |
| `filterIds` | 是 | string[] |

#### `props.presentation`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `density` | 否 | "normal" \| "compact" |
| `collapse` | 否 | "none" \| "firstRow" \| "overflow" |
| `layout` | 否 | "stacked" \| "inline" |

### 最小合法组件 JSON 片段

```json
{
  "id": "page-header",
  "type": "iocHeader",
  "layout": {
    "span": 12
  },
  "props": {
    "identity": {
      "title": "经营总览看板"
    },
    "filterIds": [
      "period-filter"
    ],
    "back": false,
    "presentation": {
      "density": "normal",
      "layout": "inline"
    }
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
