# 组件：柱状图 / 混合柱线图（`barChart`）

- **必需配置**：`data.main` + `props.categoryField`（不是 `xField`）+ `props.series[]`（可选卡片标题 `title`）。
- **单柱排序**：`order: { field, direction: "asc"|"desc" }`（不是 `categoryOrder` 或 `by`）。
- **混合柱线双轴**：声明 `dualAxis: true` 时，每条系列必须写 `kind: "bar"|"line"` + `axis: "primary"|"secondary"`（不是 `type`/`right`），且所绑度量字段必须在数据源契约声明 `unit`。
- **互斥禁忌**：混合双轴（`dualAxis: true`）不可同时声明 `order`；参考常量线使用 `series[].value`（与 `field` 互斥），空数据时配 `emptyBehavior: "showConstants"`。
- **常用开关与进阶属性**：`horizontal`（横向条形）、`stacked`、`rounded`、`showValueLabels`、`showSegmentLabels`、`showStackTotalLabels`、`variant`、`categoryLabels`、`actions`、`echartsOption`（子结构查 `schemas/components/barChart`）。
