# 组件：独立筛选组（`filterGroup`）

- **必需配置**：无 `data` 槽；`props.filterId` 必须在顶层 `filters[]` 中已声明，且页面中至少有一个查询数据源通过 `filterBindings` 或查询模式消费该筛选器。
- **呈现方式**：
  - `display: "buttons"`（或省略）：在 `props.options` 显式列出按钮候选项 `[{ label, value }]`；对应顶层 `filters[]` 项为独立非层级维度筛选器（仅声明 `id`/`type`/`dimension`/`label`/`default`，不重复声明 `options` 或 `selection`）。
  - `display: "select"`：支持绑定顶层声明 `candidates` 的维度筛选器或内联 `props.options`。
  - `align: "left"|"right"` 控制对齐。
- **归属边界**：页级全局筛选优先挂入 `iocHeader.props.filterIds`；局部章节或 `compositeCard` 内的上下文切换使用 `filterGroup`。
