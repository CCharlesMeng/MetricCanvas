# 归档：已收口批次

这里放**已经收口的批次过程件**——计划、交接、grill 记录、票据实证。它们不再更新，**探索代码或架构时默认不要读**：结论已经抽进 ADR、协议文档或代码，过程件只在你要追「当时为什么这么定」时才有用。

每个批次目录有一页 `README.md` 结论页，写清三件事：这批做了什么、**最终生效的结论落在哪**、过程中被推翻的方向。**先读结论页，再决定要不要翻里面的过程件。**

归档不是删除。文件都在，git 历史也在，只是从探索路径上挪开了。被新主计划替代的旧分稿也可归档，但必须先转移未完成事项；归档只代表该记录退出执行路径，不能据此宣布外部接入或整个产品目标完成。下表「件数」统计各批次目录内除批次根 `README.md` 之外的归档文件数。

| 批次 | 时间 | 内容 | 件数 |
|---|---|---|---|
| [`poc-v0/`](./poc-v0/README.md) | 2026-08 | POC V0 端到端验收（#69）：问数全链路在受控环境成立 | 1 |
| [`research-2026-08/`](./research-2026-08/README.md) | 2026-08 | 三份未被任何决策引用的早期调研 | 3 |
| [`superpowers-specs/`](./superpowers-specs/README.md) | 2026-07 ~ 08 | 外部 skill 留下的四份设计稿，结论已进 ADR | 4 |
| [`dataset-runtime/`](./dataset-runtime/README.md) | 2026-08 | 服务端计算数据集的规划与交接，ADR-0033 已挂起该方向 | 2 |
| [`ioc-operation-map/`](./ioc-operation-map/README.md) | 2026-08 ~ 09 | IOC 作战地图：首个多页数据应用，产出 ADR-0045 ~ 0053 | 28 |
| [`wayfinder-95/`](./wayfinder-95/README.md) | 2026-09 | #95 静态平台、四交付物发包、旧链退出，产出 ADR-0066 ~ 0077 | 23 |
| [`java-page-assets/`](./java-page-assets/README.md) | 2026-09 | Java 页面资产从第一方自建转为消费集成应用接口 | 6 |
| [`metriccanvas-agent-migration/`](./metriccanvas-agent-migration/README.md) | 2026-09 | 创作链从 TypeScript 迁往 Relay + Python Tool | 3 |
| [`unified-authoring/`](./unified-authoring/README.md) | 2026-09-14 ~ 16 | 统一 Platform 创作 Skill：一个入口取代创建/修改两套流程 | 302 |
| [`authoring-tickets-126/`](./authoring-tickets-126/README.md) | 2026-09-14 起 | #126 的 20 张实施票与逐票实证 | 76 |
| [`page-time-range-proposal/`](./page-time-range-proposal/README.md) | 2026-09-16 | 显式时间区间参数提案，已被 6.6 分组参数取代 | 1 |
| [`page-params-inline-spec/`](./page-params-inline-spec/README.md) | 2026-09-17 | 参数原位引用与模板化 Spec，形状被 6.6 分组参数取代，计划从未开工 | 3 |
| [`scenario-guided-authoring-phase1/`](./scenario-guided-authoring-phase1/README.md) | 2026-09-17 | 场景参考驱动创作首期：结构与呈现已实现并验收，产出 ADR-0082 | 7 |
| [`docs-consolidation/`](./docs-consolidation/README.md) | 2026-09-21 | 过程性文档聚合瘦身：本目录、`docs/evidence/` 与 ADR 主题页都是它的产物 | 1 |
| [`initial-preview-2026-10-08/`](./initial-preview-2026-10-08/README.md) | 2026-10-08 | `initial` 首屏复用修复与部分数据提示（2026-10-08） | 1 |

## 2026-10-12整理批次

