# 筛选状态总线（`runtime/filter-state`）

页面级筛选条件的唯一状态源（纯 TypeScript，兼容 Svelte Store `subscribe` 契约），协调用户输入提交、级联依赖清理、候选合法性门控及 URL 双向同步。

排查首屏筛选值时，先从[页面会话的激活](../../../runtime-ui/src/surface/session-runtime-binding.ts)跟到 `createFilterState` 的第一个参数。若传入前已有偏差，回查 [prepareSessionFilters](../../../runtime-ui/src/surface/initial-state/prepare-filters.ts) 里的[声明默认值](../../../../data-execution/src/query/filter-values.ts)与[地址输入](../../../runtime-ui/src/surface/url-param-sync.ts)。严格模式下提前拒绝输入的条件见[初始筛选校验](../../../runtime-ui/src/surface/initial-state/filter-input.ts)。

## 入口与模块清单

- `../filter-state.ts`：`createFilterState`、`filterBlockedIds` 与内部 `resolveFilterValueDiff`，对外提供 `subscribe`、`commit`、`write`/`writeMany`、`blocked`、`toURL`/`fromURL`，并在同次状态提交中复用只读原始差异。
- `types.ts`：`FilterState`、`CoordinatedFilterState`、`FilterIntent`、`CommitResult` 与内部 `FilterStoreContext`。
- `commit.ts`：`applyCommitTransition`，原子处理 `set`、`clear`、`applyDraft`、`initialize`、`restore`、`reset` 事务校验与基线回退。
- `gates.ts`：维护候选回执与 `blocked()` 阻塞集合，执行 `invalidateDependents` 级联清理、交集重算与清空确认检查。
- `normalize.ts`：按声明校验与归一化维度、时间点/时间区间、数值范围与定稿边界。
- `url.ts`：纯函数 `parseFilterSearch` / `filterSearch` 与 URL 恢复求值，严格以接收页 `FilterDeclaration` 判别参数语义。

## 核心状态流与关键不变量

1. 每次变更构造全新不可变 `Map<string, FilterValue>` 并整体替换通知订阅方；单个订阅方异常被隔离捕获，不中断广播。
2. 上游筛选变更原子级联清空或收窄下游依赖项，未完成候选校验或准备期的筛选保持 `blocked()` 门控，防止失效条件发起查询。
3. URL 恢复仅解析页面已声明的筛选键，非法或越界输入拒绝生效并保留合法默认语义。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime/tests/filter-state.test.ts`、`packages/engine/runtime/tests/filter-coordinators.test.ts`
- 页面样例：`/pages/ioc-header-demo`、`/pages/report-date-filter-example`、`/pages/ioc-region-url-demo`
