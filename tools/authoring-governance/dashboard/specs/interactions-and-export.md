# 机制：交互、下钻、详情弹窗与导出（封闭集 4/4）

> 绑定 Schema 真源：`packages/page/src/schema/{actions,navigation,page}.ts` · 完整字典查 `schemas/shared-actions-and-charts` 与 `schemas/page-root`

## 1. 下钻导航与参数透传

- **单来源行/卡片下钻**：配置 `navigate: { href, validateTargetInputs?: true, query: { <目标参数>: { source: "row", field } | { source: "filter", id, part: "value" } | { source: "param", id } } }`。
- **多来源合并表（`pagedUnion`）分流下钻**：合并源声明 `sourceField` 并在投影中保留原始行键；列配置 `link: true` + `navigateBySource: { field, cases }` 按来源跳不同目标页。
- **页内弹窗/抽屉详情与锚点**：根级可声明复用详情视图 `detailViews` 与章节锚点 `sectionAnchors`（详见 `schemas/page-root`），组件动作通过 `openDetail: { surface: "modal"|"drawer", view | fields }` 或 `scrollToSection` / `selectSectionGroup` / `selectTab` 触发。
- **返回按钮**：下钻目标页在组件化 `iocHeader.props` 中配置 `back: "auto"`。

## 2. 表格导出与互斥边界

- `toolbar.export: { format: "xlsx", filename }` 冻结当前已提交筛选、搜索与排序视图导出；后端分页表由数据网关按完整匹配范围执行导出，且 `toolbar.export` 与行内展开 `rowExpansion` 不可同时开启。
