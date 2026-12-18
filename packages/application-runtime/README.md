# 集成应用运行配置

[运行配置读取器](src/runtime-config.ts) 每次调用只读取一次注入源，统一处理页面元数据基址、凭据（`cftk` 或 `authToken` 至少提供一个）、可选身份（`operatorId`、`workspaceId` 均非必填）及候选配置。页面资产读取允许缺少 DQE 端点，`readRuntimeConfig` 额外要求非空的 DQE 端点。两种读取均不缓存上次结果。

`applyRuntimeAuthHeaders` 供 DQE 与 Java 页面资产请求共享，仅发送已配置的鉴权与身份头；`resolveRuntimeIdentity` 为本地草稿与会话协调提供默认作用域（缺失或失效配置返回空串）。`createInjectedDqeGateway` 在发出请求时现读当前端点、凭据并默认携带 `credentials: 'include'`。本地默认值仅供开发，不能覆盖集成应用已有配置。

验证可运行 `pnpm --filter @metriccanvas/application-runtime check` 和 `pnpm exec vitest run packages/application-runtime/tests`。
