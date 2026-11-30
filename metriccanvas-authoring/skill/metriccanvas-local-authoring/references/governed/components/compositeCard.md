# 组件：组合卡（`compositeCard`）

- **必需配置**：无自身 `data` 槽；`props.components[]`（子组件沿用 12 列自动流网格）。
- **层次边界**：组合卡是**组件级容器**，可与其他组件在同一分区横向并排；分区级 `container: "card"` 只能纵向堆叠，二者不可混用。
- **外观与内嵌筛选**：`variant: "compact"` 启用紧凑卡面；`filterLayout` 控制卡内 `filterGroup` 排布；`dividers` 控制子组件分隔线；`titleIcon` 可选内置符号图标。
- **嵌套禁忌**：不要在 `compositeCard` 内放 `iocHeader` 或重复嵌套多余外框。
