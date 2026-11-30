# 组件：报告分析摘要（`aiSummary`）

- **形态限制**：仅用于 `layout: "report"`，通常置于报告总览或章节顶部。
- **两种正文模式**：
  - 静态/预生成正文：`props.body` 提供受控 HTML 摘要（优先展示）。
  - 受控生成模式：声明 `promptTemplate` + `relatedSections` 或 `relatedDataSources`，引用目标必须是本页真实存在的章节 ID 或数据源 ID。
- **作用域隔离**：不同章节的摘要各自声明 `scope` 与关联范围，互不干扰。