| 批次 | 整理日期 | 结论及未完成事项去向 | 移动件数 |
|---|---|---|---|
| [`2026-10-12-business-sdt-cascade/`](./2026-10-12-business-sdt-cascade/README.md) | 2026-10-12实施收口 | 商务 SDT 级联查询（Schema 6.14 / ADR-0099）本地实施结论；真实 DQE 待验 | 4 |
| [`2026-10-12-explicit-presentation/`](./2026-10-12-explicit-presentation/README.md) | 2026-10-12实施收口 | 6.16数字颜色与图表标签、本地验收；真实集成/发布未执行 | 1 |
| [`2026-10-12-table-fit-chart-distance/`](./2026-10-12-table-fit-chart-distance/README.md) | 2026-10-12实施收口 | 正常尺寸六表适配、窄屏内部滚动、数字间距修正；本地验收 | 6 |
| [`authoring-foundation-2026-09/`](./authoring-foundation-2026-09/README.md) | 2026-10-12整理 | 创作基础与公共整改历史；未验证接入已转当前待办 | 64 |
| [`page-parameters-2026-09/`](./page-parameters-2026-09/README.md) | 2026-10-12整理 | 参数阶段实现与旧规格；E1及旧页迁移未完成项另列 | 8 |
| [`ioc-planning-2026-09/`](./ioc-planning-2026-09/README.md) | 2026-10-12整理 | 旧五页计划被四页顺序替代；全量迁移仍未完成 | 3 |
| [`report-date-ui-2026-10/`](./report-date-ui-2026-10/README.md) | 2026-10-12整理 | 日期选择器与白色工具带的本地收口记录 | 87 |
| [`qiankun-planning-2026-09/`](./qiankun-planning-2026-09/README.md) | 2026-10-12整理 | 通用实现的历史计划；目标门户仍未验证 | 4 |
| [`report-dashboard-design-2026-10-12/`](./report-dashboard-design-2026-10-12/README.md) | 2026-10-12整理 | 六份分稿合并为当前主计划；生成实现未开始 | 6 |
| [`plan-cleanup-2026-10-12/`](./plan-cleanup-2026-10-12/README.md) | 2026-10-12 | 执行目录状态盘点、合并与移动审计 | 2 |
| [`platform-prototypes-2026-10-13/`](./platform-prototypes-2026-10-13/README.md) | 2026-10-13 | Platform 旧静态 HTML 原型、样式方案与旧问数占位组件归档 | 13 |

## 2026-11-28整理批次

| 批次 | 整理日期 | 结论及未完成事项去向 | 移动件数 |
|---|---|---|---|
| [`plan-cleanup-2026-11/`](./plan-cleanup-2026-11/README.md) | 2026-11-28 | Wave 1 `W1-2` 整理：归档 20 项已收口计划/历史交接（含 1 个子目录）；保留被 ADR/文档/测试引用的计划 | 22 |

## 2026-11-29收口批次

| 批次 | 整理日期 | 结论及未完成事项去向 | 移动件数 |
|---|---|---|---|
| [`architecture-governance-2026-11/`](./architecture-governance-2026-11/README.md) | 2026-11-29 | 「架构治理、AI-Native 升级与技术债清理」Wave 0 ~ Wave 4 全部合入 `main`（PR #199 ~ #216），完成阶段 4 量化复测并将维护期六条不变量固化至根目录 `ARCHITECTURE.md` | 1 |

## 2026-11-30整理批次（Wave 3）

| 批次 | 整理日期 | 结论及未完成事项去向 | 移动件数 |
|---|---|---|---|
| [`plan-cleanup-2026-11-30/`](./plan-cleanup-2026-11-30/README.md) | 2026-11-30 | Wave 3 整理：归档 36 项本仓已实现/已退出历史计划与交接，并将全部真实外部联调项统一转入 [`docs/plan/external-integration-tracker.md`](../plan/external-integration-tracker.md) | 109 |

## 2026-12-01收口批次（Wave 5）

| 批次 | 整理日期 | 结论及未完成事项去向 | 移动件数 |
|---|---|---|---|
| [`repo-architecture-governance-2026-11-30/`](./repo-architecture-governance-2026-11-30/README.md) | 2026-12-01 | 「全仓源码架构、活文档与全生命周期治理（Wave 1–5）」全部收口（PR #221 ~ #227），正式守则与自动化门禁均已固化至 `ARCHITECTURE.md`、`AGENTS.md`、`docs/onboarding.md` 与 `tools/` 门禁脚本 | 1 |

## 2026-12-02收口批次（Wave T5）

| 批次 | 整理日期 | 结论及未完成事项去向 | 移动件数 |
|---|---|---|---|
| [`test-and-example-governance-2026-12-01/`](./test-and-example-governance-2026-12-01/README.md) | 2026-12-02 | 「全仓测试体系、示例资产与 CI 分层治理（Wave T1–T5）」全部收口（Wave T1 PR #228 ~ Wave T4 PR #239 + Wave T5），正交五层测试宪法、0 孤儿零黑洞分层 CI、432 域归并 Vitest、Stryker 增量变异审计与防审查死循环规则均已固化至正式文档与门禁 | 1 |

## 什么时候往这里加东西

一个批次收口时做三件事，缺一件就不算收口：

1. **抽结论**——把仍然生效的裁决写进 ADR 或正式协议文档，过程件里不留唯一副本；
2. **写结论页**——照上面三段式写一页 `README.md`；
3. **收口过程件**——新产生的实证、证据 JSON 和运行附件只留本地，按 [提交内容与文件体积](../../AGENTS.md#提交内容与文件体积必选) 控制交付；归档已有文档时核对消费者并修复引用，不把本地附件一起提交。

被 ADR 正文或代码当**论据**引用的历史报告见 [`docs/evidence/`](../evidence/README.md)。这解释现存记录的分类；新增附件仍须按仓库提交规则处理。
