# 工作台数据源工作室（DataSource Studio）

`DataSourceStudio.svelte` 装配组件无关的数据源检查与配置弹窗，`data-source-dependencies.ts` 构建全页数据源依赖图（含组件槽位、筛选候选、表格行展开、AI 总结、详情视图与衍生源传递闭包），`data-source-edit-scope.ts` 基于该依赖图计算显式编辑作用域并执行按路径拆离，`data-source-studio.ts` 负责数据槽与摘要检查，`data-source-mutations.ts` 执行指标、维度、明细列、过滤排序与公式列的纯函数改写。

| 修改目标 | 实现位置 | 需要保持的行为 |
| --- | --- | --- |
| 数据源分类、共享隔离与筛选绑定 | `data-source-dependencies.ts`、`data-source-edit-scope.ts`、`data-source-studio.ts`、`data-source-types.ts`、`data-source-composite.ts` | 准确区分指标表、对象表、组合查询/分页合并源与内联页面数据源；底层依赖事实统一由 `data-source-dependencies.ts` 提供。共享数据源默认只读锁定，须显式二选一（「拆出独立副本仅改当前组件」或「确认修改共享源」）；确认态严格绑定到当前草稿、定位与来源，`open` 或 `scope` 变化后重置；下钻拆离仅复制从所选槽至当前成员的依赖路径，未复制成员继续独立受保护。 |
| 指标、维度、明细列与公式列改写 | `data-source-mutations.ts` | 写入 `type: "money"` 字段必须显式携带 `currency: "CNY" \| "USD"` 并强制 `role: "measure"`，缺币种时显式拒绝而不猜币种；删除字段前检查计算步骤与组件引用；出口统一走 `projectCanvasDraft` 整页校验。 |
| 候选字段发现与上下文合并 | `data-source-context.ts` | 合并集成门户 `dataContext`、当前页面数据源与本地预览候选，采集页面字段元数据时保留 `currency`、`role` 与 `defaultFormat`。 |
| 候选草稿真实数据网关验真 | `data-source-verify.ts` | 提交整份候选工作副本试跑；工作副本、数据源、数据网关变化或弹窗关闭时立即取消在途请求，已取消结果不得回写状态。 |
| 查询、筛选排序、公式与多表 UI | `DataSourceStudio.svelte`、`DataSourceQueryEditor.svelte`、`DataSourceFieldGroupCard.svelte`、`DataSourceFilterSortPanel.svelte`、`DataSourceFormulaEditor.svelte`、`DataSourceCompositePanel.svelte` | 视图层只收集编辑意图并交回 `onApplyDraft`，不直接修改原页面文档或绕过数据网关直连远程端点。 |

所有数据源改写保持整页契约有效，不得生成缺失 `currency` 的货币金额字段或悬空组件字段引用。

`data-source-verify.ts` 把工作台实例读取器传给单源预览。手动字段验真和刷新预览统一归入「试跑」，不覆盖当前画布状态。关闭抽屉后可从数据诊断的执行记录回看。
