# 集成应用运行配置

[运行配置读取器](src/runtime-config.ts) 每次调用只读取一次注入源，不缓存上次结果：`readPageAssetsRuntimeConfig` 仅要求非空的 `pageMetadataBaseUrl`，`readRuntimeConfig` 仅要求非空的 `dqeEndpoint`，其余可选元数据与凭据（如 `cftk`、`env`、`userNo`、`userId`、`userName`）均按需透传，不做前端鉴权门禁。

`createInjectedDqeGateway` 在发出请求时现读端点与可选 `cftk`，以 `credentials: 'include'` 直发请求；后端返回 HTTP 401/419 或既有鉴权失败码时触发可选 `requestLogin?.()` 回调。本地默认值仅供开发，不能覆盖集成应用已有配置。

验证可运行 `pnpm --filter @metriccanvas/application-runtime check` 和 `pnpm exec vitest run packages/application-runtime/tests`。
