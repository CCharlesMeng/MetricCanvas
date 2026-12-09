# 组件：静态文本（`text`）

- **必需配置**：无 `data` 槽；`props.body` 或 `props.parts`（分段组合文本取值）。
- **受控语义 HTML**：`bodyFormat: "semanticHtml"` 时仅允许白名单标签与语义类（如 `detail-title`、`tone-positive`、`tone-negative`），禁止内联样式或任意 HTML；含数值高亮时使用无属性 `<data>` 标签。
- **与 `aiSummary` 分工**：普通说明/口径注释用 `text`；报告页面级或模块级 AI 摘要（无论静态预生成正文或动态生成）优先使用 `aiSummary`（模块内配 `variant: "reportInline"`，无图标、与页面级渲染一致）。
