# 机制：筛选、参数与头部联动（封闭集 2/4）

> 绑定 Schema 真源：`packages/page/src/schema/{filter,page}.ts` · 字典查 `schemas/filters-and-params`、`schemas/page-root`

## 1. 头部 6 类筛选器（`/filters`）

| `type` | 场景 | 关键能力 |
| :--- | :--- | :--- |
| `dimension` | 区域/产业/客户/口径/组织树 | 优先 `candidates:{dataSource,valueField,labelField?,parentField?,levelField?}` 动态拉选项；支持 `display:"select"\|"tabs"\|"tree"\|"search"`、`searchable`、`selection:{mode:"single"\|"multiple"}`、`dependsOn`/`candidateContext`+`clearOnChangeOf`、`hierarchy`/`hierarchyPicker`/`treeSelection` |
| `timeRange` | 期间/月份区间/多模式 | `display:"period"\|"modes"`、`periodModes`、`presets`、`blockedRanges`、`disableFuture` |
| `timePoint` | 单日/单月截止点 | `granularity:"month"\|"date"`、`min`、`max`、`disableFuture`（`filterBindings` 须写 `target:"timePoint"` + `queryField`） |
| `boolean` | 开关（重点国代） | `overridesFilters`；绑定 `whenTrue`/`whenFalse`；显隐 `part:"value"` |
| `numberRange` | 金额/阈值区间 | `presets`、`constraints`、`units`（须配 `clearOnChangeOf:[currencyFilterId]`） |
| `search` | 关键词搜索 | 绑定下推 `contains`，显隐 `part:"value"` |

> 注意：`dimension` 键须英文，`default` 即便单选也须数组（如 `["CNY"]`）；非层级可见 `dimension` 无 `options`/`candidates` 且未被带 `props.options` 的 `filterGroup` 认领时运行时 `BLOCKED`（`UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES`）；CloudIOC 三级区域树固定 `geo(geo-pc-code)`→`region-dept(region-dept-name)`→`office(rep-office-name)`，`levelQueryFields` 固定 `{"geo":"geo_pc_code","region-dept":"地区部","office":"代表处"}`（`world` 仅含国家、`china` 仅含 31 省全称，大区/代表处无映射勿硬塞地图）；重点国代开关（`key-national-only`/`key-rep-only`/`key-office`）由宿主桥自动注入（禁伪造 `是否重点国代`）；页头主行顺序强制 `[仅看开关, 币种, 时间, 其余...]`，其余默认按 `组织/客户/行业 → 业务属性 → 数值区间 → 排序/打标 → 模型/激励/月份多选/模式` 排（后半段允许明确例外）。

## 2. 高频筛选器最小合法片段

- 动态 DQE 候选多选+搜索（消费上游筛选须声明 `candidateContext.filterIds`）：

```json mc-valid:filter
{"id":"region-dynamic","type":"dimension","dimension":"region_code","label":"地区部","emptyLabel":"全部区域","display":"select","searchable":true,"selection":{"mode":"multiple"},"candidates":{"dataSource":"region-options","valueField":"region","labelField":"region"}}
```

- 期间选择与层级组织树：

```json mc-valid:filter
{"id":"period","type":"timeRange","display":"period","precision":"month","label":"统计期间","required":true,"default":{"mode":"month"}}
```

```json mc-valid:filter
{"id":"org-tree","type":"dimension","dimension":"org_tree","label":"组织","hierarchy":[{"id":"geo","dimension":"geo_dept","label":"地区部"},{"id":"office","dimension":"rep_office","label":"代表处"}],"defaultLevel":"geo"}
```

- `filterGroup` 极简维度筛选器（禁加 `options`/`selection`/`hierarchy`/`candidates`）与页头币种切换（硬约束：`display:"tabs"`，禁下拉 `CURRENCY_FILTER_DROPDOWN_FORBIDDEN`；运行时固定呈现 `币种 [ ￥ | $ ]`）：

```json mc-valid:filter
{"id":"caliber-btn","type":"dimension","dimension":"caliber","label":"口径","default":["商务"]}
```

```json mc-valid:filter
{"id":"currency","type":"dimension","dimension":"currency_code","label":"币种","display":"tabs","selection":{"mode":"single","required":true},"options":[{"value":"CNY","label":"人民币"},{"value":"USD","label":"美元"}],"default":["CNY"]}
```

- 单月（`timePoint`）、月区间预设（`precision:"month"` 时 `default` 写 `YYYY-MM` 且查询 `dsl.filter.time` 须含 `"period":"month"`）、多模式（`required:true`，`isoWeek` 默认单周）、级联下拉（用 `candidateContext` 禁与 `dependsOn`/`clearOnChangeOf` 重复）与币种金额区间（`units`+`clearOnChangeOf`）：

