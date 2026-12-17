# IOC 页头子域（`runtime-ui/ioc-header`）

承载 IOC 页头模型解析、筛选归位排布、旧工具栏兼容映射、吸顶外框测量、返回动作解析与代表处导航判定；不持有页面筛选会话、数据快照或跨页路由状态机。

## 权威入口

- `IocHeader.svelte` / `IocHeaderFrame.svelte`：页头纯渲染呈现与吸顶外框组件。
- `render-binding.ts`：`IocHeaderRenderBinding`（向组件派发暴露的只读渲染绑定契约）。
- `model.ts`：`resolvedIocHeader`、`ResolvedIocHeader`（页头标题、标识码、标签、事实项与布局/折叠档位投影）。
- `page-header.ts` / `filter-groups.ts`：`resolvePageHeader`、`pageFiltersReadOnly`、`selectHeaderFilters`、`placeHeaderFilterRows`、`headerFilterGroups`（页头主筛选、行排布、溢出折叠与正文筛选归属分配）。
- `render-plan.ts`：`compatibilityHeaderSection`、`leadingHeaderSectionId`（旧页头声明向首分区 `iocHeader` 组件的运行时兼容映射）。
- `back.ts` / `office-navigation.ts` / `sticky-frame.ts`：`headerBackAction`、代表处下钻目标构造与回环识别、吸顶高度观测。

## 关键不变量

1. **严禁反向耦合 `surface/`**：`ioc-header/` 禁止导入 `../surface/**`；筛选控件渲染（`controls` Snippet）与返回/导航执行由上层经 `IocHeaderRenderBinding` 注入。
2. **样式与响应式安全**：`IocHeader.svelte` 与 `IocHeaderFrame.svelte` 保留 `<svelte:options css="injected" />`；`IocHeaderFrame.svelte` 对 getter 派发属性先经 `$derived` 缓存再在 `$effect` 中读取。
3. **无副作用规划**：`page-header.ts`、`render-plan.ts`、`office-navigation.ts` 保持纯函数规划，不发起查询、不修改筛选状态或浏览器地址栏。

## 关键测试

- `packages/engine/runtime-ui/tests/layout/ioc-header-frame.test.ts`
- `packages/engine/runtime-ui/tests/layout/page-header.test.ts`
- `packages/engine/runtime-ui/tests/ioc-header-back.test.ts`
- `packages/engine/runtime-ui/tests/surface-ioc-navigation-controller.test.ts`
- `packages/engine/runtime-ui/tests/component-dispatch.test.ts`
