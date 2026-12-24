# 页面数据执行

与浏览器引擎共用已有页面的参数物化、生效查询、查询结果绑定和DQE归一化。Node.js 22+可单独安装，依赖只有页面协议；不需要Svelte或ECharts。

```ts
import { createPageDataExecutor } from '@metriccanvas/data-execution';
import { createDqeGateway } from '@metriccanvas/data-execution/dqe';

const executor = createPageDataExecutor({
  gateway: createDqeGateway({ endpoint: trustedEndpoint, headers: trustedHeaders })
});
const filledMetadata = await executor.execute(metadata);
```

输入 `metadata` 是已填写本次 `params` 的完整页面文档。每次执行都重新取数，旧 `source.initial` 不参与本轮查询依赖。输出保留查询定义和 `compute`，并回填满足条件的初始行。普通查询回填查询字段对应的原始行，组合查询源回填最终投影和默认视图。单个查询失败时通常保留旧初始行。候选校验失败、查询需要动态上下文或表头默认筛选由上游执行等情形会清除不再可信的初始行。

[一次性执行](src/query/source-scope.ts)按默认页签确定组件需求，也读取未直接绑定组件的独立辅助源和快照模式详情所需的数据。仅供组合定义使用的成员不单独执行普通查询。查询模式详情按点击上下文另行读取。[统一运行时的完整导出](../engine/runtime/src/export-snapshots.ts)按传入页面的全部页签确定需求。读取范围仍受查询定义约束，例如业务 Top 5 只取前五条，一次性执行保留分页初始窗口，完整辅助源遵循 `resultScope`。

改变查询参数时先调用 `@metriccanvas/page` 的 `resolvePageParams(metadata, values)`，再执行返回的 `document`。该步骤会清除受影响数据源及下游的旧初始行。只改展示参数时保留数据。直接改写 `params` 并保留旧初始行时，`execute` 无法识别旧数据对应的条件。

## Node程序

安装后命令为`metriccanvas-execute-page`。stdin只读完整metadata JSON，stdout只写完整metadata JSON；不可执行的页面或部署配置退出非零。源级查询失败仍按部分回填返回，退出零不表示所有源本次成功。

[命令行入口](src/program.ts)负责进程退出码和输出通道。[输入解析](src/program-input.ts)分别读取标准输入的页面文档和部署环境的网关配置。配置或输入解析失败时，标准输出保持为空，标准错误只给出固定提示。

可信部署程序按每次调用供给：

| 环境变量 | 内容 |
|---|---|
| `METRICCANVAS_DQE_ENDPOINT` | 绝对DQE执行URL |
| `METRICCANVAS_DQE_HEADERS` | 当前调用身份所需请求头的JSON对象，缺省空对象 |
| `METRICCANVAS_DQE_TIMEOUT_MS` | 可选单次HTTP超时，单位毫秒；缺省为180000（180秒） |

`createDqeGateway` 的普通查询批次及维度候选值请求默认和最短超时均为 180 秒，可通过可信接入配置 `timeoutMs` 延长。页面另行声明的 `pagedJoin.records.timeoutMs`、完整读取或导出预算仍独立生效；服务端及代理超时由部署环境控制。

端点、身份和命令属于可信接入配置，不来自模型或metadata。需要代理、证书或动态凭据时，程序化使用`executePageDataProgram(metadata, config)`，从`@metriccanvas/data-execution/node`导入并注入fetchImpl。

## 读取、取消与导出

`./runtime` 供同步版本的统一运行时接入[读取程序](src/source-program/README.md)、表格视图和具名算子。`inspectShape` 提供[诊断结构采样](src/query/README.md#可选执行观察)，不持有数据行。普通查询、查询结果绑定、组合查询、Node 和完整导出共用 `SourceProgram.read`。统一运行时管理页面订阅和对外发布的数据快照，`TableSession` 持有已提交视图。数据网关的 [DQE 传输](src/dqe/http-gateway/transport.ts)通过 `./dqe` 提供，`@metriccanvas/engine/dqe` 兼容转出同一实现。

- [查询执行器](src/query-runner.ts)共享在途请求及成功结果。前台查询默认不设并发上限，显式限额仍生效，后台预加载空闲时串行执行。最后一名消费者退出时，移除排队请求或取消在途请求并释放调度名额。已取消的请求不计入查询并发限额，迟到的回执不能覆盖同键新结果。
- 读取被外部取消时，`SourceProgram.read` 抛出关联信号的原始取消原因，停止发布进度和后续快照。消费者主动结束迭代时，读取程序释放本次订阅。启用进度回调不改变这些语义。
- `distinct` 遇到同键多行字段值冲突时，错误快照和日志说明冲突原因，保留数据源定位信息，省略业务键值。
- [完整读取](src/source-program/range-policy.ts)默认限制为 10,000 行和 5 分钟，可通过 `completeReadMaxRows`、`completeReadTimeoutMs` 调整。统一运行时的导出准备时限为 30 分钟。[表格导出](../engine/runtime-ui/src/table/export/prepare.ts)显式传入 `EXPORT_MAX_ROWS`（`Infinity`），仍受单次请求、业务窗口及组合查询策略的约束。

真实行域覆盖、粒度、DQE 排序、计数与编码补列需要在实际接入环境中验收。DQE 仿真仅验证本地执行链路。
