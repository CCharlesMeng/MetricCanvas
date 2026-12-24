# `@metriccanvas/page`（页面协议与校验核心）

承载页面元数据的单一真源：版本策略、Zod/JSON Schema、结构与语义校验、历史兼容归一化、组件能力目录与页面参数求值。零网络请求、零 Svelte/DOM 依赖，浏览器与 Node 共用。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 对外稳定契约（集成应用可见） | [`src/index.ts`](src/index.ts) | 仅暴露文档校验、解析、参数与版本真源；禁止泄漏仓内私有辅助。 |
| 仓内共享内部契约 | [`src/internal.ts`](src/internal.ts) | 聚合 [`src/internal-runtime.ts`](src/internal-runtime.ts) 与 [`src/internal-design.ts`](src/internal-design.ts)；对外公开包不得重导出。 |
| 源码子域导航与模块分工 | [`src/README.md`](src/README.md) | 历史字段只在 `normalize/compatibility.ts` 归一化；版本真源只在 `version-bounds.ts` / `version.ts`。 |
| 校验命令行入口 | [`src/validate-cli.ts`](src/validate-cli.ts) | 复用统一 `validate` 内核，与运行时校验保持零漂移。 |

验证命令：`pnpm test packages/page`、`pnpm --filter @metriccanvas/page check`。
