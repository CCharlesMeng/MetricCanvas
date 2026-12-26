# 计划总览

更新：2026-12-26。先按下表选择任务；**`docs/plan/` 只保留未完成工作与跨仓联调台账**，已完成记录和被替代的分稿退出执行入口，必要历史依据使用归档路径或固定提交链接。这里的完成状态区分方案、本仓实现、本地验收与真实集成，不按文档日期或旧勾选推断生产完成。编写页面优先使用[现行文档导航](../README.md)，计划中的提案不作为字段契约。

## 当前在研与未开工计划

| 主题 | 当前状态 | 唯一主入口及剩余工作 |
|---|---|---|
| 创作 Skill 维护瘦身、Chart 调优与纯 TS 评测演进 | Wave 0–4 本仓实现与本地/Helium 回归验收完成，待提交合入 | [实施方案](2026-12-26-authoring-skill-maintenance-and-eval-evolution.md)：Wave 0 清理旧 Python/文档双轨幻觉、Wave 1 JIT 报错导航与两档 `fixOptions`、Wave 2 Chart/`echartsOption` 容错与 `chart.patch` 糖衣、Wave 3 TS `relay-eval` 切片评测与消融剪枝、Wave 4 无状态策略层 |
| 统一数据诊断（运行态与 Platform 编辑态） | 本地验收中 | [设计与实施计划](2026-12-24-unified-data-inspector.md)。两态共用执行事实、诊断判定与独立面板，[Relay 快捷修复对接方案](2026-12-24-data-inspector-relay-repair.md) 待评审，含并行会话提示词 |
| Platform 侧边编辑器协议映射与体验治理（Phase 1–3） | 本仓实现与本地验收完成（[ADR-0134](../adr/0134-platform-inspector-semantic-mapping-and-governance.md)），待合入 PR | [实施方案](2026-12-23-platform-inspector-governance-mechanism.md)：`packages/page` 以 `z.registry()` 导出纯领域 `ComponentFieldManifest`，`apps/platform` 建立按组件 203 字段编译期穷尽账本、确定性 `SemanticKind` 控件编译器、覆盖率单向棘轮、统一 `CollectionEditor` 骨架、可选脱敏逃逸/撤回端口与 20/20 类 Kitchen-Sink 浏览器体验门禁 |
| IOC 页头筛选顺序治理、`currencyFilter` 沉淀与 `[titleTip]` 对齐（Wave 0–4） | 本仓实现与本地验收已完成，待合入 PR | [实施方案](2026-12-23-ioc-header-order-and-currency-control.md)：新增 Schema `6.153` `currencyFilter` 内置子控件、建立页头顺序单一真源并落地 1B 分级 Lint（前段 `warnings` 硬阻断 / 后段 `advisories` 软提醒留例外出口）、`IocHeader.svelte` `[titleTip]` 紧跟标题对齐，以及 Skill/治理卡/Relay Eval 去术语化统一 |
| 父子组件直接选中、调序与配置（Wave 1–2） | Wave 1 已合入 `main`（PR #373）；Wave 2 本仓实现与本地验收完成 | [实施方案](2026-12-23-parent-child-component-authoring.md)：热更新调序免重查、分层 `childPath` 寻址、侧边栏大纲树与面包屑、`iocHeader`/`compositeCard`/`tabContainer` 子节点配置与混排、以及画布两段式点击钻入与子级拖拽排序 |
| 系统性国际化架构与存量清零（Wave 1–4） | 方案已确认，工作树实施中 | [系统性方案](2026-12-08-systematic-i18n-architecture-and-rollout.md)：打通 `@metriccanvas/ui` 独立 Locale Context、组合式单位解析引擎（补齐 `位` 等量词）、强类型分域词典与结构化错误映射、Excel/PDF/PNG 冻结导出上下文、数据网关 `locale` 透传与缓存隔离，以及 `pnpm i18n:literals:check` 硬编码中文棘轮与 Schema 遍历覆盖护栏 |
| Data Agent 能力升级、Skill 流程与 EDD 评测体系 | MC 侧 `MC-1`–`MC-6` 本仓实现与本地验收完成；Relay 独立交接单已生成待排期联调 | [总规格](2026-12-08-data-agent-edd-and-authoring-workflow-spec.md)、[Relay 独立交接单](2026-12-08-relay-edd-and-workflow-handoff.md)：已落地火山引擎「三层 × 三维」EDD 评测引擎、Stage 6 确定性质检、Skill 7 阶段流程与参考索引、`work/` 分层工作态、白名单归因算子与 Diff 飞轮；后续基于 EDD 跑分持续优化并推进 Relay `RL-1`–`RL-6` 接入 |
| Report 导出文字保真 | 第一阶段落地，问题设备待复验 | [实施方案](2026-12-07-report-export-text-fidelity.md)：统一排版与绘制的字体资源，按实际设备样本处理剩余问题 |
| Platform 工作台整体重构（Batch 1–5） | Batch 1–4（PR #249/#250/#251/#252）已合入，Batch 5 已完成待合入 | [主计划](2026-12-04-platform-workbench-refactoring.md)：`workbench/` 子域分桶与热点拆瘦、Svelte 5 Store 消胶水、巨型状态机拆解、`@metriccanvas/ui` 原语归位、引擎纯展示热更新与试跑缓存复用（多步 Undo/Redo 落盘单列后续跟踪） |
| 跨仓与外部联调待跟进台账 | 本仓实现与本地验收已完成，真实外部环境待联调/补验 | [外部联调台账](external-integration-tracker.md)：集中跟踪真实 DQE、Relay/MC 采用、CloudIOC/IOC 页头、云宝 AI 总结、内网盘古对话、目标集成门户微前端及 CodeCheck 发布复验 |
| 报告与报表双包拆分、知识入口重构及示例治理 | Phase 0–3 及 `local-authoring` 接入本仓实现与本地门禁完成；真实 Relay 采用待验 | [主计划](2026-11-30-authoring-profile-split-and-example-governance.md)、[治理目录](../../tools/authoring-governance/README.md)：`report`/`dashboard` 双包裁剪、封闭集合知识树、L1–L4 示例治理、能力覆盖矩阵、三步自然语言路由与表格 Linter/脚手架 |
| 平台打包与源码调试 | 第一期独立调试包本地完成，第二期真正分块未实施 | [两期计划](2026-10-14-platform-microfrontend-build.md)、[打包与调试](../platform-build.md)：后续测量分块收益，再冻结工具链并实施 |
| **本次 Report 与 Dashboard 生成** | **方案已认可，生产实现未开始** | **[统一主计划](2026-10-12-report-dashboard-authoring-plan.md)**：六份分稿合并，集中目标、文本流程、`computed`、架构、C00–C11、协议、R/J/D 依赖和验收；接口/部署选型仍待冻结 |
| 页面管理与 MetricCanvas UI | 交互/架构原则已确认，工程计划待决策 | [实施主入口](2026-10-12-platform-ui-management-implementation.md)、[工程 Story](platform-ui-management/requirement-frontend-design.md)、[交互规格](2026-10-12-platform-page-management-design.md)与[视觉/组件架构](2026-10-12-platform-os-theme-component-architecture.md)为基线；尚未实施产品代码（含后续多步撤销/重做） |
| 表格 TinyVue OS 完整状态验收 | 基础网格已实现；完整状态像素验收未闭合 | [剩余验收范围](2026-10-20-table-tiny-os-style-audit.md)：官方日期日历、枚举面板及 hover/focus/disabled 须在同环境逐项对照 |
| 本地创作页面范式规划 | 独立设计规划，待用户细化；Report 11 项审核结论已并入 MC | [范式规划](2026-10-19-local-authoring-patterns.md)、[MC 组合参考](../../tools/mc-content/layouts/report-composition.md) |
| 创作自动格式策略 | 待设计收口及实施 | [格式策略交接](2026-10-08-authoring-format-policy-handoff.md)；不以同期字段/坐标轴修复反推整套自动策略完成 |
| 现有 IOC 四页优化 | 部分实现，整批未验收 | [四页主计划](2026-09-30-ioc-project-map-optimization.md) → [执行状态](ioc-project-map-execution/README.md)；查询键、区域映射、来源输入、导航/返回及整页验收仍有缺口 |
| IOC 全量来源与能力迁移 | 未完成，部分来源/设计待核对 | [全量主计划](2026-09-23-ioc-full-page-capability-gap.md)；[M0/M1 设计材料](ioc-m0-m1-2026-09-30/README.md)仍待评审；不得以四页或本次两页代替 21 入口验收 |

