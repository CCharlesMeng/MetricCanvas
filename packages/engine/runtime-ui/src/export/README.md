# 导出基础设施子域（`runtime-ui/export`）

承载导出任务生命周期、冻结渲染输入投影与静态导出组件树，为报告 PDF/PNG 导出（`../report-export/`）与表格 Excel 导出（`../table/export/`）提供共享基础契约，不负责文档捕获、位图编码或工作簿序列化。

## 权威入口

- `task-lifecycle.ts`：`createExportController`、`ExportTaskState`（单任务并发互斥、取消错误归类、页面实例重置时的代次隔离与中止）。
- `export-render-state.ts`：`ExportRenderState`、`SUMMARY_EXPORT_CAPTURE`、`exportComponentData`、`exportComponentSnapshot`、`exportComponentMap`（基于已冻结的筛选、数据快照与表格视图执行导出投影）。
- `ExportView.svelte`：静态导出组件树，消费冻结后的 `ExportRenderState` 并配合 `../report-export/export-mount-plan.ts` 分步挂载。

## 关键不变量

1. **严禁反向耦合 `surface/`**：`task-lifecycle.ts` 与 `export-render-state.ts` 保持零 `surface/` 依赖，严禁反向导入 `surface/` 的控制器或页面生命周期状态机；`ExportView.svelte` 仅复用 `../surface/context-keys.ts` 的只读上下文键 `PRESENTATION_CONTEXT`，不得读取或驱动任何挂载面会话状态。
2. **只读冻结输入**：`ExportView.svelte` 仅消费冻结后的 `ExportRenderState`，导出渲染路径不发起查询、不改写筛选状态或表格视图，并保持 `<svelte:options css="injected" />` 样式隔离。
3. **取消与代次隔离**：页面实例重置时必须中止在途任务并忽略旧代次的迟到状态回写。

## 关键测试

- `packages/engine/runtime-ui/tests/table-export/export-render-state.test.ts`
- `packages/engine/runtime-ui/tests/surface-export-controller.test.ts`
- `packages/engine/runtime-ui/tests/export-mount-plan.test.ts`
