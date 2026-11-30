# 组件：按钮（`button`）

- **必需配置**：无 `data` 槽；`props.label`（非空文本取值）+ `props.action`（单一点击动作）。
- **支持的动作**：
  - `writeFilter`：写入指定页面筛选器（配常量 `value`，无数据行上下文不可用 `field`）。
  - `navigate`：跨页导航（`href` + 可选 `query` 参数来源 `param`/`filter`/`literal`）。
  - `openDetail`：打开页内 `detailViews` 弹窗/抽屉（`surface: "modal"|"drawer"` + `view`）。
  - `selectSectionGroup` / `scrollToSection` / `selectTab`：页内分区或页签跳转。
- **权限与显隐**：可在组件级或动作级声明 `visibleWhen` / `enabledWhen`，引用已声明筛选器或权限事实。
