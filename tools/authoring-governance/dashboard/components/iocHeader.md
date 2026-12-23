# 组件：IOC 页头（`iocHeader`）

- **唯一规范位置**：放在首 `section` 的首组件（`type: "iocHeader"`），业务属性全部写入 `props`（`identity`、`filterIds`、`filterRows`、`components`、`presentation`、`back`、`readOnly`、`note`）。
- **标准内置子控件**：`props.components` 支持 `keyOfficeFilter`（自动拥有 `key-national-only`）、`currencyFilter`（自动拥有 `currency`，`display:"tabs"` 单选必填，默认 `CNY`/`USD`，自动渲染 `币种 [ ￥ | $ ]`）、`periodFilter`（自动拥有 `mtime`，支持 `precision`/`default`/`finalizationName`）与 `regionFilter`（自动拥有 `region`；同源表/图需仅展示页头候选时配 `dataSource.rowFilter:[{field,in:"region-dept"|"rep-office"}]`）；内置控件禁止在顶层 `filters[]` 重复声明同名 `id`（`IOC_HEADER_BUILTIN_FILTER_DUPLICATE`）；其他筛选通过 `filterControl` 引用。
- **主行筛选顺序（`components` / `filterIds` 均受检）**：
  - **强制顺序**（违背报 `IOC_HEADER_FILTER_ORDER_MISMATCH`）：`仅看开关 → 币种 → 时间 → 其他筛选`（币种必须排在时间之前）。
  - **推荐顺序**（违背给出非阻断 `IOC_HEADER_FILTER_ORDER_ADVISORY`，无明确例外须按建议排顺，用户明确要求例外可保留）：`产业/区域/客户分类/行业/拓展部/父子客户 → 活动/业务类型/跨BG/项目级别/超期/阶段 → 数值区间 → 客户排序/是否突破/是否上量 → 模型/激励/月份多选/模式切换`。
- **运行前提与互斥约束**：① `props.components` 与 `props.filterIds` **严禁同时声明**（`IOC_HEADER_COMPONENTS_FILTER_IDS_CONFLICT`）；② 页头每个筛选器必须有消费闭环（`filterBindings` / `visibleWhen` / 联动动作，否则 `IOC_HEADER_FILTER_NO_CONSUMER`）；③ 绑定 `periodFilter`（`mtime`）或 `display:"period"` 时，对应查询体 `dsl.filter.time` 禁留 `period/start/end` 仅留 `is_aggregate`；④ 币种筛选优先用 `currencyFilter`，手写时必须 `display:"tabs"`，禁下拉框（`CURRENCY_FILTER_DROPDOWN_FORBIDDEN`）。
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
| `type` | 是 | "filterControl" \| "regionFilter" \| "periodFilter" \| "keyOfficeFilter" \| "currencyFilter" |
| `props` | 条件 | object { filterId } \| object { officeNavigate } \| object { label, precision, periodModes, required, … } \| object { label, default } \| object { label, options, default } |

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
