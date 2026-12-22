# 范式：IOC 行权效率与规范专题（`ioc-governance-topic-board`）

- 基线：`examples/golden-ioc-governance-efficiency-board.json`（上表下横向双轴柱折图）。
- 分区契约：
  1. `page-header-section`（`container:"plain"`）：`iocHeader(inline, collapse:"none")`，`filterIds` 按序放 `key-national-only`/`key-rep-only`（宿主自动注入，禁伪造 `queryField:"是否重点国代"`）→ `mtime(display:"period")` → `region`（三级 `geo/region-dept/office`，`levelQueryFields:{"geo":"geo_pc_code","region-dept":"地区部","office":"代表处"}`）→ `customer-category`。局部切换禁放进 `iocHeader.props.filterIds`。
  2. `notice-section`（`container:"plain"`）：`text(variant:"plain")` 口径提示。
  3. 地区部汇总表（可选，`container:"card"`, `visibleWhen` 全球层级）：`rowFilter:[{field:"region-dept-name",in:"region-dept"}]`，首列 `selection` 写回 `region`。
  4. 代表处汇总表（`container:"card"`）：满宽 `table`（本地分页、`toolbar.export`、`sortable:true`，代表处列 `link:true` + `navigate`）。
  5. 下部代表处分布图（每张独立 `section(container:"card")`）：`compositeCard(variant:"metricGrid")` 内左 `filterGroup` 切中国区/海外、右 `filterGroup(display:"select")` 切商务/合同驱动 `queryModes`，下方 `barChart(dualAxis:true, categoryLabels:{mode:"all",rotate:-45})`。多张图各自声明独立 `filterId`。
