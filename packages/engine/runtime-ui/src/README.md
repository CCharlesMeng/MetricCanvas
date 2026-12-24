# 统一运行时的页面装配

`RuntimeView.svelte` 挂载页面，`RuntimeSurface.svelte` 组合会话和交互，`RuntimeSection.svelte` 布置分区并调用组件渲染入口。`types.ts` 声明 `RuntimeViewProps`，`composition-types.ts` 声明挂载面与分区的组合接口。对外导出由 `index.ts`、`types.ts`、`composition.ts` 和 `browser-drill-return.ts` 维护，包外调用方使用 `@metriccanvas/engine` 的公开子路径。

| 修改目标 | 实现位置 | 需要保持的行为 |
| --- | --- | --- |
| 首屏页签与筛选初值 | [首屏状态](surface/initial-state/README.md) | 页签的显式输入与受控选择分开处理。筛选先校验输入、准备即时值，再激活会话。 |
| 页面文档、数据会话、详情和导航 | [surface](surface/README.md) | 会话绑定与销毁成对。详情保留独立的私有筛选与表格状态。 |
| 控件及已应用值的投影 | `filters/` | `filter-text.ts`、`value-sets.ts` 读取已应用值。草稿只属于控件。 |
| 分区网格、同行对齐、连接行与展开占位 | `section-layout/` | `RuntimeSection` 持有 DOM 生命周期。布局计算与观察器在该目录，`section-grid.ts` 也供组合入口复用。 |
| 组件派发、数据槽、加载与失败呈现 | [component-dispatch](component-dispatch/README.md) | 主页面、详情和导出复用同一套组件策略。 |
| 导出任务、快照与静态组件树 | `export/` | `task-lifecycle.ts` 管理任务，`export-render-state.ts` 固定渲染输入，`ExportView.svelte` 消费固定输入。报告捕获与编码见 [report-export](report-export/README.md)，表格文件交付见 [table](table/README.md)。 |

跨页页头状态由 `header-shared-state.ts`、`header-shared-adapt.ts` 与 `ioc-region-default.ts` 协作维护。地址归属在 `url-search.ts`，浏览器历史在 `browser-drill-return.ts`，挂载面的同步由 `surface/url-param-sync.ts` 执行。更改任一入口时核查主页面、详情与导出各自所需的上下文。

## 可选数据诊断

运行视图向编排会话传递可选的 `dataInspector`，由集成应用在操作区独立加载 `@metriccanvas/engine/ui/inspector` 的 `DataInspectorPanel`。传入 `reader` 和 `onclose`，编辑态可提供 `selected` 和 `locate`。默认展示全部组件，显式开启「只看选中组件」才按选择过滤。[详情](inspection/InspectionDetails.svelte) 展示经脱敏的首行结构和字段统计。传入可选的画布容器 `surface` 可双向定位。面板使用现有组件锚点计算独立高亮框的位置，不改动锚点或拦截画布点击。诊断面板使用非模态顶层浮窗，支持在选择工具条出现后重新前置。关闭面板解除订阅与定位监听。业务组件、空态和导出不依赖诊断模块。
