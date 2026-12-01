# 组件：字段文本（`fieldText`）

- **必需配置**：`data.main` + `props.field`（指向结果字段契约中的文本或语义 HTML 字段；可选标题 `title`）。
- **展示形态（`variant`）**：`plain`、`quote`、`narrativeShort`、`narrativeMeeting`、`narrativeRisk`、`narrativeProgress`。
- **与 `text` 的区别**：`fieldText` 动态消费数据源字段；静态口径文案或仅引用参数/筛选值的文本使用 `text`（详见 `schemas/components/fieldText`）。
