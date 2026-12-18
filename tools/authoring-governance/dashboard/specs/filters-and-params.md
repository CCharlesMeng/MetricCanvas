# 机制：筛选、参数与头部联动（封闭集 2/4）

> 绑定 Schema 真源：`packages/page/src/schema/{filter,page}.ts` · 进阶字段完整字典查 `schemas/filters-and-params` 与 `schemas/page-root`

## 1. 头部支持的 6 类筛选器与动态候选能力（`/filters`）

| 筛选类型 `type` | 典型场景 | 可选项来源与进阶交互能力 |
| :--- | :--- | :--- |
| `dimension` | 区域/产业/客户/口径/组织树 | **业务维度优先配 `candidates: { dataSource, valueField, labelField?, parentField?, levelField? }` 从 DQE 动态拉全量选项**（绝不手写 2–3 个死 `options`）；支持 `display: "select"\|"tabs"\|"tree"\|"search"`、`searchable: true`、`selection: { mode: "single"\|"multiple" }`、`dependsOn` + `clearOnChangeOf` 级联、`candidateContext` 联动收敛、`hierarchy` + `hierarchyPicker` / `treeSelection` |
| `timeRange` | 统计期间/月份/季度/近 12 月 | 支持 `display: "period"\|"modes"`、`periodModes`、`presets`（相对时间快捷项）、`blockedRanges`、`disableFuture` |
| `timePoint` | 单日/单月截止日期 | `granularity: "month"\|"date"`、`min`、`max`、`disableFuture` |
| `boolean` | 开关型口径（如“仅看重点国代”） | 支持 `overridesFilters` 互斥覆盖；查询绑定用 `whenTrue` / `whenFalse`，条件显隐用 `part: "value"` |
| `numberRange` | 合同金额/阈值区间 | 支持 `presets` 快捷区间、`constraints`、`units`（按币种筛选器切换单位与预设） |
| `search` | 全局关键词搜索 | 查询绑定下推 `contains`，条件显隐用 `part: "value"` |

> 注意：`dimension` 键须为英文（`^[A-Za-z_][A-Za-z0-9_-]*$`），DQE 中文字段写 `filterBindings.<id>.queryField`；**非层级可见 `dimension` 若无 `options`/`candidates` 且未被带 `props.options` 的 `filterGroup` 认领，运行时标为 `BLOCKED` 致 0 请求（`UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES`）**；CloudIOC 三级区域树固定 `geo(geo-pc-code)`→`region-dept(region-dept-name)`→`office(rep-office-name)`，`levelQueryFields` 固定 `{"geo":"geo_pc_code","region-dept":"地区部","office":"代表处"}`，重点国代开关（`key-national-only`/`key-rep-only`/`key-office`）由宿主桥自动注入绑定 `region` 的查询（禁伪造 `是否重点国代`）；`filterIds` 序为 `[范围开关, 时间, 其余筛选...]`，1–4 项单行展示。

## 2. 头部高频筛选器最小合法片段

- **动态 DQE 候选源多选+搜索（推荐；候选源宜独立无 `filterBindings`，消费上游筛选时须声明 `candidateContext.filterIds`）**：

```json mc-valid:filter
{
  "id": "region-dynamic",
  "type": "dimension",
  "dimension": "region_code",
  "label": "地区部",
  "emptyLabel": "全部区域",
  "display": "select",
  "searchable": true,
  "selection": { "mode": "multiple" },
  "candidates": { "dataSource": "region-options", "valueField": "region", "labelField": "region" }
}
```

- **期间选择器（`timeRange`）与层级组织筛选器（`dimension` + `hierarchy`）**：

```json mc-valid:filter
{ "id": "period", "type": "timeRange", "display": "period", "precision": "month", "label": "统计期间", "required": true, "default": { "mode": "month" } }
```

```json mc-valid:filter
{
  "id": "org-tree",
  "type": "dimension",
  "dimension": "org_tree",
  "label": "组织",
  "hierarchy": [
    { "id": "geo", "dimension": "geo_dept", "label": "地区部" },
    { "id": "office", "dimension": "rep_office", "label": "代表处" }
  ],
  "defaultLevel": "geo"
}
```

- **供 `filterGroup` 按钮组引用的极简独立维度筛选器（严禁加 `options`/`selection`/`hierarchy`/`candidates`）**：

