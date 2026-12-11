# 组件：IOC 页头（`iocHeader`）

- **唯一规范位置**：放在首 `section` 的首组件（`type: "iocHeader"`），业务属性全部写入 `props`（`identity`、`filterIds`、`filterRows`、`components`、`presentation`、`back`、`readOnly`、`note`）。
- **标准内置子控件**：`props.components` 支持 `regionFilter`（自动拥有 `region`；同源表/图需仅展示页头候选时配 `dataSource.rowFilter:[{field,in:"region-dept"|"rep-office"}]`）、`periodFilter`（自动拥有 `mtime`，支持 `precision`/`default`/`finalizationName`）与 `keyOfficeFilter`（自动拥有 `key-national-only`）；内置控件禁止在顶层 `filters[]` 重复声明同名 `id`；其他筛选通过 `filterControl` 引用。
- **筛选器一致性**：`props.filterIds`、`props.filterRows` 与 `filterControl` 引用的筛选器 ID 必须在顶层 `filters[]`（或由内置控件自动注入）中存在。
- **返回与只读控制**：下钻目标页配 `props.back: "auto"`；禁止返回时配 `props.back: false`；只读态用 `props.readOnly`；标题区域下钻通过 `identity` 声明。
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
| `type` | 是 | "filterControl" \| "regionFilter" \| "periodFilter" \| "keyOfficeFilter" |
| `props` | 条件 | object { filterId } \| object { officeNavigate } \| object { label, precision, periodModes, required, … } \| object { label, default } |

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
