# 组件：IOC 页头（`iocHeader`）

- **唯一规范位置**：放在首 `section` 的首组件（`type: "iocHeader"`），业务属性全部写入 `props`（`identity`、`filterIds`、`filterRows`、`components`、`presentation`、`back`、`readOnly`、`note`）。
- **标准内置子控件**：`props.components` 支持 `regionFilter`（自动拥有 `region`）、`periodFilter`（自动拥有 `mtime`，支持 `precision`/`default`/`finalizationName`）与 `keyOfficeFilter`（自动拥有 `key-national-only`）；使用内置控件时无需且禁止在顶层 `filters[]` 重复声明同名 `id`；其他页面筛选通过 `filterControl` 引用。
- **筛选器一致性**：`props.filterIds`、`props.filterRows` 与 `filterControl` 引用的筛选器 ID 必须在顶层 `filters[]`（或由内置控件自动注入）中存在。
- **返回与标题导航**：下钻目标页配 `props.back: "auto"`；禁止返回时配 `props.back: "none"`；标题区域下钻通过 `identity` 声明。
- **严禁旧写法**：禁止使用已废弃的根级 `iocHeader` 或 `dashboardToolbar`。
