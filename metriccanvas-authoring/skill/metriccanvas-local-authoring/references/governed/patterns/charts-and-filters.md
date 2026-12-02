# 范式：图表联动、条件筛选与多语言页（`charts-and-filters`）

- **克隆基线**：`examples/golden-dashboard-charts-and-filters.json`（行权规范双轴红线与卡内站点切换搭配 `examples/golden-ioc-governance-efficiency-board.json`）。
- **典型业务场景**：专项趋势与结构对比看板，含开关型条件显隐（如“仅看重点客户”切换展示隐藏卡片/列）、金额区间筛选、双轴柱线图、饼图表格图例及中英文双语切换。
- **12 列栅格与关键规则**：
  - 双轴柱线图 `barChart(span:7, dualAxis:true)`：每条系列显式声明 `kind:"bar"|"line"` 与 `axis:"primary"|"secondary"`，所绑结果字段必须带 `unit`，且不可同时声明 `order`；
  - 饼图 `pieChart(span:5)`：环图半径填百分比字符串（如 `ring:"55%"`，禁止填布尔值），表格图例用 `legend:{type:"table",columns}`；
  - 条件显隐：按筛选类型选 `part`——**维度筛选器**切换口径（如商务/合同）必须写 `visibleWhen: { "filter": "biz-caliber", "part": "values", "op": "containsAny", "values": ["合同"] }`；**布尔开关**写 `visibleWhen: { "filter": "key-only", "part": "value", "op": "eq", "value": true }`（详见 `specs/formats-and-conditions.md`）；
  - **跨组件联动配方（页头切口径 + 卡内切站点）**：全局口径筛选挂 `iocHeader.props.filterIds` 并由各分区 `section.visibleWhen`（`part:"values"` + `containsAny`）控制显隐；若多张 `compositeCard` 均需内部按钮切站点，须为每张卡各声明一个独立 `filterId`（同一 `filterId` 整页只能有一个 `filterGroup`）；
  - 多语言：根级声明 `i18n:{defaultLocale:"zh-CN",locales:{"en-US":{messages:{...}}}}`。
- **关联字典**：`specs/filters-and-params.md`、`specs/formats-and-conditions.md`、`schemas/components/barChart`、`schemas/components/pieChart`。
