# 纯渲染表格组件（`widgets/components/table`）

纯渲染表格实现（全部视图组件声明 `<svelte:options css="injected" />` 以隔离 Shadow DOM 样式），只消费 `NamedDataSlots`、列配置与外部传入的 `TableViewState`，自身不发起查询也不持有查询状态。

## 目录结构与核心模块

- 顶层入口：`Table.svelte`（整表编排与告警输出）、`TableToolbar.svelte`（搜索栏与导出按钮）、`TablePagination.svelte`（总条数、页大小与跳页）。
- 表头子域：`header/TableHeader.svelte`、`header/TableHeading.svelte`、`header/TableExpandButton.svelte`、`header/columns.ts`（将递归列树展开为叶子列与多行 `thead` 网格）。
- 筛选子域：`filter/TableHeaderFilter.svelte`、`filter/ColumnCandidateOptions.svelte`、`filter/SelectAllOptions.svelte`（列头多选/全选/日期范围/数值范围/空值筛选浮层）。
- 表体子域：`body/TableBody.svelte`、`body/TableCellContent.svelte`、`body/OverflowCellText.svelte`、`body/overflow-tooltip.ts`（行渲染、复合单元格、趋势箭头、比例条与溢出提示）。
- 几何布局子域：`layout/table-layout.ts`、`layout/table-geometry.ts`、`layout/table-viewport.ts`、`layout/TableControlIcon.svelte`（列宽比例、左右固定列粘性偏移与 12 行视口高度测算）。
- 视图与行模型子域：`model/table-types.ts`、`model/view-state.ts`、`model/cell-presentation.ts`、`model/rows.ts`、`model/presentation.ts`、`model/progress-interaction.ts`（多槽行对齐、置顶汇总投影、枚举与兼容格式回退、小计/合计档位、相邻合并与渐进补列交互门控）。

## 关键不变量

1. 所有用户交互（翻页、排序、表头筛选、搜索、导出、点击选中）仅上抛回调事件，实际视图变更由外部运行时提交后再下行同步。
2. `model/rows.ts` 严格隔离明细行域与 `pinnedTop` 汇总行域，格式不兼容单元格保留原始文本展示而不破坏类型化数值。

## 验证与页面试验场样例

- 单测：`packages/engine/widgets/tests/table-columns.test.ts`、`packages/engine/widgets/tests/table-rows.test.ts`、`packages/engine/widgets/tests/table-layout.test.ts`、`packages/engine/widgets/tests/table-presentation.test.ts`、`packages/engine/widgets/tests/table-row-number.test.ts`、`packages/engine/widgets/tests/table-view-state.test.ts`
- 页面样例：`/pages/table-tiny-os`、`/pages/table-toolbar-demo`、`/pages/table-row-number`、`/pages/table-pinned-summary`
