# 表格呈现接入与 Excel 导出（`runtime-ui/table`）

将纯渲染表格组件（`widgets/components/table`）接入统一运行时：管理未提交草稿与局部视图适配、挂载行内子表格，并执行完整结果 `.xlsx` 导出。

## 入口与模块清单

- `controller.ts` / `controller-context.ts`：`createTableController`，持有搜索草稿、搜索选项与会话上下文，已提交变更统一转交 `packages/engine/runtime/src/table/session.ts`。
- `controller-candidates.ts` / `controller-interactions.ts`：驱动列候选加载、层级行归属解析、列显隐同步与渲染绑定构建。
- `pagination.ts`、`search.ts`、`state.ts`：本地/查询分页适配、本地全文搜索过滤与前端视图排序/筛选状态映射。
- `query-sort.ts`：读取 DQE 声明的默认排序方向供表头回显，不改写查询语义。
- `screen-progress.ts`：`usableTableProgress` / `progressiveSlotData`，当排序、筛选或搜索依赖未就绪列时延后行域呈现。
- `views/ExpandableTable.svelte`、`views/ScopedTableContent.svelte`、`views/TableDataDiagnostic.svelte`：行内子表格展开接入与单表诊断。
- `export/host.ts`、`export/task.ts`、`export/prepare.ts`、`export/hierarchy.ts`：导出控制注册、冻结条件并读取完整结果。
- `export/workbook.ts`、`export/workbook-sheet.ts`、`export/workbook-cell.ts`、`export/workbook-numeric-cell.ts`、`export/workbook-number-format.ts`、`export/workbook-pages.ts`、`export/workbook-hierarchy.ts`：与屏幕呈现一致的 Excel 单元格格式、多置顶汇总与层级导出编码。

## 关键不变量

1. 有效列集合与字段契约始终由页面定义和当前筛选状态实时推导，不在 UI 控制器保存第二份列状态。
2. Excel 导出由 `freezeTableExport` 在首次异步读取前冻结视图与筛选上下文。执行时保留原始条件列，写入时使用已投影的有效列，且只编码经完整性检验的完整快照（含置顶汇总与展开子表）。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime-ui/tests/table-export.test.ts`、`packages/engine/runtime-ui/tests/hierarchy-export.test.ts`、`packages/engine/runtime-ui/tests/table-state.test.ts`、`packages/engine/runtime-ui/tests/currency-presentation.test.ts`
- 页面与浏览器：`/pages/report-filters-and-queries`、`/pages/table-search-and-filters`、`apps/playground/tests/table/table-column-visibility.browser.ts`

`controller-candidates.ts` 通过当前取数程序记录列候选读取结果，仅保留字段标识、状态和数量。完整导出沿用同一程序，执行摘要进入导出分组。
