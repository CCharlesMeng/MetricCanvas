# 组件：表格（`table`）

> 职责边界：说明 `table` 组件自身 `props` 与列定义要点；完整嵌套字典（含 `rowExpansion`）统一查 `schemas/components/table`。

| 能力 | 正确配置 | 常见禁忌 |
| :--- | :--- | :--- |
| 列定义与标题 | `columns: [{ field: "<id>" \| { field, format }, title?: "列头" }]`；表标题/副标题用 `title`、`subtitle` | 列头属性名是 `title`（**不是 `label`**）；格式化写在 `field: { field, format }` 对象内 |
| 后端分页 vs 本地分页 | 后端：`pagination:{mode:"query"}` + 数据源 `ordering`；本地：`pagination:{mode:"local",pageSize}` + 数组 `defaultSort:[{field,direction}]` | `defaultSort` 必须是**数组**；后端分页禁止写 `props.defaultSort`；`sortable` 列须在 `ordering.sortableFields` 且 `canSelectPage:true` |
| 全表搜索与导出 | 搜索：`toolbar.search.fields` 或切换器 `toolbar.search.options` + `defaultValue`；导出：`toolbar.export:{format:"xlsx",filename}` | 搜索仅填含真实 `queryField` 的字段；多字段 OR 依赖网关 `encodeSearch` |
| 列/行条件显隐与筛选 | 列头筛选 `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}`；列显隐 `visibleWhen`；行显隐 `rowVisibleWhen` | 属性名是 `showSearch`（非 `searchable`） |
| 置顶汇总与行展开 | 置顶汇总：`props.pinnedTop:{data:"<slot>"}` + 列 `pinnedTop.field`；行展开：`rowExpansion`（须配 `rowKey`） | 禁止前端求和冒充独立汇总源；`rowExpansion` 与 `toolbar.export` 互斥 |
| 其余可选顶层 `props` | `rowNumber`、`mergeBy`、`arrowRule`、`fixed`、`height`、`expand`、`fit`、`variant`、`bottomFade`、`compoundCellLayout`、`rowKindField`、`actions` | 趋势箭头属性名是 `arrowRule`（非 `trendArrow`） |
