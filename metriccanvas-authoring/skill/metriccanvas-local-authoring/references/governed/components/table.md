# 组件：表格（`table`）

> 职责边界：仅说明 `table` 组件自身 `props`；多源关联/合并规则见 `specs/data-sources.md`。

| 能力 | 正确配置 | 常见禁忌 |
| :--- | :--- | :--- |
| 后端分页 vs 本地分页 | 后端：`pagination:{mode:"query"}` + 数据源 `ordering`；本地：`pagination:{mode:"local",pageSize}` + `defaultSort` | 后端分页下禁止写 `props.defaultSort` |
| 全表搜索 | 固定字段集合：`toolbar.search.fields`；带切换器或跨槽搜索：`toolbar.search.options` + `defaultValue` | 仅填有真实 `queryField` 的字段；多字段 OR 依赖网关 `encodeSearch` |
| 列头筛选 | `filterable:{mode:"select",showSearch,showSelectAll,defaultValues}` | 属性名是 `showSearch`，不是 `searchable` |
| 趋势箭头与固定列 | `arrowRule:{mode:"sign",positive,negative}`、`fixed:"left"`、`height`、`expand:true`、`rowNumber` | 属性名是 `arrowRule`，不是 `trendArrow` |
| 置顶汇总行 | `data` 声明汇总槽 + `props.pinnedTop:{data:"<slot>"}` + 列级 `pinnedTop.field` | 不得用当前页前端求和冒充独立汇总源 |