```json mc-valid:filter
{"id":"report-month","type":"timePoint","granularity":"month","label":"统计月份","disableFuture":true,"required":true,"default":"2026-08"}
```

```json mc-valid:filter
{"id":"month-range","type":"timeRange","precision":"month","label":"月份区间","disableFuture":true,"presets":[{"id":"last3m","label":"近3个月","range":{"unit":"month","range":{"kind":"lastN","n":3},"includeCurrent":false}},{"id":"last6m","label":"近6个月","range":{"unit":"month","range":{"kind":"lastN","n":6},"includeCurrent":false}}],"default":{"from":"2026-06","to":"2026-08"}}
```

```json mc-valid:filter
{"id":"time-modes","type":"timeRange","display":"modes","label":"时间模式","required":true,"defaultMode":"day","modes":[{"id":"day","default":{"unit":"day","range":{"kind":"lastN","n":7},"includeCurrent":false}},{"id":"isoWeek","default":{"unit":"week","range":{"kind":"previousComplete"},"includeCurrent":false}},{"id":"month","default":{"unit":"month","range":{"kind":"lastN","n":6},"includeCurrent":false}}]}
```

```json mc-valid:filter
{"id":"rep-office","type":"dimension","dimension":"rep_office","label":"代表处","emptyLabel":"全部代表处","display":"select","searchable":true,"selection":{"mode":"multiple"},"candidateContext":{"filterIds":["biz-caliber"],"reconcile":"clear"},"candidates":{"dataSource":"region-options","valueField":"region","labelField":"region"}}
```

```json mc-valid:filter
{"id":"amount-range","type":"numberRange","label":"金额区间","clearOnChangeOf":["currency"],"units":{"filterId":"currency","cases":{"CNY":{"currency":"CNY","label":"万元","scale":10000},"USD":{"currency":"USD","label":"万美元","scale":10000}}}}
```

## 3. 全链路 `source.query.filterBindings` 标准写法

页头筛选器必须在查询 `filterBindings` 显式绑定，否则报 `IOC_HEADER_FILTER_NO_CONSUMER` / `HIERARCHY_FILTER_MISSING_LEVEL_BINDING`：

```json mc-valid:dataSource
{"fields":{"region":{"type":"string","role":"dimension","label":"地区部","queryField":"地区部"},"amount":{"type":"number","role":"measure","label":"金额","queryField":"净付费金额"}},"source":{"type":"query","query":{"language":"dqe","filterBindings":{"period":{"target":"time"},"biz-caliber":{"target":"dimension","queryField":"口径"},"region-hierarchy":{"target":"dimension","levelQueryFields":{"geo":"地区部","office":"代表处"}},"key-only":{"target":"boolean","queryField":"是否重点国代","whenTrue":["是"]},"amount-range":{"target":"numberRange","metric":"净付费金额"}},"body":{"dsl_list":[{"output_dims":["地区部"],"output_metrics":["净付费金额"],"filter":{"dims":[],"metrics":[],"time":{"is_aggregate":0}},"order":{}}]}}}}
```

- 对象型 DQE 绑时间：`{"target":"time","queryField":"账期","valueFormat":"datetime"}`；指标型绑 `display:"period"`（如 `mtime`）写 `{"target":"time"}` 且 `dsl.filter.time` **仅留 `is_aggregate`**（禁写死 `period`/`start`/`end`/`window`/`param`，否则 `PERIOD_POLICY_TIME_CONFLICT`）。
- 反例（层级漏 `levelQueryFields`）：

```json mc-invalid:dataSource expect=HIERARCHY_FILTER_MISSING_LEVEL_BINDING
{"fields":{"region":{"type":"string","role":"dimension","queryField":"地区部"}},"source":{"type":"query","query":{"language":"dqe","filterBindings":{"region-hierarchy":{"target":"dimension","queryField":"地区部"}},"body":{"dsl_list":[{"output_dims":["地区部"],"output_metrics":[],"filter":{"dims":[],"metrics":[]},"order":{}}]}}}}
```

## 4. `filters` / `filterGroup` / `params` / `sectionGroups` 分工

- 页头全局筛选（`filters` + `iocHeader.props.filterIds`/`filterRows`）：已挂页头禁再建 `filterGroup`。
- 局部筛选组（`filterGroup`）：同 `filterId` 整页限一个。
- 页面参数（`params`）：`params.query.dimensions` 用 `dim_value_list`（经 `paramBindings` 落查询）；`params.display` 用 `value`；严格校验用根级 `strictURLInputs`。
- 整组分区切换：根级 `sectionGroups` + `defaultSectionGroup` + `sectionGroupParam`；按口径显隐用 `section.visibleWhen`。
- 多源豁免：`pagedJoin` 补列源走 `records` + `notApplicableFilters`。
