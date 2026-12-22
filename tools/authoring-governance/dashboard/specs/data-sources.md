# 机制：页面数据源选型与边界（封闭集 1/4）

> 绑定 Schema 真源：`packages/page/src/schema/{data-source,paged-join,paged-union,compute}.ts` · 字段查 `schemas/data-sources/*`

## 1. 五种数据源选型矩阵

| 需求 | `source.type` | 判据与禁忌 |
| :--- | :--- | :--- |
| 静态演示/常量 | `inline` | Dashboard 真实接数禁 `inline` |
| 单一查询源 | `query` | 大结果走 `pagination.mode:"query"`；本地排序/全量计算声明 `resultScope:"complete"`；禁 `source.initial` |
| 同行按业务键横向补列 | `pagedJoin` | 用 `table.scaffold`；一对多/补列豁免开 `records` + `notApplicableFilters` |
| 多来源纵向合并全局排序 | `pagedUnion` | 用 `table.scaffold`；成员声明 `rowKey`/`rowKeyFields`/`rowKeyGeneration`，统一 `ordering` |
| 完整源派生计算 | `compute` | 仅完整源；分页按页计算走 `pagedJoin` |

## 2. 最小合法 `query` 正例（平铺 `fields`、零 `initial`）

优先调用 `dataSource.build` + `page.bind` 确定性生成；手工编排须遵守：
- `fields` 唯一合法形态为平铺字典 `{ "<fieldId>": { type, role, label, queryField } }`（禁 `{ dimensions, measures }` 分组，`GROUPED_QUERY_FIELDS_FORBIDDEN`）。
- DQE 过滤硬拦截：`filter.dims[]` 必须 `{"dim_name":"...","dim_value_list":["..."]}`（禁 `name`/`values`/`value`，`FILTER_DIMS_INVALID`）；`filter.metrics[]` 必须 `{"metric_name":"...","operator":">","metric_value_list":[0.25]}`（非空数组禁标量，`FILTER_METRICS_INVALID`）。
- 命名集合行过滤（`rowFilter`）：完整源写 `rowFilter:[{field,in:"region-dept"|"rep-office"|"<valueSetId>"}]`，同源表/图/导出一致；`valueSets` 优先，缺省自动桥接页头候选树。
- 期间绑定退化铁律：凡 `filterBindings` 绑定 `display:"period"`（如 `mtime`），`dsl_list[0].filter.time` **严禁残留 `period`/`start`/`end`/`window`/`param`**，仅留 `{"is_aggregate":0}`（否则 `PERIOD_POLICY_TIME_CONFLICT`）。
- 单源切口径（`queryModes`：`filterId` 须引固定单选 `filterGroup` 或 `required` 单选封闭枚举；**与顶层 `body`/`filterBindings`/`paramBindings` 严格互斥** `QUERY_MODES_MUTUAL_EXCLUSION`；根 `fields` 不写 `queryField`；各 `case.fieldMappings` 须完整映射全部字段）：

```json mc-valid:dataSource
{"fields":{"region":{"type":"string","role":"dimension","label":"地区部","nullable":false},"orders":{"type":"number","role":"measure","unit":"单","label":"单量"},"days":{"type":"number","role":"measure","unit":"天","label":"时长"}},"source":{"type":"query","resultScope":"complete","query":{"language":"dqe","queryModes":{"filterId":"caliber","cases":{"商务":{"filterBindings":{"period":{"target":"time"}},"fieldMappings":{"region":"地区部","orders":"商审单量","days":"平均时长"},"body":{"dsl_list":[{"output_dims":["地区部"],"output_metrics":["商审单量","平均时长"],"filter":{"dims":[],"metrics":[],"time":{"is_aggregate":1}},"order":{}}]}},"合同":{"filterBindings":{"period":{"target":"time"}},"fieldMappings":{"region":"地区部","orders":"合同单量","days":"合同平均时长"},"body":{"dsl_list":[{"output_dims":["地区部"],"output_metrics":["合同单量","合同平均时长"],"filter":{"dims":[],"metrics":[],"time":{"is_aggregate":1}},"order":{}}]}}}}}}}
```

- 跨源结果集级联（`resultBindings`，非 `queryResultBindings`）+ 多模式时间查询（`timeModes` 各 case `filter.time.period` 分别写 `day`/`week`/`month`）+ 缺口补齐（`timeFill`）：

```json mc-valid:dataSource
{"fields":{"day":{"type":"date","role":"dimension","label":"日期","queryField":"统计日期","nullable":false},"cust":{"type":"string","role":"dimension","label":"客户","queryField":"客户编码","nullable":false},"tokens":{"type":"number","role":"measure","label":"用量","queryField":"Tokens用量"}},"source":{"type":"query","resultScope":"complete","query":{"language":"dqe","resultBindings":[{"source":"top-customers","field":"cust-id","target":"dimension","queryField":"客户编码","maxValues":20}],"timeModes":{"filterId":"time-modes","cases":{"day":{"filterBindings":{"time-modes":{"target":"time"}},"body":{"dsl_list":[{"output_dims":["统计日期","客户编码"],"output_metrics":["Tokens用量"],"filter":{"dims":[],"metrics":[],"time":{"is_aggregate":0,"period":"day"}},"order":{}}]}},"isoWeek":{"filterBindings":{"time-modes":{"target":"time"}},"body":{"dsl_list":[{"output_dims":["统计日期","客户编码"],"output_metrics":["Tokens用量"],"filter":{"dims":[],"metrics":[],"time":{"is_aggregate":0,"period":"week"}},"order":{}}]}},"month":{"filterBindings":{"time-modes":{"target":"time"}},"body":{"dsl_list":[{"output_dims":["统计日期","客户编码"],"output_metrics":["Tokens用量"],"filter":{"dims":[],"metrics":[],"time":{"is_aggregate":0,"period":"month"}},"order":{}}]}}}}}},"compute":[{"op":"timeFill","timeField":"day","granularity":"day","format":"iso","range":{"filter":"time-modes"},"measures":["tokens"],"groupBy":["cust"]}]}
```

