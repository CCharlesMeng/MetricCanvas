# 组件：柱状图 / 混合柱线图（`barChart`）

- **必需配置**：`data.main` + `props.categoryField`（不是 `xField`）+ `props.series[]`。
- **竖柱 vs 横向条形**：离散类别 `> 10` 个或最长类目名 `> 6` 个汉字时优先声明 `horizontal: true`。
- **长表动态分组/堆叠**：单源长表声明 `props.seriesField` 指向分类维度、`series` 仅放 `1` 个字段度量，支持分组与 `stacked: true`（仅非负可加总指标）；不与 `dualAxis` / `order` / 混合系列 / `variant` / `aggregate` 同用；严禁在字段绑定使用 `match`。
- **单柱排序**：`order: { field, direction: "asc"|"desc" }`（不是 `categoryOrder` 或 `by`）。
- **混合柱线双轴**：声明 `dualAxis: true` 时，每条系列必须写 `kind: "bar"|"line"` + `axis: "primary"|"secondary"`（不是 `type`/`right`），且所绑度量字段必须在数据源契约声明 `unit`。
- **互斥禁忌**：混合双轴（`dualAxis: true`）或 `seriesField` 不可同时声明 `order`；参考常量线使用 `series[].value`（与 `field` 互斥）。
- **常用开关**：`horizontal`、`stacked`、`rounded`、`showValueLabels`、`showSegmentLabels`、`showStackTotalLabels`、`echartsOption`（仅受控扩展）。
