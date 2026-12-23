# 组件：区域地图（`mapChart`）

- **必需配置**：`data.main` + `props.map`（`"china"` | `"world"`）+ `props.nameField` + `props.valueField`（或常量 `value`；可选 `title`）。
- **运行前提（底图名空间与粒度对齐）**：
  - `world` 底图仅含 **177 个英文国家/地区名**，`china` 底图仅含 **31 个省级行政区全称**（如 `"广东省"`/`"北京市"`），精确名单查 `content.read(topic="protocols", key="map-regions")`；
  - `nameField`（经 `props.nameMap` / 根级 `mapOverrides` 转换后）必须命中底图标准名，`nameMap` 目标值无效会被 `page.lint` 报 `MAP_NAME_MAP_UNKNOWN_TARGET`；**大区/组织片区/代表处若无法一一映射到国家或省级，不可硬塞世界/中国地图**，应改用横向 `barChart`/`table`；
  - **禁止中国地图挂 `rowFilter(in:"region-dept")`**（地区部名与 31 省标准名空间不同，会导致地图全部被过滤变空）；地图与右侧排名表默认 `8:4` 并排；
  - 多级下钻配 `hierarchyFilter`（指向顶层 `type: "dimension"` 且含 ≥2 级 `hierarchy` 的筛选器，对应数据源须配 `levelQueryFields`）+ `levelField` / `parentField` / `codeField` / `levelMaps`。
- **色阶、置顶摘要与提示**：分段色阶与数值阈值高亮用 `legend: { title, bands: [{ label, from }] }`（仅含 `label` 与下限 `from`，禁写 `min`/`max`/`color`）；动态 `valueField` 对应查询 `output_metrics` 必非空；地图角标汇总用 `pinnedSummary`；悬停提示 `tooltipFields` 单项互斥写 `{ label, field }` 或常量 `{ label, value }`；点位标签 `pointLabel`；散点 `scatter: "point"|"effect"`。
- **铺底层与进阶属性**：`variant: "regionalOverview"` 可配 `layout.layer: "backdrop"`；支持 `actions`、`emptyBehavior`，常量 `value` 分支支持 `format`、`unit`、`currency`、`missingText`（详见 `schemas/components/mapChart`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`mapChart`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/mapChart")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `valueField` | 条件 | FieldBinding (string \| { field, format?, ... }) |
| `title` | 否 | TextValue (string \| ref) |
| `emptyBehavior` | 否 | "default" \| "showConstants" |
| `variant` | 否 | "regionalOverview" |
| `nameField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `map` | 是 | "china" \| "world" |
| `scatter` | 否 | "point" \| "effect" |
| `nameMap` | 否 | object |
| `hierarchyFilter` | 否 | string |
| `levelField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `parentField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `codeField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `levelMaps` | 否 | object |
| `legend` | 否 | object { title, bands } |
| `tooltipFields` | 否 | (object { field, value, label } \| object { field, value, format, unit, … })[] |
| `tooltipRows` | 否 | object { label, field, comparison }[] |
| `pointLabel` | 否 | "nameAndValue" |
| `pinnedSummary` | 否 | object { matchField, matchValue, titleField, fields } |
| `actions` | 否 | ComponentAction[] |
| `value` | 条件 | number \| null |
| `format` | 否 | "text" \| "number" \| "number-0" \| "number-1" \| "number-signed" \| "number-1-signed" \| …（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared） |
| `unit` | 否 | TextValue (string \| ref) |
| `currency` | 否 | "CNY" \| "USD" |
| `missingText` | 否 | string |

### 高频嵌套结构

#### `props.legend`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `bands` | 是 | object { label, from }[] |

#### `props.tooltipFields[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `field` | 条件 | FieldBinding (string \| { field, format?, ... }) |
| `label` | 是 | TextValue (string \| ref) |
| `value` | 条件 | string \| number \| boolean \| null |
| `format` | 否 | "text" \| "number" \| "number-0" \| "number-1" \| "number-signed" \| "number-1-signed" \| …（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared） |
| `unit` | 否 | TextValue (string \| ref) |
| `currency` | 否 | "CNY" \| "USD" |
| `missingText` | 否 | string |

#### `props.tooltipRows[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `label` | 是 | TextValue (string \| ref) |
| `field` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `comparison` | 否 | object { label, field } |

#### `props.pinnedSummary`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `matchField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `matchValue` | 是 | string \| number |
| `titleField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `fields` | 是 | (object { field, value, label } \| object { field, value, format, unit, … })[] |

### 最小合法组件 JSON 片段

```json
{
  "id": "china-map",
  "type": "mapChart",
  "layout": {
    "span": 8
  },
  "data": {
    "main": "province-summary"
  },
  "props": {
    "title": "区域分布",
    "map": "china",
    "nameField": "province",
    "valueField": "amount"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
