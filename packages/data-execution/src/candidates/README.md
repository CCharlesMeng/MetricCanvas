# 筛选与列头候选会话（`packages/data-execution/src/candidates`）

管理维度筛选候选、成员资格候选、源候选窗口与表格列头候选的异步拉取、作用域缓存与执行前校验，确保受控筛选在发送业务查询前完成验真。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 源候选会话与窗口解析 | `source-candidates.ts`、`source-candidate-window.ts`、`read-source-candidate-window.ts` | 候选拉取共享单次冻结上下文，会话销毁时中止全部在途请求。 |
| 候选校验与失败隔离 | `candidate-validation.ts`、`filter-candidates.ts`、`membership-candidates.ts` | 候选校验失败后标记 `candidateRejected`，严禁写入缓存或回退历史快照。 |
| 候选网关缓存与作用域键 | `candidate-session.ts`、`candidate-cache.ts` | 缓存键包含权限/展示上下文与筛选修订，跨作用域立即失效。 |
| 表格列头本地与远程候选 | `column-candidates.ts` | 本地候选排序与分页视图归一化不修改原数据快照。 |
