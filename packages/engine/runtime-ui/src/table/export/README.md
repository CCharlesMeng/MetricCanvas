# 表格 Excel 导出子域（`runtime-ui/table/export`）

承载表格完整结果的 `.xlsx` 导出：在触发瞬间冻结筛选、排序与视图上下文，拉取完整结果（含表格置顶汇总行与行内子表格层级），完成工作簿编码与本地下载或集成应用自定义交付；不管理屏幕表格草稿、翻页或候选交互（归 `../controller.ts`）。

## 权威入口

- `task.ts`：`exportVisibleTable`（唯一导出编排入口，首次 `await` 前深拷贝冻结状态并接入 `../../export/task-lifecycle.ts`）。
- `prepare.ts` / `hierarchy.ts`：`prepareTableExport`、`prepareHierarchyExport`、`abortable`（完整结果与行内子表格层级取数及完整性校验）。
- `host.ts`：`TABLE_EXPORT_HANDLER`、`TableExportHandler`、`deliverTableExport`（集成应用自定义导出适配器与本地回退交付）。
- `workbook.ts` 及 `workbook-sheet.ts` / `workbook-cell.ts` / `workbook-numeric-cell.ts` / `workbook-number-format.ts` / `workbook-pages.ts` / `workbook-hierarchy.ts`：与屏幕呈现一致的 `.xlsx` 编码、格式预算、分页切分与层级工作表生成。

## 关键不变量

1. **严禁反向耦合 `surface/`**：`table/export/` 禁止导入 `../../surface/**`；页面文档、数据流、数据网关、已应用状态快照与导出控制器均通过 `exportVisibleTable` 入参显式传入。
2. **先冻结再取数**：必须在首个异步边界前完成筛选、显示词典、排序与表头条件冻结，确保导出过程中用户继续交互不污染导出结果。
3. **呈现一致性与取消守门**：导出列投影、数值精度、币种单位与受控语义 HTML 降级与屏幕表格一致，且每步受 `AbortSignal` 守门。

## 关键测试

- `packages/engine/runtime-ui/tests/table-export.test.ts`
- `packages/engine/runtime-ui/tests/hierarchy-export.test.ts`
- `packages/engine/runtime-ui/tests/table-recovery-export.test.ts`
- `packages/engine/runtime-ui/tests/workbook-number-format.test.ts`
- `packages/engine/runtime-ui/tests/table-export/`