三组 IOC 范围独立：本次是**生成两页**，四页优化是**修现有业务页**，全量迁移是**覆盖全部来源入口**；它们可以共享能力和证据，不能互相代替完成判据。

## 已完成的本仓工作与整理批次

| 工作 / 整理批次 | 完成范围 | 查看结论或证据 |
|---|---|---|
| 全仓测试体系、示例资产与 CI 分层治理（Wave T1–T5，2026-12-01 ~ 2026-12-02） | Wave T1（#228）~ Wave T5 全部完成：五层测试宪法与 `test:governance:check` 门禁、能力矩阵拆瘦与 `pages/` 收敛至 44 份 `6.143` 规范页、Embed 78→20 正交瘦身与 Flake/遗留 `.mjs` 全清零、Platform 9 份与 Playground 110 份浏览器 suite 接入零黑洞分层 CI（0 孤儿测试）、Vitest 碎片按域合并（651→432）、纯逻辑核 `pnpm mutation:audit` 与防审查死循环规则固化 | [Wave T1–T5 收口结论](../archive/test-and-example-governance-2026-12-01/README.md)、[测试治理规范](../agents/testing-governance.md)、[CI 与范围交付](../agents/ci-delivery.md) |
| 全仓源码架构、活文档与全生命周期治理（Wave 1–5，2026-11-30 ~ 2026-12-01） | Wave 1（#221）~ Wave 5（#227）全部完成：根目录 5 锚点收口、依赖/复杂度/卫生/活文档四大门禁、引擎/`widgets`/`page`/`data-execution`/`tools`/`platform`/`playground` 目录与热点整顿、新人导读与 36 项旧计划归档，以及全仓 `fileSizeAdvisories` 归零与 49 个遗留浏览器 `.mjs` 冻结棘轮 | [Wave 1–5 收口结论](../archive/repo-architecture-governance-2026-11-30/README.md)、[ARCHITECTURE.md](../../ARCHITECTURE.md)、[新人导读](../onboarding.md) |
| Wave 3 计划目录大扫除（2026-11-30） | 归档 36 项本仓已实现/已合入历史计划与交接（109 文件），涵盖共享取数、多查询分页、表格候选/显隐/容错/行展开/表头筛选、页面显隐与区域联动、IOC 公共页头、Report AI 总结、内网盘古、Relay 四项交付与门户微前端等；全部未验外部联调已转入 [外部联调台账](external-integration-tracker.md) | [2026-11-30 整理结论](../archive/plan-cleanup-2026-11-30/README.md) |
| 下钻详情页自动返回、IOC Header 组件化与筛选候选来源（2026-11-28） | Schema 6.96 / 6.81 / 6.90 / 6.126 / 6.34、重点国代与 IOC Region、DQE object 查询、Dashboard 期间筛选、Report PNG 导出及 MC 分发防护均已完成本仓实现与本地验收；真实集成/门户/Edge 另验 | [2026-11 整理结论](../archive/plan-cleanup-2026-11/README.md)、[ADR-0048](../adr/0048-navigation-intent-and-host-routing.md)、[ADR-0097](../adr/0097-report-date-filter-and-instance-export-view.md)、[ADR-0111](../adr/0111-metric-card-before-connection-layout.md)、[ADR-0124](../adr/0124-ioc-region-single-tree.md) |
| 早期创作基础、页面参数与报告日期 UI | 历史收口批次与固定提交证据 | [归档总索引](../archive/README.md)、[现行参数文档](../page-parameters.md) |

