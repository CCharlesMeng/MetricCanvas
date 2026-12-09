# 跨仓与外部联调待跟进台账

更新：2026-11-30。

本台账统一收拢**本仓代码实现与本地验收已完成、已合入主线，但仍需在真实外部环境或跨仓联调中补验/切换**的跟进项。对应历史设计与实施计划已按 [计划目录寿命判据](README.md#四种寿命四个去处) 归档至 [`docs/archive/plan-cleanup-2026-11-30/`](../archive/plan-cleanup-2026-11-30/README.md)；**归档不代表外部联调已完成**，以下各项在取得真实环境回执前持续保持待验状态。

---

## 1. 真实 DQE 服务联调

| 待跟进项 | 本仓已收口基线 | 真实环境待验范围 | 现行协议 / 归档索引 |
|---|---|---|---|
| **多查询组合表格（`pagedJoin` / `pagedUnion`）与按需分页** | Schema 6.22 / 6.76，共享取数、默认 10/10、操作源覆盖、按页补列及本地 DQE Sim 全绿 | 真实 DQE 排序比较语义、`null` 位置、稳定有序分页、匹配计数、`total_count` 一致性与权限拦截 | [数据源协议](../page-metadata/data-sources.md)、[归档计划](../archive/plan-cleanup-2026-11-30/2026-10-29-paged-join-on-demand-pagination.md) |
| **查询结果过滤与窗口分页级联（`where` / 任意列排序）** | Schema 6.19 / 6.20，本地执行、导出与 Skill 闭合 | 真实 DS / DQE / Relay 下游查询过滤与窗口分页联调 | [查询绑定](../page-metadata/queries-and-bindings.md)、[归档计划](../archive/plan-cleanup-2026-11-30/2026-10-14-query-result-page-input.md) |
| **表格右上角全文搜索 DQE 编码** | Schema 6.21，搜索草稿隔离、防抖提交与 Excel 导出 | 真实 DQE 文本包含搜索编码接缝与性能 | [表格协议](../page-metadata/components/table.md)、[归档计划](../archive/plan-cleanup-2026-11-30/2026-10-14-table-search-excel-export.md) |
| **表格列候选值与去重查询编码** | `encodeColumnCandidates` / `fullQuery` 双路径、保留 `NO_PERMISSION` 非空消费与分页搜索 | 真实 DQE 聚合去重编码、权限边界与大候选集分页表现 | [集成应用契约](../host-contract.md)、[DQE 说明](../archive/plan-cleanup-2026-11-30/table-column-candidates/dqe-handoff.md) |
| **表格列条件显隐与表头筛选 URL/默认值初始化** | Schema 6.62 / 6.82 / 6.85，列投影、会话调和与冻结导出 | 真实业务原件页面与生产 DQE 联动实测 | [表格协议](../page-metadata/components/table.md)、[归档计划](../archive/plan-cleanup-2026-11-30/2026-11-04-table-header-filter-url-initialization.md) |
| **表格层级行展开（父子联动与完整子表导出）** | Schema 6.70，受控候选校验与行内隔离展开 | 真实 DQE / Relay 权限下的父子定位查询与导出完整性 | [ADR-0123](../adr/0123-explicit-hierarchy-selection-and-complete-child-export.md)、[归档计划](../archive/plan-cleanup-2026-11-30/2026-10-27-hierarchical-row-expansion.md) |
| **partner-health 组织并集与缺项求和** | 本地 DQE Sim 与页面试验场验收通过 | 真实 DQE 返回字段空值与缺项聚合核验 | [归档方案](../archive/plan-cleanup-2026-11-30/2026-10-29-partner-health-union-and-missing-scores.md) |
| **共享页面取数核心接入** | `@metriccanvas/data-execution` 浏览器与 Node 共用 | 真实 Relay / DQE 生产网关接线验证 | [ADR-0105](../adr/0105-shared-page-data-execution-and-initial-consumption.md)、[归档计划](../archive/plan-cleanup-2026-11-30/2026-10-14-shared-page-data-execution.md) |

---

## 2. 真实 Relay 与创作基线采用

| 待跟进项 | 本仓已收口基线 | 外部待验 / 采用范围 | 现行入口 / 归档索引 |
|---|---|---|---|
| **四项交付物与 Relay 集成（产品 + 创作整合）** | `report`/`dashboard` 纯 JS 零 Python 四项双包（`pnpm relay:handoff`）已完成本地门禁与 `tests/profile-pack.test.ts` 校验，旧 Python `tools/relay-reference/` 已清理退场 | Relay 仓采用纯 JS 四项独立分发产物、真实 MCP/鉴权/状态 CAS/保存与回退联调 | [双包拆分计划](2026-11-30-authoring-profile-split-and-example-governance.md)、[Relay 对接指南](../integrations/relay-dashboard-skill-integration-guide.md)、[归档方案](../archive/plan-cleanup-2026-11-30/2026-11-02-product-relay-evolution.md) |
| **MC 内容包完整性与外部部署** | `tools/mc-content/` 生成与本地分发闭合 | 外部 Relay 通道权限、归档消费及部署实测 | [local-authoring 维护约定](../agents/local-authoring-skill-maintenance.md)、[归档交接](../archive/plan-cleanup-2026-11-30/2026-10-24-layout-standards/relay-delivery-handoff.md) |
| **创作契约可靠性（A/D/E 证据）与创作基线内部接入（F01–F08）** | 本仓公共校验、查询诊断与安全模块身份完成 | 部署侧 A/D/E 实证、内部 Adapter 联调、F01–F08 授权/保存/预览及旧页盘点 | [创作基线归档](../archive/plan-cleanup-2026-11-30/authoring-current-status.md)、[可靠性归档](../archive/plan-cleanup-2026-11-30/2026-10-27-authoring-contract-reliability.md) |

---

## 3. 真实 CloudIOC、IOC 公共页头与权限显隐

| 待跟进项 | 本仓已收口基线 | 外部待验范围 | 现行入口 / 归档索引 |
|---|---|---|---|
| **IOC 公共页头（B0–B5）** | B0–B5 本地实施完成（B5 收窄为显式跨页传值、不自动恢复；B6 挂起），已迁移为 section 首组件 `iocHeader` | 真实 DQE / CloudIOC / Relay 接线，及存量 IOC 业务页逐页迁移核验 | [IOC 页头协议](../page-metadata/components/iocHeader.md)、[归档主计划](../archive/plan-cleanup-2026-11-30/2026-10-16-ioc-header-feature-plan.md) |
| **已有权限下的页面显隐与区域联动** | Schema 6.34，Chrome 本地回归与安装验收通过 | Edge 浏览器兼容性与真实内网权限事实输入联调 | [条件显隐协议](../page-metadata/conditions.md)、[归档方案](../archive/plan-cleanup-2026-11-30/2026-10-15-page-visibility-and-region-interactions.md) |

---

## 4. 真实云宝 AI 总结与内网盘古对话部署

| 待跟进项 | 本仓已收口基线 | 外部待验 / 实施范围 | 现行入口 / 归档索引 |
|---|---|---|---|
| **Report AI 总结接入真实云宝 SSE** | `packages/engine/runtime-ui/src/ai-summary/` 全链路与本地 Mock 完成 | 在 `adapters/yunbao-assistant.ts` 替换真实内网云宝 SSE 端点、鉴权与错误恢复联调 | [AI Summary 交接](../../packages/engine/runtime-ui/src/ai-summary/README.md#云宝助手开发交接)、[归档主计划](../archive/plan-cleanup-2026-11-30/2026-10-22-report-ai-summary.md) |
| **内网盘古对话部署兼容迁移** | 平台公共接口增量（`props.readPanguDeployment` 与完整 `dialogueAdapter`）已交付 | 内网部署项目现场切换与验收回执 | [盘古开发说明](../pangu-development.md)、[归档同步方案](../archive/plan-cleanup-2026-11-30/2026-10-16-intranet-dialogue-sync.md) |

---

## 5. 目标门户微前端接入与外部发布复验

| 待跟进项 | 本仓已收口基线 | 外部待验范围 | 现行入口 / 归档索引 |
|---|---|---|---|
| **目标门户（qiankun）微前端接入** | 通用 HTML 微前端生命周期与候选加载器本地构建/验证通过 | 目标生产集成门户实装、路由协调与真实服务联调 | [集成应用契约](../host-contract.md)、[归档接入状态](../archive/plan-cleanup-2026-11-30/qiankun-platform/README.md) |
| **CodeCheck 发布复验** | 本仓整改完成 | 外部发布流水线扫描与当前版本复验回执 | [归档整改记录](../archive/plan-cleanup-2026-11-30/2026-09-30-codecheck-remediation.md) |
