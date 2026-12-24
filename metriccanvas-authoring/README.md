# MetricCanvas Authoring

本目录承接 MetricCanvas 创作侧的纯 TypeScript 核心算法、平台与创作契约，以及独立分发的本地创作 Skill。旧 Python 创作服务与旧 MC 内容包已按 [ADR-0129](../docs/adr/0129-four-artifact-product-tools-and-relay-execution.md) 正式退役，线上 Relay 交付统一使用纯 JS 四件套（`pnpm relay:handoff`）。

## 目录结构

- `core/`：纯 TypeScript 确定性创作核心（数据上下文、查询派生、多槽位组件选型与编辑、呈现审计），由 `pnpm relay:handoff` 打包为零 Python 依赖的纯 JS `mc-tools/cli.mjs`，并供本地创作工具链复用。
- `contracts/`：创作期协议与导出契约（供 `apps/platform` 工作台、`tools/authoring-governance/` 与 `core/` 消费）。
- `skill/metriccanvas-local-authoring/`：面向 Coding Agent 的独立本地创作 Skill；整目录可仓外安装，内含产品协议参考、校验与数据分析脚本，运行仅需 Node.js 22+。

## 相关文档

- [架构说明](ARCHITECTURE.md)
- [真源与派生链](SOURCES.md)
- [Relay 四件套治理目录](../tools/authoring-governance/README.md)
- [本地创作 Skill 维护约定](../docs/agents/local-authoring-skill-maintenance.md)
