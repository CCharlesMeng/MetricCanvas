# 组件：页签容器（`tabContainer`）

- **必需配置**：无自身 `data` 槽；`props.tabs[]`（每项含唯一 `id`、`label` 与 `components[]`；可选容器标题 `title`）。
- **默认页签与 URL 初始态**：`defaultTab` 必须匹配 `tabs[].id` 之一；`initialTabUrlParam` 支持通过 URL 参数指定初始激活页签。
- **布局与紧凑形态**：`contentLayout` 控制页签内堆叠排布；`variant: "compact"` 启用紧凑页签栏。
- **联动注意**：外部 `metricCard` 的 `rows[].action` 或 `button` 可通过 `selectTab: { componentId, tabId }` 切换本容器激活页签（详见 `schemas/components/tabContainer`）。
