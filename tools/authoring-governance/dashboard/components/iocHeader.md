# 组件：IOC 页头（`iocHeader`）

- **唯一规范位置**：放在首 `section` 的首组件（`type: "iocHeader"`），业务属性全部写入 `props`（`identity`、`filterIds`、`filterRows`、`components`、`presentation`、`back`、`readOnly`、`note`）。
- **筛选器一致性**：`props.filterIds` 与 `props.filterRows` 中的所有筛选器 ID 必须在顶层 `filters[]` 中已声明。
- **返回与标题导航**：下钻目标页配 `props.back: "auto"`；禁止返回时配 `props.back: "none"`；标题区域下钻通过 `identity` 声明。
- **严禁旧写法**：禁止使用已废弃的根级 `iocHeader` 或 `dashboardToolbar`。
