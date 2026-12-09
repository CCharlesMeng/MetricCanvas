# 计划目录整理结论（2026-11-30，Wave 3）

## 1. 这批做了什么

本次配合全仓架构治理 **Wave 3（新人导读与文档大扫除）**，按照 [`docs/plan/README.md`](../../plan/README.md#四种寿命四个去处) 的寿命判据，将 `docs/plan/` 中**已完成本仓实现与本地验收、已合入主线、或对应原型已退出的 36 项历史计划与交接（共 109 个文件）** 统一归档至本目录，并将所有尚未闭合的真实外部联调项（真实 DQE、Relay、CloudIOC、云宝 AI 总结、内网盘古、目标集成门户与外部发布复验）集中迁移至 [`docs/plan/external-integration-tracker.md`](../../plan/external-integration-tracker.md)。

同时同步更新了现行活跃文档（`docs/`、`docs/agents/`、`docs/adr/topics/`、`apps/platform/`、`tools/` 与 `packages/engine/widgets/prototypes/`）中指向原路径的相对链接，保证 `pnpm docs:check` 全仓零断链。

> 仍有未开工或仍在研的本仓计划（如 Wave 1–5 总计划、双包拆分与示例治理、Report/Dashboard 生成、Platform UI 页面管理、Platform 微前端二期分块、TinyVue OS 视觉复验、IOC 四页与全量迁移等）继续留在 `docs/plan/`。

## 2. 最终结论落在哪

| 归档主题组 | 现行结论与代码 / 协议 / 跟进落点 |
|---|---|
| 共享取数、多查询分页（`pagedJoin`/`pagedUnion`）、结果过滤与排序搜索导出 | [ADR-0105](../../adr/0105-shared-page-data-execution-and-initial-consumption.md)、[ADR-0106](../../adr/0106-filter-query-result-input-rows-per-binding.md)、[ADR-0107](../../adr/0107-query-page-windows-drive-result-dependencies.md)、[ADR-0108](../../adr/0108-paged-join-and-unified-source-program.md)、[ADR-0125](../../adr/0125-paged-join-query-pagination-and-member-operations.md)、[数据源协议](../../page-metadata/data-sources.md) 与 [外部联调台账](../../plan/external-integration-tracker.md#1-真实-dqe-服务联调) |
| 表格列候选、列显隐、原文容错/置顶行、行展开与表头筛选初始化 | [ADR-0113](../../adr/0113-isolated-expanded-row-tables.md)、[ADR-0114](../../adr/0114-table-column-candidates-use-matching-results.md)、[ADR-0120](../../adr/0120-table-scalar-fallback-and-independent-pinned-row.md)、[ADR-0122](../../adr/0122-table-column-visibility-and-view-reconciliation.md)、[ADR-0123](../../adr/0123-explicit-hierarchy-selection-and-complete-child-export.md)、[ADR-0128](../../adr/0128-table-header-filter-declared-defaults.md)、[ADR-0130](../../adr/0130-table-header-parameters-seed-session-view.md) 与 [表格协议](../../page-metadata/components/table.md) |
| 页面显隐与区域联动、IOC 公共页头与页内内容导航 | [条件显隐协议](../../page-metadata/conditions.md)、[IOC 页头协议](../../page-metadata/components/iocHeader.md) 与 [外部联调台账](../../plan/external-integration-tracker.md#3-真实-cloudioc-ioc-公共页头与权限显隐) |
| 图表 ECharts 隐含透传与 Tab 混合内容 | [ADR-0110](../../adr/0110-hidden-echarts-presentation-options.md)、[ADR-0116](../../adr/0116-tab-mixed-content-and-activation.md) 与 [Tab 协议](../../page-metadata/components/tabContainer.md) |
| Report AI 总结与内网盘古对话部署兼容 | [AI Summary 模块文档](../../../packages/engine/runtime-ui/src/ai-summary/README.md)、[盘古开发说明](../../pangu-development.md) 与 [外部联调台账](../../plan/external-integration-tracker.md#4-真实云宝-ai-总结与内网盘古对话部署) |
| 创作整合（产品+Relay 四项交付）、MC 内容包完整性与创作可靠性 | [ADR-0129](../../adr/0129-four-artifact-product-tools-and-relay-execution.md)、[Relay 对接指南](../../integrations/relay-dashboard-skill-integration-guide.md)、[local-authoring 维护约定](../../agents/local-authoring-skill-maintenance.md) 与 [外部联调台账](../../plan/external-integration-tracker.md#2-真实-relay-与创作基线采用) |
| 圈复杂度分批优化计划与 Platform 交互审计先行五项 | 复杂度门禁已固化至 [code-complexity.md](../../agents/code-complexity.md) 与 [Wave 1–5 治理结论](../repo-architecture-governance-2026-11-30/README.md)；Platform 多步撤销/重做纳入 [Platform UI 管理计划](../../plan/2026-10-12-platform-ui-management-implementation.md) |
| 目标门户微前端接入与 CodeCheck 发布复验 | [集成应用契约](../../host-contract.md) 与 [外部联调台账](../../plan/external-integration-tracker.md#5-目标门户微前端接入与外部发布复验) |

## 3. 过程中被推翻的方向与完整移动表

- **不再保留为执行入口的方向**：
  - `2026-10-24-agent-authoring-flow.md` 对应的独立原型目录 `apps/platform/prototypes/agent-authoring-flow/` 已在 Wave 1 清理退出源码树；
  - `2026-10-22-code-complexity.md` 的阶段性 600 行一刀切目标已在 Wave 1 升级为“逻辑圈复杂度硬门禁（`selfCC ≤ 15` / `subtreeCC ≤ 45` / 平均 `< 5`）+ 弹性行数审计提醒”；
  - 归档仅表示本仓规划文档退出日常执行目录，**所有未验的外部真实集成项均已完整转入 [`docs/plan/external-integration-tracker.md`](../../plan/external-integration-tracker.md)**。

### 旧路径 → 新路径映射表（36 个顶层条目，共 109 个文件）

| 原路径（`docs/plan/...`） | 归档路径（`docs/archive/plan-cleanup-2026-11-30/...`） |
|---|---|
| `2026-09-30-codecheck-remediation.md` | `2026-09-30-codecheck-remediation.md` |
| `2026-10-14-multi-query-table.md`、`multi-query-table/` | `2026-10-14-multi-query-table.md`、`multi-query-table/` |
| `2026-10-14-query-result-page-input.md` | `2026-10-14-query-result-page-input.md` |
| `2026-10-14-query-result-where.md` | `2026-10-14-query-result-where.md` |
| `2026-10-14-shared-page-data-execution.md` | `2026-10-14-shared-page-data-execution.md` |
| `2026-10-14-table-search-excel-export.md` | `2026-10-14-table-search-excel-export.md` |
| `2026-10-15-page-visibility-and-region-interactions.md` | `2026-10-15-page-visibility-and-region-interactions.md` |
| `2026-10-16-intranet-dialogue-sync.md`、`2026-10-31-pangu-deployment-handoff.md` | `2026-10-16-intranet-dialogue-sync.md`、`2026-10-31-pangu-deployment-handoff.md` |
| `2026-10-16-ioc-header-feature-plan.md`、`2026-10-19-ioc-header-handoff.md` | `2026-10-16-ioc-header-feature-plan.md`、`2026-10-19-ioc-header-handoff.md` |
| `2026-10-19-chart-echarts-option.md` | `2026-10-19-chart-echarts-option.md` |
| `2026-10-21-table-column-candidates.md`、`table-column-candidates/` | `2026-10-21-table-column-candidates.md`、`table-column-candidates/` |
| `2026-10-21-table-row-expansion/` | `2026-10-21-table-row-expansion/` |
| `2026-10-22-code-complexity.md` | `2026-10-22-code-complexity.md` |
| `2026-10-22-report-ai-summary.md` | `2026-10-22-report-ai-summary.md` |
| `2026-10-22-tab-mixed-content.md` | `2026-10-22-tab-mixed-content.md` |
| `2026-10-24-agent-authoring-flow.md` | `2026-10-24-agent-authoring-flow.md` |
| `2026-10-24-layout-standards/` | `2026-10-24-layout-standards/` |
| `2026-10-25-platform-interaction-audit.md` | `2026-10-25-platform-interaction-audit.md` |
| `2026-10-26-table-column-visibility.md` | `2026-10-26-table-column-visibility.md` |
| `2026-10-26-table-tolerance-and-pinned-row.md` | `2026-10-26-table-tolerance-and-pinned-row.md` |
| `2026-10-27-authoring-contract-reliability.md` | `2026-10-27-authoring-contract-reliability.md` |
| `2026-10-27-hierarchical-row-expansion.md`、`2026-10-27-hierarchical-row-expansion-handoff.md` | `2026-10-27-hierarchical-row-expansion.md`、`2026-10-27-hierarchical-row-expansion-handoff.md` |
| `2026-10-29-paged-join-on-demand-pagination.md` | `2026-10-29-paged-join-on-demand-pagination.md` |
| `2026-10-29-partner-health-union-and-missing-scores.md` | `2026-10-29-partner-health-union-and-missing-scores.md` |
| `2026-11-02-product-relay-evolution.md`、`2026-11-02-product-relay-evolution/` | `2026-11-02-product-relay-evolution.md`、`2026-11-02-product-relay-evolution/` |
| `2026-11-03-table-header-filter-defaults.md` | `2026-11-03-table-header-filter-defaults.md` |
| `2026-11-04-table-header-filter-url-initialization.md` | `2026-11-04-table-header-filter-url-initialization.md` |
| `authoring-current-status.md` | `authoring-current-status.md` |
| `ioc-content-navigation/` | `ioc-content-navigation/` |
| `qiankun-platform/` | `qiankun-platform/` |
