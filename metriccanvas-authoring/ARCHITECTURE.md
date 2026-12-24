# 创作侧架构

按 [ADR-0129](../docs/adr/0129-four-artifact-product-tools-and-relay-execution.md)，MetricCanvas 只交付纯产品算法、治理知识资源与独立本地创作 Skill，不再维护旧 Python MCP 服务或仓内 Adapter 模板；Relay 侧自行拥有线上执行、身份授权、数据发现/DQE、会话状态与保存编排。

## 交付边界

| 模块 | 职责与交付形态 |
|---|---|
| `core/data/` | 纯 TS 数据上下文解析、可执行单元派生、查询准备与结果规范化 |
| `core/multislot/` | 纯 TS 组件选型、组合装配、交互与表格多槽位编辑 |
| `core/page/` | 纯 TS 页面数据扫描、局部读取、数据源构建与治理操作 |
| `core/presentation/` | 纯 TS 数值呈现与展示策略审计 |
| `contracts/` | 平台发布契约（`publication-contract.ts`）、创作轮次契约与受控导出策略 |
| `skill/metriccanvas-local-authoring/` | 独立离线本地创作 Skill（通过 `pnpm skills:pack` 打包，仅需 Node.js 22+） |

## 分发入口

- **Relay 线上交付**：运行 `pnpm relay:handoff` 构建纯 JS `dashboard` / `report` 四件套双包（`mc-content/`、`mc-content.md`、`mc-tools/cli.mjs`、`mc-tools.md`），零 Python 依赖。
- **本地创作 Skill 交付**：运行 `pnpm authoring:materialize` 同步知识与校验器，运行 `pnpm skills:pack` 生成离线归档。
