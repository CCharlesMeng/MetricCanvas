# 表格运行时（`runtime/table`）

纯 TypeScript 表格会话与子表编排内核（无 Svelte / DOM 依赖），负责将 `@metriccanvas/page` 的列显隐和查询视图契约接入统一运行时取数。

## 入口与模块清单

- `table-session.ts`：`createTableSession`，已提交表格查询状态（页码、页大小、排序、表头筛选、搜索）的唯一写入者，维护默认排序来源与请求代次（`session.ts` 仅保留过渡重导出）。
- `filter-reset-policy.ts`：`resolveTableFilterReset` / `resolvePageTableFilterReset` / `pinnedFollowSourceIds`，筛选变更触发的表格展示态重置、页码重置与置顶跟随的唯一权威策略。
- `reconcile-view.ts`：纯函数视图调和，依据有效可见列与默认规则计算下一份 `TableQueryView`，不发起请求。
- `presentation-session.ts`：`reconcileTableSources` 与表格查询策略（初始视图、自动页大小纠偏、页大小上限与组合排序校验），在捕获生效查询前完成列与默认条件同步。
- `column-candidates/column-candidate-session.ts`：按列管理表头筛选候选项生命周期；列被隐藏或移除时自动取消在途候选请求。
- `column-candidates/preload.ts`：`createCandidatePreload`，仅在可见表格渲染后于浏览器空闲时按列串行预热候选。回调执行时按最新可见顺序选择仍需读取的列，跳过已由用户打开并完成或失败的列。表格隐藏或销毁后，旧回调失效。
- `expansion.ts`：`createRowExpansionController`，按父行业务行键隔离行内子表格生命周期与私有参数输入。初始化时统一传入筛选、页面参数、变更回调、展示快照和筛选修订号，后续同步只更新当前控制器的状态。
- `folded-cache.ts`：`createFoldedTableCache`，仅缓存已完成查询的子表会话（最多 20 条），上下文或行内容变更即销毁。
- `hierarchy-selection.ts`：`resolveHierarchySelection`，通过受控候选校验与私有定位查询解析父子层级归属。

## 核心状态流与关键不变量

1. 页面条件或列显隐变化时：`reconcile-view.ts` 先于取数完成不可见列清理；仅有效视图变更才会驱动 `table-session.ts` 触发重查。
2. 行内子表格以稳定 `rowKey` 与父行内容哈希作为作用域身份；折叠仅缓存 `ready`/`empty` 会话，在途请求销毁不保留。刷新子表或子级切换父行时，复用已捕获的视图条件并将页码重置为首页。
3. 层级定位查询复用 `SourceProgram` 与候选校验，不绕过数据网关或篡改父表条件。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime/tests/table-session.test.ts`、`packages/engine/runtime/tests/table-candidates-and-search.test.ts`、`packages/engine/runtime/tests/table-joins-and-expansion.test.ts`、`packages/engine/runtime/tests/hierarchy-selection.test.ts`
- 页面样例：`/pages/table-column-visibility`、`/pages/table-row-expansion-query`、`/pages/table-hierarchy-selection`
