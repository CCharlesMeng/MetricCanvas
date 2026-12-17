# 组合查询源执行引擎（`packages/data-execution/src/paged-join`）

执行 `pagedJoin` 组合查询源的查询规划、按稳定业务行键补列、全量匹配排序分页、记录批次读取与导出全量读取，跨浏览器与 Node 共享。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 组合视图规划与成员查询构造 | `plan.ts`、`auto-plan.ts`、`member-query.ts`、`supplement-keys.ts` | 成员普通结果与组合视图归属分离；改变组合视图不得污染独立消费者缓存。 |
| 屏幕分页与自动分页执行 | `execute.ts`、`query-page.ts`、`auto-page.ts`、`rows.ts` | 按业务行域与完整匹配排序产出当前页，不做当前页局部切片。 |
| 记录批次读取与缓存 | `records-reader.ts`、`record-batches.ts`、`record-rows.ts` | 仅在当前读取作用域内复用，切换作用域或销毁程序时须清理缓存。 |
| 完整导出、列候选与进度告警 | `export.ts`、`candidates.ts`、`progress.ts`、`warnings.ts`、`member-diagnostics.ts` | 成员诊断信息严格脱值，严禁记录业务行键或筛选取值。 |
