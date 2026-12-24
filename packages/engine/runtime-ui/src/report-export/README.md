# 报告整页 PDF / PNG 导出（`runtime-ui/report-export`）

为报告页头的 `exportButtons`（含 `pdfExport` / `pngExport` 兼容声明）提供离线隔离的整页 PDF 分页与流式长图 PNG 编码下载，不依赖集成应用安装编码依赖或服务端无头浏览器。

## 入口与模块清单

- 视图与上下文：`report-export-context.ts`（导出上下文与文件名清洗）、`report-view.ts`（`withReportView`，准备完整数据快照并分步挂载 `../export/ExportView.svelte`）、`export-mount-plan.ts`（按组件/连接组切分导出挂载步骤，配合 `TableBody` 大表行分块让出主线程）、`report-document.ts`（创建隔离 `iframe` 与透传 `--mc-*` 变量）、`report-fonts.ts`（在导出文档间传递已注册的字体资源）。
- 捕获与调度：`report-capture-view.ts`（冻结计算样式与渐变文字）、`report-scheduler.ts`（统一按普通宏任务分片让出，避免 boosted 续体饿死心跳定时器）、`report-pdf-capture.ts`（`tools/scripts/build-report-pdf.mjs` 由 `html2canvas` 生成的受控适配器，支持隔离 iframe 原地捕获与单次协作式堆叠上下文构建）、`report-theme-properties.ts`（生成主题变量清单）。
- PDF 流水线：`report-pdf-client.ts`（大表超出首块的行在编码 iframe 加载后分块接入，避免单次 `srcdoc` 解析阻塞）、`report-pdf-pagination.ts`、`report-pdf-png.ts`、`report-pdf-protocol.ts`、`report-pdf-worker.ts`、`report-pdf-worker-entry.ts`、`report-pdf-worker-source.ts`（生成内联 Worker）。
- PNG 流水线：`report-png-client.ts`、`report-png-encoder.ts`、`report-png-protocol.ts`、`report-png-worker-entry.ts`、`report-png-worker-source.ts`（生成内联 Worker）及共用 `report-worker.ts`。

## 核心流程与关键不变量

1. **严禁反向耦合 `surface/`**：`report-export/` 禁止导入 `../surface/**`；导出所需快照、页面上下文与任务控制经 `report-view.ts` / `report-export-context.ts` 入参及 `../export/ExportView.svelte` 显式注入。
2. 点击导出时冻结当前已应用筛选与数据作用域，通过 `prepareExportSnapshots` 尝试补齐数据。每次读取将捕获的查询、筛选、取消信号和调度选项放在同一请求中。复用的 SourceProgram 由原会话负责释放。若个别数据源读取失败但点击时已有就绪或空快照，沿用对应快照并记录完整性未确认的诊断。随后在沙箱 `iframe` 独立渲染 `ExportView`。
3. `EChart` 先转为静态 `<img>` 并停用动画，再分块捕获为 `ImageBitmap` 交由内联 Dedicated Worker 编码。
   PDF 中，`capturePdfBlocks` 管理截图会话与画布，允许上一块编码与下一块绘制重叠。`transferPdfBitmap` 仅在提交同步抛错时关闭位图，转移后由 Worker 负责。父文档样式与水印不渗透进导出视图。
4. 任一页或图表失败即整体拒绝并清理 `iframe`、Worker 与 `ObjectURL`。生成产物由 `pnpm report-pdf:build` 同步、`pnpm report-pdf:build --check` 防漂移。

Report 视图、PDF 编码文档和截图副本逐级传递字体。截图器在字体就绪后计算文字边界，并使用截图副本文档创建画布、测量文字基线。页面试验场的导出保真用例使用自制测试字体检查 PDF 和 PNG 送入编码器的粗体字形数量与间距。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime-ui/tests/export-mount-plan.test.ts`、`packages/engine/runtime-ui/tests/report-image-client.test.ts`、`packages/engine/runtime-ui/tests/report-pdf.test.ts`、`packages/engine/runtime-ui/tests/report-pdf-continuous.test.ts`、`packages/engine/runtime-ui/tests/report-pdf-png.test.ts`、`packages/engine/runtime-ui/tests/report-png.test.ts`、`packages/engine/runtime-ui/tests/report-scheduler.test.ts`
- 页面样例：`/pages/report-pdf-export`、`/pages/report-png-export`、`/pages/report-png-long-export`
