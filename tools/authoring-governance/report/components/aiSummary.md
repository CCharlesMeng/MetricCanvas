# 组件：报告分析摘要（`aiSummary`）

- 仅用于 `layout:"report"`，位于页面或对应章节顶部。
- 支持两种模式：后端直接提供 `props.body`（HTML 正文优先展示），或声明 `promptTemplate` + `relatedSections` / `relatedDataSources` 由受控服务生成。
