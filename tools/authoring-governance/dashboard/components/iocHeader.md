# 组件：IOC 页头（`iocHeader`）

- 唯一规范位置：放在首 `section` 的首组件（`type:"iocHeader"`），业务属性全部写入 `props`（`identity`、`filterIds`、`presentation`、`back`）。
- 严禁使用已废弃的根级 `iocHeader` 或 `dashboardToolbar`。
- 下钻目标页配置 `props.back:"auto"`。
