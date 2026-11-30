# 组件：图表（`barChart` / `lineChart` / `pieChart`）

- `barChart` 类目轴用 `categoryField`（不是 `xField`）；单柱图排序用 `order:{field,direction}`（不是 `categoryOrder` 或 `by`），混合双轴图不可同时声明 `order`。
- `barChart` 混合柱线：`dualAxis:true` 时每条系列声明 `kind:"bar"|"line"` + `axis:"primary"|"secondary"`（不是 `type`/`right`），且结果字段必须声明 `unit`。
- `pieChart` 表格图例：`legend:{type:"table",columns:[{label,field}]}`。
