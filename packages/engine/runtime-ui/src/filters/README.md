# 页面筛选控件与纯逻辑支撑（`runtime-ui/filters`）

承载渲染期页面筛选栏、全类型筛选控件与候选值、级联、树形、期间、文本投影及值集纯逻辑。所有写操作最终经由 `../surface/filter-writers.ts` 提交至统一 `FilterState`，控件层不直接持有查询或取数流。

## 快速定位（修改目标 → 权威入口）

| 修改目标 | 权威入口 | 职责要点 |
|---|---|---|
| 筛选栏容器与控件分发 | `FilterBar.svelte`、`filter-bar.ts`、`FilterConfirmation.svelte` | 过滤 `visible: false` 隐藏声明、分发各类型筛选控件、渲染阻塞确认提示与重拉入口 |
| 维度 / 层级筛选控件 | `DimensionFilter.svelte`、`HierarchyFilter.svelte`、`HierarchyTreeFilter.svelte` | 平面单/多选、分层选择与单选层级树控件（纯渲染，声明 `<svelte:options css="injected" />`） |
| 时间 / 期间筛选控件 | `TimeRangeFilter.svelte`、`ModeTimeRangeFilter.svelte`、`PeriodFilter.svelte`、`TimePointFilter.svelte` | 日期/月份区间、多模式时间区间（日/周/月/年）、期间模式（当月/滚动 12 个月）与单时点控件 |
| 布尔 / 数值 / 搜索控件 | `BooleanFilter.svelte`、`NumberRangeFilter.svelte`、`SearchFilter.svelte` | 开关筛选、带单位与预设的数值区间筛选、自由文本搜索输入 |
| 筛选差异与文本投影 | `filter-changes.ts`、`filter-text.ts` | `changedFilters` 统一计算筛选快照差异集合（供会话绑定与表格复用）；`filterTextPage`/`periodFactPage` 投影动态标题与期间事实 |
| 级联约束与候选分页 | `cascade.ts`、`candidate-paging.ts` | 按上游筛选值构造下游候选约束与缓存键；管理大候选列表的空闲预加载、搜索、分页增量与中止 |
| 平面树与层级树建树 | `tree.ts`、`structural-tree.ts`、`hierarchy-tree.ts` | 路径分隔符平面建树、前向父链通用建树，以及单选层级树节点键与快照映射 |
| 时间上下文与待定期间 | `time-controls.ts`、`pending-period-mode.ts` | 汇总期间事实边界、日期可选性校验，以及定稿日期到达前的待定期间模式展示 |
| 本地搜索与 IOC 值集 | `inline-search.ts`、`value-sets.ts` | `inline` 数据源客户端字符串过滤；按地域候选合并内建命名值集供表格行过滤使用 |

## 关键不变量

1. **单一写入真源**：筛选控件仅通过回调上抛已选值，不维护独立于 `FilterState` 的业务真相；`visible: false` 隐藏筛选器仍参与状态与查询，仅不渲染控件。
2. **单一差异计算源**：`filter-changes.ts` 的 `changedFilters` 经 `resolveFilterValueDiff` 复用当次 `FilterState` 提交的只读原始差异，会话绑定、取数编排与表格控制器共享同一份原始差异（编排扩展失效集合前自行复制），避免同次提交重复计算。
3. **文本投影一致性**：`filter-text.ts` 仅读取已应用筛选快照与期间事实，屏幕渲染与整页/表格导出共用同一投影结果，绝不消费输入草稿。
4. **Embed Shadow DOM 样式隔离**：本目录全部 12 个 `.svelte` 控件均须首行声明 `<svelte:options css="injected" />`，样式不得向全局泄漏。
5. **纯逻辑与渲染分离**：12 个 `.ts` 模块不依赖 Svelte，可直接由单元测试与 `../surface/`、`../table/` 复用。

## 相关入口

- 页面会话与筛选写入：[surface/README.md](../surface/README.md)、[surface/initial-state/README.md](../surface/initial-state/README.md)
- 状态机真源：[runtime/filter-state/README.md](../../../runtime/src/filter-state/README.md)
