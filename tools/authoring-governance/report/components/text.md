# 组件：静态文本（`text`）

- **必需配置**：无 `data` 槽；`props.body` 或 `props.parts`（分段组合文本取值，可引用 `{ "param": "<id>" }`；可选 `title`、`variant`、`maxWidth`、`links`）。
- **受控语义 HTML**：`bodyFormat: "semanticHtml"` 时仅允许白名单标签与语义类（如 `detail-title`），禁止内联样式或任意 HTML；含数值高亮时使用无属性 `<data>` 标签（详见 `schemas/components/text`）。
