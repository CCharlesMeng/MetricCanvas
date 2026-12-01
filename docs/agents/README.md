# 全生命周期工程治理索引

本目录维护 MetricCanvas 的研发、契约、Skill 构建与交付规则。**同一条规则只在唯一归属文档维护**；`AGENTS.md` 与 `ARCHITECTURE.md` 仅做摘要路由与硬红线提醒，不再复制长篇正文。

## 六阶段触发与门禁总表

| 阶段 | 触发时机 | 唯一归属文档 | 核心门禁 / 交付动作 |
|---|---|---|---|
| **Stage 0：需求与设计** | 新功能、协议演进、架构重构或外部设计源还原 | [领域文档与 ADR 查法](domain.md)、[页面元数据变更与 Schema 最小化](page-metadata-changes.md)、[测试治理规范](testing-governance.md) | 对齐 `CONTEXT.md` 术语；查 ADR 现行结论；判断 SDD 判据；涉及 Schema 变更须给最小声明并等待用户确认；确定目标包、内聚子目录与正交测试归属层 |
| **Stage 1：编码前准备** | 开始或恢复任意开发任务 | [代码架构与维护者指南](../../ARCHITECTURE.md)、[黄金模板](golden-templates.md)、[子代理铁律短契约](worker-contract.md)、[scoped-main-delivery](../../.agents/skills/scoped-main-delivery/SKILL.md) | `git fetch origin main` 并校验基线祖先；新 worktree 先跑 `pnpm authoring:materialize`；预判函数分支与目录落点；派发子代理首行指向 `worker-contract.md` |
| **Stage 2：编码与重构** | 新增、修改或重构可执行源码与样式 | [源码依赖门禁](architecture-ratchet.md)、[代码复杂度规则](code-complexity.md)、[源码级排障与测试质量](source-debugging.md)、[测试治理规范](testing-governance.md)、[活文档与一致性规范](03-docs-and-onboarding.md) | 守住 0 循环/0 跨层/0 深路径导入（含 `apps/`）；守住 `selfCC ≤ 15`、`subtreeCC ≤ 45`、平均 `< 5`；源码排障先出秒级变红命令、同前提两败停手；按域归并测试、禁一 Bug 一文件与擅改既有断言；纯渲染组件带 `<svelte:options css="injected" />`；就地更新贴身 `README.md` |
| **Stage 3：契约与 Skill 构建** | 改 `packages/page`、`docs/page-metadata/`、`pages/` 推荐样例或 `local-authoring` | [本地创作 Skill 维护](local-authoring-skill-maintenance.md)、[Playground 示例维护](playground-example-maintenance.md)、[DS 模型分层验收](skill-ds-model-acceptance.md) | `pnpm authoring:contracts` 同源导出；`pnpm authoring:contracts:check` + `pnpm mc:content:coverage` + `pnpm skills:check`（默认仅验 `metriccanvas-local-authoring`） |
| **Stage 4：一致性与验收** | 编码完成、提交前 | [活文档与一致性规范](03-docs-and-onboarding.md)、[测试治理规范](testing-governance.md)、[功能与协议能力验收](feature-acceptance.md)、[Embed 分发基线](embed-distribution.md)、[页面排障交接](page-diagnostic-handoff.md)、[verify-metriccanvas](../../.agents/skills/verify-metriccanvas/SKILL.md)、[合并前双轴审查与五级反错固化](code-review-and-retro.md) | `pnpm verify:fast`（`lint` + `hygiene:check` + `architecture:check` + `docs:check` + `test:governance:check` + `floor:check`）；`pnpm complexity:check` 与 `pnpm coverage:check` 收紧台账；按包测试 + `pnpm check` + `verify-metriccanvas` 真实试驾采证 + `dual-axis-review` 独立审查 + Embed 单 JS `≤ 1 MB` |
| **Stage 5：交付与收口** | 提交、Push、PR 与批次收口 | [CI 与范围交付](ci-delivery.md)、[分支与工作树清理](git-cleanup.md)、[合并前双轴审查与五级反错固化](code-review-and-retro.md)、[Issue 协作](issue-tracker.md)、[Triage 标签](triage-labels.md) | `node tools/scripts/check-repo-hygiene.mjs --staged && node tools/scripts/check-diff-floor.mjs --staged`；核对累计范围后推送；`pnpm ci:wait <SHA>`；`gh pr merge <PR> --match-head-commit <SHA>`；清理已合并分支与 worktree；重复失误按五级反错阶梯固化并瘦身冗余文档；收口对应 `docs/plan/` |
