# 组件：IOC 页头（`iocHeader`）

- **唯一规范位置**：放在首 `section` 的首组件（`type: "iocHeader"`），业务属性全部写入 `props`（`identity`、`filterIds`、`filterRows`、`components`、`presentation`、`back`、`readOnly`、`note`）。
- **身份与标题区（`identity`）**：支持 `title`（非空文本取值）、`titleNavigate`（标题下钻 `{ href, query?, visibleWhen?, enabledWhen?, validateTargetInputs? }`）、`code`（`{ label, value }`）、`description`、`tags[]` 与 `facts[]`。
- **筛选承载与排布铁律（`filterIds` / `filterRows`）**：
  - **紧跟标题同行展示**：常规 1–4 个筛选器**全部放 `props.filterIds` + `presentation: { layout: "inline", collapse: "none" }`，不要写 `filterRows`**，使筛选控件紧跟标题同一行展示、不折行。
  - **固定前两个格顺序（强校验）**：页头 `filterIds` **必须严格按 `[仅看重点国代等范围布尔开关（如有）, 统计时间（timeRange/timePoint，如有）, 其余维度/区间/搜索筛选...]` 排序**——即有「仅看重点国代」开关时固定放第 1 格、时间放第 2 格（无开关时时间放第 1 格），区域/产品线/云服务/客户分类等全部放后面（顺序错乱 `page.lint` 会报 `IOC_HEADER_FILTER_ORDER_MISMATCH`）。
  - **`filterRows` 只放超出主行的第二行补充筛选**：运行时会把 `filterRows` 里的筛选器从标题主行移到下方独立行；**严禁把全部 `filterIds` 都放进 `filterRows`**（否则标题右侧空置、筛选栏整体折行，`page.lint` 会报 `IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY`）。
  - **多下拉必配 `emptyLabel`**：`inline` 模式下外部 label 隐藏；当页头存在 ≥ 2 个维度下拉筛选时，每个必须配明确的 `emptyLabel`（如 `"全部区域"`、`"全部云服务"`），否则未选态全显示“全部”难以区分（`page.lint` 会报 `IOC_HEADER_AMBIGUOUS_SELECT_LABELS`）。
- **头部筛选可选项与全页联动 4 条硬核自检**：
  1. **动态维度必用 `candidates`**：地区部/代表处/产品线/客户等业务维度筛选器，必须建独立或复用 DQE 候选源并在 `filters[]` 配 `candidates: { dataSource, valueField, labelField? }` + `searchable: true` + `emptyLabel`（可配 `selection: { mode: "multiple" }`），禁止只写死 2–3 个静态 `options` 或什么都不配（`page.lint` 会报 `IOC_HEADER_DIMENSION_NO_CANDIDATES`）。
  2. **杜绝摆设筛选器**：每个挂在 `iocHeader` 上的筛选器都必须至少被一个受控查询源 `filterBindings`、或 `visibleWhen`/联动动作消费（否则报 `IOC_HEADER_FILTER_NO_CONSUMER`），并逐一核对全页同口径图表/表格/指标卡是否漏绑。
  3. **层级筛选必配 `levelQueryFields`**：层级筛选器（`type:"dimension"` + `hierarchy`）在各受控数据源中必须用 `filterBindings.<id>.levelQueryFields` 逐级映射 DQE 维度字段。
  4. **按口径显隐**：用页头维度筛选器切换整个分区/组件显隐时，`visibleWhen` 必须写 `part: "values"` + `op: "containsAny"`（严禁 `part: "value"`）。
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
