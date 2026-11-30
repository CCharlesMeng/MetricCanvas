# 组件：按钮（`button`）

- **必需配置**：无 `data` 槽；`props.label`（非空文本取值）+ `props.action`（点击动作）。
- **报告常用动作**：`navigate`（携带 `href` 与可选 `query` 跳转到完整报表或关联页面）或 `writeFilter`（切换已声明的报告筛选器）。
- **约束**：报告 Profile 已裁剪 `detailViews` 与 `sectionGroups`，不在报告按钮中使用对应目标动作。
