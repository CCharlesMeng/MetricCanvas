# DQE 协议适配与数据网关（`packages/data-execution/src/dqe`）

负责生效查询到 DQE `dsl_list` 请求体的编码、HTTP 传输与调度、响应行契约归一化以及脱值查询错误分类，由 [`index.ts`](index.ts) 对外导出（并由 `@metriccanvas/engine/dqe` 兼容转出）。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 协议分发与网关构造 | `index.ts`、`dispatch.ts`、`dqe.ts` | 统一通过数据网关执行生效查询，组件与浏览器不得直连远程端点。 |
| DQE 请求编码与表头筛选下推 | `encode.ts`、`object-query.ts`、`table-filters.ts` | 不改写调用方原始查询定义；保持指标查询与对象查询编码语义独立。 |
| 响应解析与结果字段归一化 | `response.ts`、`errors.ts` | 异常按封闭 `QueryErrorCode` 分类，错误 `detail` 严禁携带业务值或上游正文。 |
| 候选值与对象列候选读取 | `filter-candidates.ts`、`full-query-candidates.ts`、`object-column-candidates.ts` | 候选查询遵守外部 `AbortSignal` 取消与超时边界。 |
| HTTP 传输、批处理与诊断记录 | `http-gateway/` | 401/403/取消/超时映射为稳定分类，不暴露凭据与响应行数据。 |

## 取数证据

启用执行观察时，传输层按阶段记录编码失败、传输失败、响应码与行数。映射层补充缺字段、类型告警及允许为空的字段计数。上游非成功码与最终采纳结果分开判断，沿用既有结果兼容逻辑。观察回调失败不改变请求结果。
