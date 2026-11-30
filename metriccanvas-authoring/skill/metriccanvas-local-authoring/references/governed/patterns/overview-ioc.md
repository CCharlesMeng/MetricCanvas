# 范式：IOC 概览页（Overview / IOC）

- L1 黄金示例：[golden-dashboard-ioc-overview.json](../examples/golden-dashboard-ioc-overview.json)
- 关键结构：首 section 首组件 `type:"iocHeader"`（禁止废弃根级 `iocHeader`）+ `compositeCard` 组合卡（内嵌 `metricCard`）+ `tabContainer` 混合内容（表格与图表）+ 表格行下钻 `navigate`。
- 关联规则：`components/iocHeader.md`、`components/metricCard.md`、`specs/interactions-and-export.md`
