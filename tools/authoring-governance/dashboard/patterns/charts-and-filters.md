# 范式：图表联动、条件筛选与多语言页（`charts-and-filters`）

- **克隆基线**：`examples/golden-dashboard-charts-and-filters.json`（行权规范双轴红线与卡内站点切换搭配 `examples/golden-ioc-governance-efficiency-board.json`）。
- **典型业务场景**：专项趋势与结构对比看板，含开关型条件显隐（如“仅看重点客户”切换展示隐藏卡片/列）、金额区间筛选、双轴柱线图、饼图表格图例及中英文双语切换。
- **12 列栅格与关键规则**：
  - 双轴柱线图 `barChart(span:7, dualAxis:true)`：每条系列显式声明 `kind:"bar"|"line"` 与 `axis:"primary"|"secondary"`，所绑结果字段必须带 `unit`，且不可同时声明 `order`；
  - 饼图 `pieChart(span:5)`：环图半径填百分比字符串（如 `ring:"55%"`，禁止填布尔值），表格图例用 `legend:{type:"table",columns}`；
  - 条件显隐：组件级或表格列级声明 `visibleWhen:{filter:"<id>",part:"value",op:"eq",value:true}`；
  - 多语言：根级声明 `i18n:{defaultLocale:"zh-CN",locales:{"en-US":{messages:{...}}}}`。
- **关联字典**：`specs/filters-and-params.md`、`specs/formats-and-conditions.md`、`schemas/components/barChart`、`schemas/components/pieChart`。