- 完整源 `compute` 算子（仅 `resultScope:"complete"`，输出字段在 `fields` 声明且无 `queryField`）：
  - `cagr`：`{"op":"cagr","beginning":"start-amt","ending":"end-amt","periods":"n-periods","output":"cagr-rate","scale":100}`
  - `timeFill`：`{"op":"timeFill","timeField":"day","granularity":"day"|"month","format":"iso"|"compact","range":{"filter":"<id>"}|{"from":"2026-01","to":"2026-06"},"measures":["tokens"],"groupBy":["cust"]}`
  - 多源横向聚合（须建无行 `source:{"type":"inline","rows":[]}` 派生源，且上游被 `sum` 字段声明 `collapsible:true`）：`unionKeys`（`{"op":"unionKeys","sources":["target-ds","actual-ds"],"keys":["region"]}`）+ `joinAggregate`（`{"op":"joinAggregate","source":"target-ds","keys":[{"local":"region","foreign":"region"}],"values":[{"field":"target","output":"target","aggregate":"sum"}],"onMissing":"null"}`）+ `ratio`（`{"op":"ratio","numerator":"actual","denominator":"target","output":"rate","scale":100,"onZeroDenominator":"null"}`）
  - 合计行：`{"op":"grandTotal","measures":["amt"],"rowKind":{"field":"row-kind","value":"grandTotal"},"label":{"field":"region","value":"总计"}}`（被折叠字段须 `collapsible:true`）

```json mc-valid:dataSource
{"fields":{"region":{"type":"string","role":"dimension","label":"地区部","queryField":"地区部","nullable":false},"norm-rate":{"type":"number","role":"measure","label":"商务申请规范率","defaultFormat":"percent-1","queryField":"商务申请规范率"}},"source":{"type":"query","query":{"language":"dqe","filterBindings":{"period":{"target":"time"},"biz-caliber":{"target":"dimension","queryField":"口径"}},"body":{"dsl_list":[{"output_dims":["地区部"],"output_metrics":["商务申请规范率"],"filter":{"dims":[],"metrics":[],"time":{"is_aggregate":0}},"order":{"order_by_field":"商务申请规范率","type":"desc","offset":0,"limit":20}}]}}}}
```

## 3. 分页 / 排序 / 搜索耦合铁律

| 模式 | 数据源配置 | 表格约束与禁忌 |
| :--- | :--- | :--- |
| `pagination:{mode:"query"}` | `dsl_list[0].order` 含 `offset:0` 与正整数 `limit`；禁 `resultScope:"complete"` | 禁 `pagination.pageSize`；禁 `table.props.defaultSort` |
| `pagination:{mode:"local",pageSize:20}` | `resultScope:"complete"` 且 `order` 无 `offset`/`limit` | 允许 `table.props.defaultSort:[{field,direction}]` |
| `pagedJoin` / `pagedUnion` | 走数据源 `ordering` + `pagination`；默认排序/远程筛选落 `canSelectPage:true` 成员 | 禁 `props.defaultSort`；豁免走 `records`+`notApplicableFilters` |
| 全表搜索 | 仅绑定真实 `queryField`；多字段 OR 依赖 `encodeSearch` | 切换器/跨槽单字段搜索用 `toolbar.search.options` |
| 完整源去重 | `compute` 写 `{"op":"distinct","keys":["<键>"]}` | 仅完整源；同值合并，冲突报错 |
| 对象期间范围 | `queryField`+`valueFormat`（`compact`）+`periodPolicy` | 覆写 `周期类型` + 闭区间 `>=/<=` |

## 4. 高频反例

- 反例 A（缺 `language:"dqe"` 与 `body.dsl_list`）：

```json mc-invalid:dataSource expect=language
{"fields":{"region":{"type":"string","role":"dimension","queryField":"地区部"}},"source":{"type":"query","query":{"output_dims":["地区部"],"output_metrics":["商务申请规范率"],"filter":{"dims":[],"metrics":[]}}}}
```

- 反例 B（固化 `source.initial`）：

```json mc-invalid:dataSource expect=initial
{"fields":{"region":{"type":"string","role":"dimension","queryField":"地区部"}},"source":{"type":"query","query":{"language":"dqe","body":{"dsl_list":[{"output_dims":["地区部"],"output_metrics":[],"filter":{"dims":[],"metrics":[]},"order":{}}]}},"initial":{"capturedAt":"2026-10-01T00:00:00Z","rows":[{"地区部":"华东"}]}}}
```

- 其他禁忌：① `dsl_list` 仅 1 条；② 禁 `source.body`/多余 `fieldMappings`；③ `target:"time"` 禁写死 `start/end`。

## 5. 接数路径

1. **自由 DQE（推荐）**：`dataSource.build` 产出零 `initial` 的 `data.sources` 与 `tableHints`，交 `page.bind` 合并。
2. **标准 `DataContext`**：构造 `PageBuildSpec` 走 `query.prepare` → 查数 → `results.normalize.v2` → `page.bind`。
