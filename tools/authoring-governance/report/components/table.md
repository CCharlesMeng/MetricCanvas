# 组件：报告明细表（`table`）

- **报告数据形态**：报告明细表默认消费采集时点冻结的完整数据快照，使用 `props.defaultSort` + `props.pagination: { mode: "local", pageSize: 10 }`。
- **必需配置**：`data.main` + `props.columns[]`（支持字段字符串或 `{ field, format }` 绑定）。
- **常用增强**：`rowNumber` 序号列、`arrowRule: { mode: "sign", positive, negative }` 趋势箭头、`fixed` 固定列、`mergeBy` 合并单元格。
- **边界**：报告 Profile 不使用 `pagedJoin` / `pagedUnion` 后端分页联表；需多源实时后端分页时改走报表（`dashboard`）Profile。
