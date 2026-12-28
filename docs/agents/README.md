# 全生命周期工程治理索引

本目录维护 MetricCanvas 研发与交付的唯一真源规范；`AGENTS.md` 仅保留摘要路由与硬红线。

| 阶段 | 触发时机 | 唯一归属文档 | 核心动作与门禁 |
|---|---|---|---|
| **Stage 0：需求与设计** | 新功能、协议演进、外部设计源还原 | [领域文档](domain.md)、[Schema 最小化](page-metadata-changes.md)、[测试治理](testing-governance.md) | 对齐 `CONTEXT.md` 术语；查 ADR 现行结论；Schema 变更先给最小声明并等用户确认 |
| **Stage 1：编码前准备** | 开始或恢复开发 | [`ARCHITECTURE.md`](../../ARCHITECTURE.md)、[黄金模板](golden-templates.md)、[子代理契约](worker-contract.md)、[scoped-main-delivery](../../.agents/skills/scoped-main-delivery/SKILL.md) | `git fetch origin main` 校验基线祖先；新 worktree 跑 `pnpm authoring:materialize`；子代理首行指 `worker-contract.md` |
| **Stage 2：编码与重构** | 修改可执行代码与样式 | [R10 编码规范](coding-standard-r10.md)、[架构门禁](architecture-ratchet.md)、[领域规则与状态归属](architecture-ownership.md)、[复杂度规则](code-complexity.md)、[源码排障](source-debugging.md)、[测试治理](testing-governance.md)、[活文档](03-docs-and-onboarding.md) | 0 循环/跨层/深路径；ESLint + Prettier + `r10-v36` 硬门禁与变更文件格式校验；`selfCC ≤ 15`、`subtreeCC ≤ 45`、均值 `< 5`（单向只拦恶化）；纯渲染组件 `<svelte:options css="injected" />`；按域归并测试、单块 ≤ 100 行、禁擅改断言 |
| **Stage 3：契约与同步** | 改 `packages/page`、协议文档、公开导出、构建 Skill 或 Relay 四件套 | [两级功能验收](feature-acceptance.md)、[示例维护](playground-example-maintenance.md)、[local-authoring 维护](local-authoring-skill-maintenance.md)、[评测基线前置](skill-ds-model-acceptance.md#0-评测基线前置必选) | 改 Skill / Relay 四件套前先建评测集立基线再改后对照；一条 `pnpm sync` 刷齐契约/Skill 投影、公开 API 快照与单向台账收紧；`pages/business/**` 与 L1 黄金示例受防删保护 |
| **Stage 4：快检与按需验收** | 提交前 | [CI 与交付](ci-delivery.md)、[Embed 分发](embed-distribution.md)、[按需审查](code-review-and-retro.md)、[verify-metriccanvas](../../.agents/skills/verify-metriccanvas/SKILL.md) | 本地 30s 闭环：`pnpm verify:fast` + 定向单测 + 按需 `pnpm sync`；UI/交互改动按需浏览器试驾；高风险大重构按需 `dual-axis-review` |
| **Stage 5：交付与收口** | 提交、Push、PR 与清理 | [CI 与交付](ci-delivery.md)、[分支清理](git-cleanup.md)、[Issue 协作](issue-tracker.md)、[Triage 标签](triage-labels.md) | `--staged` 卫生与防降标检查；推 PR 挂 `gh pr merge --auto --merge --delete-branch`（或按需 `pnpm ci:wait`）；合入后清理分支与 worktree |
