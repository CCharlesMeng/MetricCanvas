# 首屏页签与筛选初值

[页面会话](../page-lifecycle.ts)的 `run` 负责调用顺序。首屏状态随页面实例创建，切页后旧会话的回执不能激活新会话。

## 打开页面时选错了页签

先看[页面初始化](../page-document-init.ts)返回的两份值。二者用途不同，排查时要同时看。

| 观测值 | 决定位置 | 消费方 |
| --- | --- | --- |
| `initialTabs` | [initialTabsFromSearch](initial-tabs.ts) 在声明页上读取 `initialTabUrlParam`。只有唯一且存在的页签值才写入映射。 | [组件分派](../../component-dispatch/plan.ts)把它作为 `initialTab` 传给页签组件。 |
| `tabSelections` | [initialTabSelections](../../../../../page/src/components/tab-state.ts) 在可渲染页面上决定受控选择。支持恢复的容器优先读取有效的 `tab.<组件 id>`，再看显式输入、声明默认值和首项。 | [运行时上下文](../runtime-contexts.ts)提供当前选择，组件分派据此传入 `activeTab`。[会话绑定](../session-runtime-binding.ts)也把选择交给取数编排。 |

[TabContainer](../../../../widgets/src/components/tab-container/TabContainer.svelte)先使用受控选择，缺省时使用组件内的选择。[resolveActiveTab](../../../../widgets/src/components/tab-container/tabs.ts)负责校验并回退。首屏显示与首轮查询不一致时，应分别追踪这两个消费点。

## 打开页面时筛选值不符合预期

1. 在 [filter-input.ts](filter-input.ts) 查准入。严格模式会先检查详情私有筛选及地址输入。[readInitialFilterURL](../url-param-sync.ts) 读取显式值、滚动期间与待确认区域。按钮组候选校验在读取之后，宽松模式会剔除无效地址值，执行快照中的无效按钮组值会报错。
2. 在 [prepareSessionFilters](prepare-filters.ts) 查来源。执行快照提供显式值时直接使用快照，否则由跨页共享值和地址值合并，地址值优先。检查 `resolveSharedInitialFilters` 可区分同页清理与跨页适配。
3. 对照[定稿日期准备](../../../../../data-execution/src/finalization/finalization-preparation.ts)与[声明默认值](../../../../../data-execution/src/query/filter-values.ts)。首次发布的 `filterValues` 合并声明默认值和即时值。`resolveInitialNavigation` 等待所需日期，处理代表处跳转或返回用于激活的 `initialFilters`。
4. [会话绑定](../session-runtime-binding.ts)的 `activateSessionFilterState` 将 `initialFilters` 交给 `createFilterState`。若页面先显示、时间值稍后才变化，查看 [period-defaults.ts](period-defaults.ts) 的待补值集合与期间选择，以及会话绑定中的定稿日期回执和期间事实刷新。

首次显示正确、用户提交后才出错时，转查[筛选状态](../../../../runtime/src/filter-state/README.md)与[地址写回决策](../filter-search-policy.ts)。

## 验证入口

[页签输入](../../../tests/initial-tabs.test.ts)、[初值准入与期间补值](../../../tests/surface-page-lifecycle.test.ts)、[延迟回执和会话销毁](../../../tests/lifecycle/filter-session.test.ts)、[跨页共享筛选](../../../tests/lifecycle/shared-filters.test.ts)。
