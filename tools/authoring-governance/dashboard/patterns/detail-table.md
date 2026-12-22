# 范式：单源明细宽表与行内展开（`detail-table`）

- 基线：`examples/golden-dashboard-detail-table.json`（数百行内完整返回台账）。
- 要点与禁忌：
  - 本地分页用 `pagination:{mode:"local",pageSize:20}` + 数组 `defaultSort:[{field,direction}]`；大结果集后端分页改用 `pagination:{mode:"query"}` + 数据源 `ordering`（禁 `defaultSort`）。
  - 列标题写 `columns[].title`（格式化用 `field:{field,format}`），列头筛选 `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}`，行级过滤用 `rowVisibleWhen`。
  - 开启 `rowExpansion`（`recordList` 或子 `query` 源，见 `schemas/components/table`）必声明 `rowKey`，且禁同开 `toolbar.export`。