## 历史分稿说明

- 历史整理记录：[2026-11-30 整理批次](../archive/plan-cleanup-2026-11-30/README.md)、[2026-11-28 整理批次](../archive/plan-cleanup-2026-11/README.md)、[2026-10-12 整理记录](../archive/plan-cleanup-2026-10-12/README.md)、[本次六份方案快照](../archive/report-dashboard-design-2026-10-12/README.md)、[旧 IOC 阶段计划](../archive/ioc-planning-2026-09/README.md)。
- 后续一个批次只维护一份执行主计划。已确认原则链接 ADR；验证过程保存在本地，结果在答复或 PR 中报告，长期结论更新正式文档。移走旧计划前先将未完成外部项转入 [external-integration-tracker.md](external-integration-tracker.md)。

## 四种寿命，四个去处

判据两条：**这份文件还会被改吗？还会被当论据引吗？**

下表解释现存文档分类，不构成提交许可。新产生的验证过程、evidence 与批次附件遵守 [提交内容与文件体积](../../AGENTS.md#提交内容与文件体积必选)，默认只留本地；不为归档另造一套待提交附件。

| 去处 | 什么进去 |
|---|---|
| `docs/plan/`（这里） | 还在做的计划、规格草案、进行中的盘点与外部联调台账 |
| [`docs/evidence/`](../evidence/README.md) | 被 ADR 正文或代码当**论据**引用的报告与基线。跟决策走，不跟批次走 |
| [`docs/archive/<批次>/`](../archive/README.md) | 已收口批次的过程件。只读，**探索时默认不读** |
| 消费者旁的 `fixtures/` | 被测试直接读取的机器证据。它不是文档 |

不确定时按后果判：移走它会不会切断某份决策的论证链？会 → `evidence/`。会不会让某个测试红？会 → 夹具目录（并同步改引用方）。都不会且不再更新 → `archive/`。

**夹具放哪跟着消费者走**，仓里既有的写法就是这样：`packages/page/fixtures/`、`apps/platform/tests/workbench/fixtures/`、`tools/dqe-sim/fixtures/`、跨包共享的 `tools/fixtures/legacy-contracts/`。没有统一的 `tests/fixtures/`，也不要为两个文件新造一个。

## 批次收口的三件事

缺一件就不算收口：

1. **抽结论**——仍然生效的裁决写进 ADR 或正式协议文档，过程件里不留唯一副本。做法见 [`docs/adr/README.md`](../adr/README.md)：新 ADR 要并进对应[主题页](../adr/topics/)，不在文末追加附录段。
2. **写结论页**——`docs/archive/<批次>/README.md`，三段式：这批做了什么、**最终结论落在哪**（ADR 编号 / 协议文档章节 / 代码位置）、过程中被推翻的方向与推翻它的依据。目标是探索时读 1 页而不是 75 份票据。
3. **收口过程件**——新产生的实证、证据 JSON 和运行附件只保存在本地。调整已有受版本管理的文档位置时，核对消费者并修复引用，不把本地过程件一起加入提交。

## 机器证据不要放这里

json / txt / py 这类执行留痕默认只留本地；测试直接消费的必要输入精简后放消费者旁的夹具目录，并遵守文件体积上限。能否提交按仓库提交规则判断，不因有人阅读或批次归档而放行。

**这条只管新产生的东西，不回溯改已冻结的批次。** `authoring-tickets-126/t04-contract-examples.json` 与 `unified-authoring/2026-09-15-unified-authoring-s0-sources.json` 被三处测试直接读取，却留在归档批次里——2026-09-21 逐个看过后决定不迁：批次内部的 checker 脚本按同级文件名找它、实证正文写着「同目录」，迁走就得改已冻结的记录。两处批次结论页都写明了它们是 CI 的真实输入。判据与例外的完整理由见 [`2026-09-21-docs-consolidation.md`](../archive/docs-consolidation/2026-09-21-docs-consolidation.md) §4.6。
