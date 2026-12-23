# 父子组件直接选中、调序与配置实施方案

基线日期：2026-12-23  
基线主分支提交：`bade78a06`（PR #371 合入后）  
当前状态：**Wave 1 已合入 `main`（PR #373，`a7645a914`）；Wave 2 本仓实现与本地验收已完成，准备合入 `main`**

## 1. 目标与已确认交互裁决

解决 MetricCanvas 画布与工作台检查器中父子容器组件（`iocHeader`、`compositeCard`、`tabContainer`）子节点无法选中、无法调整顺序、无法直接配置属性与数据的问题，且**保持零页面元数据 Schema 变更**（协议既有的 `components[]`、`filterIds[]`、`tabs[]` 数组顺序即为真源）。

已确认的交互模型（原型验证通过）：
1. **两段式画布钻入（方案 A）**：
   - 第 1 击选中父容器（`iocHeader` / `compositeCard` / `tabContainer`）；
   - 父容器已选中后第 2 击命中并选中内部子控件/子组件（父容器退为虚线轮廓，子节点高亮实线轮廓并出现子级浮条）；
   - 按住 `Cmd/Ctrl + 单击` 可跳过父容器一步直达子节点。
2. **筛选框与页签按钮点击策略**：
   - **筛选框/下拉框/日期控件**：默认「选中优先」——第 1 击选父、第 2 击干净选中子控件（不弹出遮挡弹层，立即可调序/拖拽/改属性）；**已选中该子控件后再次点击（第 3 击）**或切换顶部「预览」放行展开原生下拉试驾；
   - **Tab 页签按钮**：第 2 击时同时放行切换激活页签并选中该页签，确保随时可看到并钻入该页签内部子组件。
3. **侧边栏树与面包屑联动**：
   - 未选中时「全部组件」升级为可展开组件大纲树（展示 `iocHeader` 子控件、`compositeCard` 子组件、`tabContainer` 页签与页签内子组件），支持点击直达与同级 `↑/↓` 调序；
   - 选中任意子节点时检查器顶部显示面包屑（如 `页头 › 统计期间`、`组合卡 › 区域柱图`、`Tab 容器 › 合同明细 › 表格`），一键返回父级，下方直接复用组件属性/样式/数据配置能力。

## 2. 架构冲击与 5 项前置护栏

1. **热更新误重启修复**：[document-hot-patch.ts](../../packages/engine/runtime-ui/src/surface/document-hot-patch.ts) 中 `iocHeaderSemanticSignature` 与 `tabContainerPropsSemanticSignature` 须对 `filterIds`、`components`、`tabs` 按标识归一化排序，避免纯调序误判为数据语义变更导致整页重新取数与闪烁。
2. **`iocHeader` 标识映射与双模式兼容**：DOM 锚点 `data-ioc-filter` 为运行时 `filterId`（如 `mtime`/`region`/`key-national-only`），而 `props.components[]` 存控件 `id`，经 `iocHeaderControlFilterId` 双向映射；同时兼容纯 `filterIds` 声明与 `filterRows`/`overflow` 分组提示。
3. **`compositeCard` `filterLayout: "toolbar"` 前导连续约束**：开启工具栏排版时，仅开头连续 `filterGroup` 归属顶部工具栏，调序时隔离「顶栏筛选组」与「正文栅格」两组，防止误拖导致筛选掉进正文栅格。
4. **引擎 DOM 锚点轻量补齐**：仅补齐 [TabContainer.svelte](../../packages/engine/widgets/src/components/tab-container/TabContainer.svelte) 的 `data-tab-id` 与 [ComponentRenderer.svelte](../../packages/engine/runtime-ui/src/component-dispatch/ComponentRenderer.svelte) 中非 `grid` Tab 直出子组件的 `data-component-id` 包装，保持纯渲染隔离与 Embed 体积门禁。
5. **模块边界与复杂度控制**：`AuthoringSection.svelte` 不继续膨胀，子级命中、轮廓与浮条逻辑拆分为独立纯模块与子组件，守住 `selfCC ≤ 15` / `subtreeCC ≤ 45` 与公开 API 快照门禁。

## 3. 分阶段交付计划

### Wave 1：热更新修复 + 平台侧全量父子配置闭环（不改对外公开 API）
- `packages/engine/runtime-ui/src/surface/document-hot-patch.ts`：顺序无关热更新签名 + 单测回归。
- `apps/platform/src/lib/workbench/editing/`：
  - 新增 `child-locator.ts` 与统一递归寻址内核（支持 `header-control`、`composite-child`、`tab`、`tab-child`）；
  - `document-edit.ts`、`property-edit.ts`、`schema-editor.ts`、`data-source-studio.ts`、`workbench-store.svelte.ts`、`workbench-dom.ts`、`transient-page.ts` 全面支持 `childPath`；
  - `IocHeaderEditor.svelte` 升级为统一有序混排控件列表（保留混合顺序、`↑/↓` 调序、增删、钻入编辑控件标签/粒度/默认态与对应页面筛选声明）；
  - `Inspector.svelte` 升级为可展开大纲树 + 面包屑头 + 子组件完整样式/数据配置与 `DataSourceStudio` 跳转。
- 验收：`pnpm verify:fast`、`pnpm test:engine`、`pnpm test:platform`、`pnpm --filter platform check`、Platform 浏览器回归、远端 PR CI 全绿合入 `main`。

### Wave 2：引擎轻量 DOM 锚点 + 画布两段式选中与拖拽排序
- `packages/engine/widgets/src/components/tab-container/TabContainer.svelte` 与 `packages/engine/runtime-ui/src/component-dispatch/ComponentRenderer.svelte` 补齐 2 处 `data-*` 锚点。
- `packages/metric-canvas/src/`：
  - `types.ts` / `index.ts` 向后兼容扩展 `AuthoringComponentLocator.childPath`、`AuthoringChildStep` 与 `move_child` / `delete_child` 意图；
  - 新增 `child-targeting.ts`（DOM 命中解析、两段式与三击试驾路由、子级同级重排边界校验）与 `CanvasChildActions.svelte`（父虚线/子实线轮廓、子级浮条 `↑ 父级` / `←` / `→` / 调宽 / 删除与子级拖拽手柄）；
  - `apps/platform` 接入画布子级意图分发，实现画布 ↔ 侧边栏大纲树/面包屑双向实时联动。
- 验收：`pnpm sync`（刷新公开 API 快照）、`pnpm verify:fast`、`pnpm test:engine`、`pnpm test:platform`、`pnpm --filter @metriccanvas/metric-canvas check`、`pnpm packages:check`、Platform + MetricCanvas 浏览器回归、远端 PR CI 全绿合入 `main`。
