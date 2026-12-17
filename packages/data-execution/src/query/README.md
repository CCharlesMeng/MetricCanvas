# 生效查询合成与作用域裁剪（`packages/data-execution/src/query`）

将页面数据源定义、筛选状态、展示输入快照与上游结果绑定合成为确定性生效查询，并完成按消费者需求的查询投影、条件交集预判与错误归类。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 生效查询合成与结果绑定注入 | `effective-query.ts`、`query-result-inputs.ts`、`period-aggregation.ts` | 上游结果集合为空时短路跳过下游执行，不逐行发起请求。 |
| 筛选初值计算与条件交集判定 | `filter-values.ts`、`intersect-filters.ts` | 相对时间表达与定稿日期在一次读取内共享同一冻结时刻；矛盾条件直接判空。 |
| 按需字段投影与执行范围判定 | `query-projection.ts`、`compute-demand.ts`、`source-scope.ts` | 仅移除无消费的独立度量，维度与显式执行根保持完整契约。 |
| 原始行回填与查询错误归一化 | `query-rows.ts`、`query-error.ts`、`query-http-error.ts` | 已分类的 `QueryError` 透传保留，取消与超时错误不降级为未知错误。 |
