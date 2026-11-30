# 组件：字段文本（`fieldText`）

- **必需配置**：`data.main` + `props.field`（指向结果字段契约中的文本或语义 HTML 字段）。
- **展示形态（`variant`）**：`plain`、`quote`、`narrativeShort`、`narrativeMeeting`、`narrativeRisk`、`narrativeProgress`。
- **与 `text` 的区别**：`fieldText` 动态消费数据源字段（随筛选/查询结果变化）；纯静态文案或仅引用参数/筛选值的文本使用 `text`。
