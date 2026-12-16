# 集成应用运行配置

[运行配置读取器](src/runtime-config.ts) 每次调用只读取一次注入源，统一处理页面元数据基址、身份、可选凭据及候选配置。页面资产读取允许缺少 DQE 端点，`readRuntimeConfig` 额外要求非空的 DQE 端点。两种读取均不缓存上次结果。

`createInjectedDqeGateway` 在发出请求时读取当前端点和身份。协议执行交给引擎的数据网关入口。本地默认值仅供开发，不能覆盖集成应用已有配置。

验证可运行 `pnpm --filter @metriccanvas/application-runtime check` 和 `pnpm exec vitest run packages/application-runtime/tests`。
