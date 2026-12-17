# 页面数据源与查询协议（`packages/page/src/query`）

定义页面数据源类型、依赖拓扑分析、结果字段契约归一化、查询错误分类与数据快照类型，供统一运行时、数据执行层与校验内核共同消费。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 数据源联合类型与模式判定 | `data-source.ts`、`query-primitives.ts`、`dqe-object.ts` | 严格区分 `inline`、`query`、`pagedJoin`、`pagedUnion` 四类数据源。 |
| 依赖图与影响传播 | `data-source-references.ts`、`query-dependencies.ts`、`query-result-limits.ts` | `resultSourceIds` 决定执行前置；`definitionSourceIds` 仅传播条件失效，绝不反向拉起无关成员执行。 |
| 筛选绑定、条件分支与选择变体 | `query-bindings.ts`、`query-binding-when.ts`、`query-selection.ts`、`selection-variants.ts`、`query-time.ts` | 条件分支按声明顺序确定性求值，不隐式改写原始请求体。 |
| 结果行归一化与数据快照契约 | `result-field-contract.ts`、`query-rows.ts`、`display-query-rows.ts`、`snapshot.ts`、`snapshot-types.ts`、`query-error.ts` | 错误分类严格限定于 `QUERY_ERROR_CODES` 闭集；归一化错误不回显业务行值。 |
| 组合查询源与分页合并源协议 | `paged-join.ts`、`paged-join-view.ts`、`paged-join-compute.ts`、`paged-union.ts`、`paged-union-identity.ts` | 成员普通结果与组合视图归属分离；来源行键组合唯一可逆。 |
| 查询结果筛选与候选声明 | `query-result-where.ts`、`source-candidates.ts`、`query-output-measures.ts` | `where` 深度与叶节点受显式常量上限约束。 |
