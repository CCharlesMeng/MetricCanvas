# 范式：单源明细宽表与行内展开（`detail-table`）

- **克隆基线**：`examples/golden-dashboard-detail-table.json`。
- **典型业务场景**：作为概览页下钻目标页或中小规模（数百行内完整返回）台账核查页，支持本地多列默认排序、列头枚举搜索/全选筛选、正负趋势箭头、条件列显隐及点击行展开子明细表。
- **关键结构与禁忌**：
  - **本地分页排序**：完整结果集使用 `pagination:{mode:"local",pageSize:20}` + 数组形式 `defaultSort:[{field,direction}]`；若数据量大需后端查询分页，改用 `pagination:{mode:"query"}` + 数据源 `ordering`（禁写 `defaultSort`）；
  - **列定义规范**：列标题写 `columns[].title`（格式化写 `field:{field,format}`），列头筛选写 `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}`，行级过滤显隐写 `rowVisibleWhen`；
  - **行内展开互斥**：开启 `rowExpansion`（消费 `recordList` 嵌套字段或子 `query` 源，详见 `schemas/components/table`）时必须声明 `rowKey`，且禁止同时开启 `toolbar.export`。
