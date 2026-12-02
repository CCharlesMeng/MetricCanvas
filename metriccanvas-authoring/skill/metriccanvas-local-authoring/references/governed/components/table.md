# 组件：表格（`table`）

> 职责边界：仅说明 `table` 组件自身 `props`；多源关联/合并规则见 `specs/data-sources.md`。

| 能力 | 正确配置 | 常见禁忌 |
| :--- | :--- | :--- |
| 后端分页 vs 本地分页 | 后端：`pagination:{mode:"query"}` + 数据源 `ordering`；本地：`pagination:{mode:"local",pageSize}` + `defaultSort` | 后端分页下禁止写 `props.defaultSort`；`sortable` 列必须落在 `ordering.sortableFields` 且 `canSelectPage:true` |
| 全表搜索 | 固定字段：`toolbar.search.fields`；切换器/跨槽搜索：`toolbar.search.options` + `defaultValue` | 仅填含真实 `queryField` 的字段；多字段 OR 依赖网关 `encodeSearch` |
| 列头筛选与条件列 | `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}`；条件显隐用列级 `visibleWhen` | 属性名是 `showSearch`（非 `searchable`）；`visibleWhen` 筛选器须在顶层声明 |
| 趋势箭头与固定列 | `arrowRule:{mode:"sign",positive,negative}`、`fixed:"left"`、`height`、`expand:true`、`rowNumber`、`mergeBy` | 属性名是 `arrowRule`（非 `trendArrow`） |
| 置顶汇总行 | 单槽：`props.pinnedTop:{data:"<slot>",followFilters?}` + 列 `pinnedTop.field`/`text`；`pagedUnion`：`props.pinnedTop:{byMember:{"<m>":"<slot>"},followFilters?}` + 列 `sum`/`ratio`/`text` | 禁止用当前页前端求和冒充独立汇总源；`byMember` 须完整覆盖合并成员且列仅用 `text`/`sum`/`ratio` |
| 行内子表格 | `props.rowExpansion:{data:{type:"recordList",field} \| {type:"query",source,filters,bindings}, table:{columns}}` | `recordList` 模式必须指向 `type:"recordList"` 嵌套明细字段；父表须有 `rowKey` 且暂不可同时开启 `toolbar.export` |
