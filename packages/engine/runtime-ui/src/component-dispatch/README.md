# 页面组件派发

同一页面组件从数据绑定到呈现依次经过以下位置。

1. `component-render.ts` 声明数据槽与表格绑定，`component-render-state.ts` 准备本次呈现所需的状态。它们可独立测试，不导入 Svelte 组件。
2. `widget-host-state.ts` 的 `COMPONENT_HOST_POLICIES` 决定组件状态呈现策略。`WidgetHost.svelte` 呈现加载、空数据与失败状态，`retained-screen-data.ts` 负责刷新时保留可见数据的条件。
3. `plan.ts` 将组件及其上下文转为 `ComponentDispatchPlan`，`registry.ts` 绑定实际组件或组合入口。`ComponentRenderer.svelte` 消费计划，向子组件传递回调。指标行交互和页签选择分别在 `metric-row-action.ts` 与 `tab-selection.ts` 定义。

新增组件类型时同时检查组件状态呈现策略、派发计划和组件注册。使用 `packages/engine/runtime-ui/tests/component-dispatch.test.ts` 核实三处类型覆盖、组合方式和客户端、服务端编译。涉及数据保留或失败时，再核查 `packages/engine/runtime-ui/tests/components/` 中的加载、失败与绑定测试。
