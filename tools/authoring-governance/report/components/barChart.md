# 组件：柱状图 / 混合柱线图（`barChart`）

- **必需配置**：`data.main` + `props.categoryField`（不是 `xField`）+ `props.series[]`（可选 `title`）。
- **单柱排序**：`order: { field, direction: "asc"|"desc" }`（不是 `categoryOrder`）。
- **混合柱线双轴**：声明 `dualAxis: true` 时，每条系列必须写 `kind: "bar"|"line"` + `axis: "primary"|"secondary"`，且所绑度量字段必须在数据源契约声明 `unit`；双轴不可同时声明 `order`。
- **样式与可选属性**：`horizontal`、`stacked`、`rounded`、`showValueLabels`、`showSegmentLabels`、`showStackTotalLabels`、`variant`、`categoryLabels`、`emptyBehavior`、`actions`、`echartsOption`（详见 `schemas/components/barChart`）。
