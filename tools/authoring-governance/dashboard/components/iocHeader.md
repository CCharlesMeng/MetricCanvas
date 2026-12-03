# 组件：IOC 页头（`iocHeader`）

- **唯一位置**：首 `section` 首组件（`type: "iocHeader"`），属性全写 `props`（`identity`/`filterIds`/`filterRows`/`components`/`presentation`/`back`/`readOnly`/`note`）；禁旧根级 `iocHeader`/`dashboardToolbar`。
- **标题区（`identity`）**：支持 `title`、`titleNavigate`、`code`、`description`、`tags[]`、`facts[]`。
- **排布铁律**：
  - **紧跟标题同行**：1–4 个筛选器全放 `filterIds` + `presentation: { layout: "inline", collapse: "none" }`，**勿把全部筛选器放进 `filterRows`**（会折行，`IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY`）。
  - **固定前两格顺序**：严格 `[重点国代等范围布尔开关（如有）, 时间（timeRange/timePoint，如有）, 其余维度/区间...]`（`IOC_HEADER_FILTER_ORDER_MISMATCH`）。
  - **多下拉配 `emptyLabel`**：`inline` 下 ≥2 个维度下拉必配明确 `emptyLabel`（`IOC_HEADER_AMBIGUOUS_SELECT_LABELS`）。
- **联动 5 条自检**：
  1. **禁裸维度阻塞查询（0 请求硬拦）**：非层级 `dimension` 无 `options`/`candidates` 且未被带 `props.options` 的 `filterGroup` 认领时会被门禁标 `BLOCKED` 导致 0 DQE 请求（`UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES`）；图表卡内切换放 `compositeCard` 内 `filterGroup`，勿塞入页头。
  2. **动态维度用 `candidates`**：业务维度优先配 `candidates: { dataSource, valueField, labelField? }` + `searchable: true`（`IOC_HEADER_DIMENSION_NO_CANDIDATES`）。
  3. **CloudIOC 区域树与重点国代桥**：标准 `region` 层级为 `geo(geo-pc-code)`→`region-dept(region-dept-name)`→`office(rep-office-name)`，查询 `levelQueryFields` 为 `{"geo":"geo_pc_code","region-dept":"地区部","office":"代表处"}`；`key-national-only`/`key-rep-only`/`key-office` 由宿主桥自动注入绑定 `region` 的查询，**无需伪造 `是否重点国代`**。
  4. **杜绝摆设**：其余页头筛选均须被 `filterBindings`/`queryModes` 或 `visibleWhen` 消费（`IOC_HEADER_FILTER_NO_CONSUMER`）。
  5. **显隐条件**：维度值用 `part: "values"` + `op: "containsAny"`；组织层级用 `part: "level"` + `op: "eq"`。
- **同行紧跟标题 + 固定顺序（仅看重点国代 #1 → 时间 #2 → 其余）+ 动态候选 + 白卡图表正例**：

```json mc-valid:page
{
  "schemaVersion": "6.144",
  "id": "ioc-header-linkage-demo",
  "layout": "dashboard",
  "filters": [
    { "id": "key-only", "type": "boolean", "label": "仅看重点国代", "default": false },
    { "id": "period", "type": "timeRange", "display": "period", "precision": "month", "label": "统计期间", "required": true, "default": { "mode": "month" } },
    {
      "id": "service-filter",
      "type": "dimension",
      "dimension": "cloud_service",
      "label": "云服务类型",
      "emptyLabel": "全部云服务",
      "display": "select",
      "searchable": true,
      "selection": { "mode": "multiple" },
      "candidates": { "dataSource": "service-options", "valueField": "service", "labelField": "service" }
    }
  ],
  "dataSources": {
    "service-options": {
      "fields": {
        "service": { "type": "string", "role": "dimension", "label": "云服务类型", "queryField": "云服务类型" },
        "cnt": { "type": "number", "role": "measure", "label": "申请数", "queryField": "申请数" }
      },
      "source": {
        "type": "query",
        "query": {
          "language": "dqe",
          "body": { "dsl_list": [{ "output_dims": ["云服务类型"], "output_metrics": ["申请数"], "filter": { "dims": [], "metrics": [] }, "order": {} }] }
        }
      }
    },
    "summary-query": {
      "fields": {
        "service": { "type": "string", "role": "dimension", "label": "云服务类型", "queryField": "云服务类型" },
        "cnt": { "type": "number", "role": "measure", "label": "申请数", "queryField": "申请数" }
      },
      "source": {
        "type": "query",
        "query": {
          "language": "dqe",
          "filterBindings": {
            "service-filter": { "target": "dimension", "queryField": "云服务类型" },
            "period": { "target": "time" },
            "key-only": { "target": "boolean", "queryField": "是否重点国代", "whenTrue": ["是"] }
          },
          "body": { "dsl_list": [{ "output_dims": ["云服务类型"], "output_metrics": ["申请数"], "filter": { "dims": [], "metrics": [], "time": { "is_aggregate": 0 } }, "order": {} }] }
        }
      }
    }
  },
  "sections": [
    {
      "id": "header-sec",
      "container": "plain",
      "components": [
        {
          "id": "page-header",
          "type": "iocHeader",
          "layout": { "span": 12 },
          "props": {
            "identity": { "title": "动态筛选联动示例" },
            "filterIds": ["key-only", "period", "service-filter"],
            "presentation": { "layout": "inline", "collapse": "none" }
          }
        }
      ]
    },
    {
      "id": "chart-sec",
      "components": [
        {
          "id": "summary-bar",
          "type": "barChart",
          "layout": { "span": 12 },
          "data": { "main": "summary-query" },
          "props": { "title": "各云服务申请数", "categoryField": "service", "series": [{ "field": "cnt", "label": "申请数" }] }
        }
      ]
    }
  ]
}
```

- **反例（页头挂了维度筛选器但既无 `candidates`/`options` 又无任何查询或显隐消费方）**：

```json mc-invalid:page expect=IOC_HEADER_FILTER_NO_CONSUMER
{
  "schemaVersion": "6.144",
  "id": "bad-orphan-header-filter",
  "layout": "dashboard",
  "filters": [
    { "id": "orphan-dim", "type": "dimension", "dimension": "orphan_dim", "label": "未联动维度" }
  ],
  "dataSources": {},
  "sections": [
    {
      "id": "main",
      "components": [
        {
          "id": "page-header",
          "type": "iocHeader",
          "layout": { "span": 12 },
          "props": { "identity": { "title": "孤儿筛选反例" }, "filterIds": ["orphan-dim"] }
        }
      ]
    }
  ]
}
```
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