```json mc-valid:filter
{ "id": "caliber-btn", "type": "dimension", "dimension": "caliber", "label": "口径", "default": ["商务"] }
```

- **页头币种切换筛选器（硬约束：必须用分段按钮 `display: "tabs"`，严禁生成下拉框；`page.lint` 会报 `CURRENCY_FILTER_DROPDOWN_FORBIDDEN`）**：

```json mc-valid:filter
{
  "id": "currency",
  "type": "dimension",
  "dimension": "currency_code",
  "label": "币种",
  "display": "tabs",
  "selection": { "mode": "single", "required": true },
  "options": [
    { "value": "CNY", "label": "人民币" },
    { "value": "USD", "label": "美元" }
  ],
  "default": ["CNY"]
}
```

## 3. 全链路联动：5 类 `source.query.filterBindings` 标准写法

页头筛选器必须在每个受控查询数据源的 `source.query.filterBindings` 中显式绑定，否则用户操作不会刷新对应图表/表格（`page.lint` 会报 `IOC_HEADER_FILTER_NO_CONSUMER` / `HIERARCHY_FILTER_MISSING_LEVEL_BINDING`）：

- **指标型 DQE 全套绑定正例（`timeRange` + `dimension` + `hierarchy` `levelQueryFields` + `boolean` + `numberRange`）**：

```json mc-valid:dataSource
{
  "fields": {
    "region": { "type": "string", "role": "dimension", "label": "地区部", "queryField": "地区部" },
    "amount": { "type": "number", "role": "measure", "label": "金额", "queryField": "净付费金额" }
  },
  "source": {
    "type": "query",
    "query": {
      "language": "dqe",
      "filterBindings": {
        "period": { "target": "time" },
        "biz-caliber": { "target": "dimension", "queryField": "口径" },
        "region-hierarchy": { "target": "dimension", "levelQueryFields": { "geo": "地区部", "office": "代表处" } },
        "key-only": { "target": "boolean", "queryField": "是否重点国代", "whenTrue": ["是"] },
        "amount-range": { "target": "numberRange", "metric": "净付费金额" }
      },
      "body": {
        "dsl_list": [
          {
            "output_dims": ["地区部"],
            "output_metrics": ["净付费金额"],
            "filter": { "dims": [], "metrics": [], "time": { "is_aggregate": 0 } },
            "order": {}
          }
        ]
      }
    }
  }
}
```

- **对象型 DQE 绑定时间**：`filterBindings.period` 写 `{ "target": "time", "queryField": "账期", "valueFormat": "datetime" }`；指标型 DQE 写 `{ "target": "time" }` 且 `dsl.filter.time` 仅留 `is_aggregate`（禁止写死 `start`/`end`）。
- **反例（层级筛选器漏配 `levelQueryFields`，切层级联动失效）**：

```json mc-invalid:dataSource expect=HIERARCHY_FILTER_MISSING_LEVEL_BINDING
{
  "fields": {
    "region": { "type": "string", "role": "dimension", "label": "地区部", "queryField": "地区部" }
  },
  "source": {
    "type": "query",
    "query": {
      "language": "dqe",
      "filterBindings": {
        "region-hierarchy": { "target": "dimension", "queryField": "地区部" }
      },
      "body": {
        "dsl_list": [
          { "output_dims": ["地区部"], "output_metrics": [], "filter": { "dims": [], "metrics": [] }, "order": {} }
        ]
      }
    }
  }
}
```

## 4. `filters` vs `filterGroup` vs `params` vs `sectionGroups` 分工

- **页头全局筛选（`filters` + `iocHeader.props.filterIds` / `filterRows`）**：跨分区生效；已挂 `iocHeader` 的筛选器**禁**再建 `filterGroup`。
- **局部筛选组（`filterGroup`）**：正文或 `compositeCard` 内切局部维度；**同 `filterId` 整页限一个**。
- **页面参数（`params`）**：承接 URL/下钻输入，不渲染筛选栏。`params.query.dimensions` 默认值写 `dim_value_list`（经 `paramBindings` 落查询）；`params.display` 写 `value`；严格校验用根级 `strictURLInputs`。
- **整组分区切换**：根级 `sectionGroups` + `defaultSectionGroup` + `sectionGroupParam`；按口径显隐可用 `section.visibleWhen`。
- **多源豁免**：`pagedJoin` 补列源不支持某筛选时走 `records` + `notApplicableFilters`，禁塞假绑定。
