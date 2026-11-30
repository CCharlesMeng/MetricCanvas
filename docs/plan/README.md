# 计划总览

更新：2026-11-30。先按下表选择任务；**plan只保留未完成工作**，已完成记录和被替代的分稿退出执行入口，必要历史依据使用固定提交链接。这里的完成状态区分方案、本仓实现、本地验收与真实集成，不按文档日期或旧勾选推断生产完成。编写页面优先使用[现行文档导航](../README.md)，计划中的提案不作为字段契约。

## 当前执行与接入待办

| 主题 | 当前状态 | 唯一主入口及剩余工作 |
|---|---|---|
| 全仓源码架构、活文档与全生命周期治理（Wave 1–5） | Wave 1 实施中；Wave 2–5 待分批推进 | [Wave 1–5 总计划](2026-11-30-repo-architecture-and-governance.md)：护栏与根路径收口 → 引擎/`widgets` 整合 → 新人导读与文档大扫除 → `page`/`data-execution`/`tools` 整合 → `platform`/`playground` 整顿 |
| 报告与报表双包拆分、知识入口重构及示例治理 | Phase 0–3 及 `local-authoring` v1.105.0 接入本仓实现与本地门禁完成（Schema 6.143，含 264 页台账、213 项能力矩阵、Table Linter/scaffold、report/dashboard 双四项包及仓外 Skill 投影）；真实 Relay 采用待验 | [主计划](2026-11-30-authoring-profile-split-and-example-governance.md)、[治理目录](../../tools/authoring-governance/README.md)：`report`/`dashboard` 双包裁剪、封闭集合知识树、L1/L2/L3/L4 示例治理、机器能力覆盖矩阵、三步自然语言路由与复杂表格 Linter/脚手架 |
| 页面先行与数据先行创作整合 | 本仓核心与本地全仓验收通过；6.83首次基线已确认，发行与主线收口，真实Relay另验 | [总方案](2026-11-02-product-relay-evolution.md)、[可用性与本地测试报告](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/2026-11-04-relay-readiness/README.md)、[剩余实施表](2026-11-02-product-relay-evolution/relay-reference-completion-plan.md)、[Spec](2026-11-02-product-relay-evolution/relay-reference-spec.md)、[执行台账](2026-11-02-product-relay-evolution/relay-reference-execution.md)：四项独立分发、稳定入口、同源生成、兼容升级与真实接入分层验收；[本轮接入映射](2026-11-02-product-relay-evolution/relay-adapter-mapping-20261104.md)与[上下文/剩余项](2026-11-02-product-relay-evolution/relay-review-followup-20261104.md) |
| 表头筛选由页面参数初始化 | Schema6.85及local-authoring1.23.0实现与本地验收完成，纳入main交付；业务原件与真实实接另验 | [唯一规划与验收台账](2026-11-04-table-header-filter-url-initialization.md)：一次初值、会话状态、全选语义、快照和分发 |
| 表格列头筛选默认选中值 | Schema6.82、共享初始化及本地验收完成；main集成交付 | [主计划](2026-11-03-table-header-filter-defaults.md)：select 固定值、会话恢复、查询初始化、快照与导出 |
| pagedJoin 按需分页与单查询源操作 | 本仓实现、协议分发与本地验收完成；Git交付及真实DQE另验 | [实施主计划](2026-10-29-paged-join-on-demand-pagination.md)：Schema6.76、默认10/10、操作源覆盖、按页补列、候选资格及Skill1.13.0；[验收记录](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/paged-join-on-demand-20261029/result.md) |
| partner-health 组织并集与缺项求和 | 本仓实施及 Mock/页面试验场验收完成；真实 DQE 返回待验 | [整改方案](2026-10-29-partner-health-union-and-missing-scores.md)、[诊断证据](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/partner-health-union-null-20261029/README.md)；统一组织行集合、空文本呈现及总分数据源接线 |
| 创作契约与执行链整体调整 | 本仓公共层实施及本地验收完成；部署侧 A/D/E 证据及内部 Adapter 联调待验 | [调整策略](2026-10-27-authoring-contract-reliability.md)：时间校验、查询诊断、安全模块身份与调用归因 |
| 表格行展开与层级筛选联动 | 本仓实现及本地验收完成；真实 DQE/Relay 与生产权限接入待验 | [层级筛选联动父子表格](2026-10-27-hierarchical-row-expansion.md)（6.70 主入口，[交接](2026-10-27-hierarchical-row-expansion-handoff.md)）、[隔离行内子表格](2026-10-21-table-row-expansion/README.md)（ADR-0113） |
| Platform 画布交互审计整改 | 先行五项本仓实现与本地验收完成；多步撤销/重做与编辑预览连续性待专项 | [审计与唯一执行计划](2026-10-25-platform-interaction-audit.md)、[实施与验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/platform-interaction-audit/result.md)：首次实施验收与[当前 main 交付复验](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/platform-interaction-audit/delivery.md)分别记录；保留全部问题与采纳边界 |
| 表格原文容错与独立置顶行 | Schema 6.61 本地验收完成，按范围交付 | [主计划](2026-10-26-table-tolerance-and-pinned-row.md)：标量原文证据、本地尾排、独立汇总及导出 |
| 表格列条件显隐 | 本仓实现与本地验收完成；Git交付、真实接入另验 | [主计划](2026-10-26-table-column-visibility.md)、[实施与验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/table-column-visibility/result.md)：Schema 6.62，统一列投影/会话调和与 table 职责目录，3091 测试、Chrome及冻结导出通过；历史大文件和超限债务单列 |
| Platform Agent 创作流程原型 | 独立原型位置确认；产品路由尚未启用 | [架构设计入口](2026-10-24-agent-authoring-flow.md)（与 `apps/platform/prototypes/agent-authoring-flow/` 配套） |
| MC 内容包完整性与 Schema 同步构建 | MC 补全已交付；Relay 实施待验 | [接续交接](2026-10-24-layout-standards/relay-delivery-handoff.md) → [接入实施任务书](2026-10-24-layout-standards/relay-integration-execution.md)；[完整性主计划](2026-10-24-layout-standards/mc-content-completeness-plan.md)：当前包与配套公共源码已复验，完整 authoring 分发回读修复随本轮交付，Git/CI 以交付回执为准；Relay 通道、权限及部署另验 |
| Tab 混合内容与激活生命周期 | 已确认协议与分层验收方案（ADR-0116 引用） | [实施方案](2026-10-22-tab-mixed-content.md)：分区 → Tab → 组合卡 → 普通组件、保活、URL 恢复与导出规则 |
| 多来源整体排序与分页接入 | pagedUnion 已实现；真实 DQE/Relay 待验 | 配置使用[分页合并源](../page-metadata/data-sources.md#paged-union)与[可运行示例](../../pages/capabilities/table/README.md#多来源字段映射与整体排序)；仍需验证真实来源的比较语义、null 位置、稳定有序分页、匹配计数、搜索、候选及权限。早期组件默认排序提案未实现，旧计划退出执行入口 |
| 表格 TinyVue OS 完整状态验收 | 基础网格已实现；完整状态像素验收未闭合 | [剩余验收范围](2026-10-20-table-tiny-os-style-audit.md)：官方日期日历、枚举面板及 hover/focus/disabled 须在同环境逐项对照；基础网格截图不能代替全部控件状态 |
| Report AI 总结重启 | 本仓实现与本地验收完成，真实云宝接入待验 | [主计划](2026-10-22-report-ai-summary.md)：双模式、区域范围、应用会话缓存、单文件云宝 mock；真实内网接入另验 |
| TypeScript / Python 圈复杂度治理 | 平均<5已本地验收，最新main上六文件关闭15个超限；TS/JS115及Python63项存量保留，交付及远端CI以最终SHA回执为准 | [2026-11-04审核与验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/code-complexity/2026-11-04-audit/README.md)、[交付回执与剩余函数](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/code-complexity/2026-11-04-audit/delivery/README.md)、[分批优化计划](2026-10-22-code-complexity.md)、[规则与门禁](../agents/code-complexity.md)；历史259条对照保留于旧记录 |
| 表格列候选值与 DQE 对接 | 本仓引擎及本地验收完成；真实 DQE/Relay 编码与权限待核 | [主计划](2026-10-21-table-column-candidates.md)、[实施证据](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/table-column-candidates/result.md)、[DQE 简要说明](table-column-candidates/dqe-handoff.md)：统一候选语义、保留 NO_PERMISSION、共享执行及独立 Skill 验证 |
| 本地创作页面范式规划 | 独立设计规划，待用户细化；Report 11 项审核结论已并入 MC | [范式规划](2026-10-19-local-authoring-patterns.md)、[交付范围与复验](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/report-container-principles-20261027/delivery.md)、[容器原则与R3](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/report-container-principles-20261027/result.md)、[MC组合参考](../../tools/mc-content/layouts/report-composition.md)、[历史审核来由](../archive/plan-cleanup-2026-11/2026-10-27-report-layout-standards-review.md)、[集中审核页](http://localhost:5173/prototypes/report-layout-review) |
| 图表 ECharts 隐含透传 | P0–P6 本地验收完成，已授权交付 main | [唯一主计划](2026-10-19-chart-echarts-option.md)、[ADR-0110](../adr/0110-hidden-echarts-presentation-options.md)、[验收证据](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/chart-echarts-option/result.md)：Schema 6.32，首批柱/线/饼图、保护数据结构、单次回退、console-only、导出终止及安装消费闭合 |
| IOC公共页头 | B0–B5本地实施；B5仅传值、B6挂起，真实服务另验 | [唯一主计划](2026-10-16-ioc-header-feature-plan.md)、[原型交接](2026-10-19-ioc-header-handoff.md)：6.40含显式跨页输入、6.39时间模式/可信期间事实/候选窗口；[B5证据](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/ioc-header-b5/result.md)。未迁移现有IOC业务页，真实DQE/CloudIOC/Relay另验 |
| 内网盘古对话部署兼容迁移 | 公共接口增量已定；内网部署项目迁移待现场执行与回执 | [内网兼容同步方案](2026-10-16-intranet-dialogue-sync.md)、[内网执行交接](2026-10-31-pangu-deployment-handoff.md)：`props.readPanguDeployment` 与完整 `dialogueAdapter` 两条接法 |
| 已有权限下的页面显隐与区域联动 | 本仓实现、完整回归与Chrome安装验收完成；Edge及真实内网待验 | [唯一执行方案](2026-10-15-page-visibility-and-region-interactions.md)、[验收记录](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/page-visibility-region-linkage/result.md)：6.34统一展示条件、显式父级规则、筛选事务、事实修订、交互/详情/导出、人工/AI创作与安装分发 |
| 表格右上角搜索与 Excel 导出 | Schema 6.21 本仓实现与本地验收完成；真实 DQE 文本搜索编码待验 | [实施方案](2026-10-14-table-search-excel-export.md)：搜索草稿隔离、ExcelJS 导出与 DQE 编码接缝 |
| 多查询表格分页和共享查询 | P0–P5 已实施，P6 缺真实 DQE/Relay 上下文 | [实施方案与状态](2026-10-14-multi-query-table.md)（含 [结构与示例图集](multi-query-table/office-overview.proposed.json)）、[验收证据](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/multi-query-table/result.md)；6.22 组合查询源、共享执行、视图所有权与校验分发闭合 |
| 查询结果过滤与分页级联 | 本仓实现与本地验收完成，真实接入待验 | [实施计划](2026-10-14-query-result-page-input.md)、[过滤绑定方案](2026-10-14-query-result-where.md)：6.19 where、6.20查询窗口输入与任意列排序、共享执行/导出、配置说明及独立Skill；真实DS/DQE/Relay接入单独验收 |
| 平台打包与源码调试 | 第一期独立调试包本地完成，第二期真正分块未实施 | [两期计划](2026-10-14-platform-microfrontend-build.md)、[打包与调试](../platform-build.md)、[本地验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/platform-debug-build.md)：后续测量分块收益，再冻结工具链并实施 |
| 共享页面取数 | 本仓实现完成，真实Relay/DQE接入待验收 | [实施主计划](2026-10-14-shared-page-data-execution.md)、[验收记录](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/shared-page-data-execution/result.md)；取数包、引擎和Node程序共用查询核心 |
| **本次Report与Dashboard生成** | **方案已认可，生产实现未开始** | **[统一主计划](2026-10-12-report-dashboard-authoring-plan.md)**：六份分稿合并，集中目标、文本流程、computed、架构、C00–C11、协议、R/J/D依赖和验收；接口/部署选型仍待冻结 |
| 创作基线的内部接入 | 本仓主要批次已完成，真实接入待验证 | [创作基线与接入待办](authoring-current-status.md)：F01–F08承接版本采用、轮次/状态、授权、保存/预览、参数、原故障复验及旧页盘点 |
| 现有IOC四页优化 | 部分实现，整批未验收 | [四页主计划](2026-09-30-ioc-project-map-optimization.md) → [执行状态](ioc-project-map-execution/README.md)；查询键、区域映射、来源输入、导航/返回及整页验收仍有缺口 |
| IOC全量来源与能力迁移 | 未完成，部分来源/设计待核对 | [全量主计划](2026-09-23-ioc-full-page-capability-gap.md)；[M0/M1设计材料](ioc-m0-m1-2026-09-30/README.md)仍待评审；不得以四页或本次两页代替21入口验收 |
| IOC页内内容导航 | 功能验收完成，SDD汇总未收口 | [收口状态](ioc-content-navigation/README.md)：角色审阅clear，aggregate报告仍缺真实基线映射 |
| CodeCheck整改发布/复验 | 本仓整改完成，发布及外部复验待补证 | [当前整改记录](2026-09-30-codecheck-remediation.md)；旧IOC契约阻塞需按当前版本复核，不能把旧失败直接当成今日结论 |
| 页面管理与MetricCanvas UI | 交互/架构原则已确认，工程计划待决策 | [实施主入口](2026-10-12-platform-ui-management-implementation.md)、[工程 Story](platform-ui-management/requirement-frontend-design.md)、[交互规格](2026-10-12-platform-page-management-design.md)与[视觉/组件架构](2026-10-12-platform-os-theme-component-architecture.md)为基线；尚未实施产品代码 |
| 创作自动格式策略 | 待设计收口及实施 | [格式策略交接](2026-10-08-authoring-format-policy-handoff.md)；不以同期字段/坐标轴修复反推整套自动策略完成 |
| 目标门户微前端接入 | 通用实现本地完成，真实门户/服务未验证 | [接入状态](qiankun-platform/README.md)；不重复已完成的平台框架迁移 |

三组IOC范围独立：本次是**生成两页**，四页优化是**修现有业务页**，全量迁移是**覆盖全部来源入口**；它们可以共享能力和证据，不能互相代替完成判据。

其他独立在途批次的运行时实现与验收由对应提交交付，不包含在本次文档整理提交中。

## 已完成的本仓工作

| 工作 | 完成范围 | 查看结论或证据 |
|---|---|---|
| 下钻详情页自动返回、IOC Header 组件化与筛选候选来源 | Schema 6.96 / 6.81 / 6.90 / 6.126 / 6.34、重点国代与 IOC Region、DQE object 查询、Dashboard 期间筛选、Report PNG 导出及 MC 分发防护均已完成本仓实现与本地验收；真实集成/门户/Edge 另验 | [2026-11 整理结论](../archive/plan-cleanup-2026-11/README.md)、[ADR-0048](../adr/0048-navigation-intent-and-host-routing.md)、[ADR-0097](../adr/0097-report-date-filter-and-instance-export-view.md)、[ADR-0111](../adr/0111-metric-card-before-connection-layout.md)、[ADR-0124](../adr/0124-ioc-region-single-tree.md) |
| 同比环比按当前页补查 | Schema 6.78、local-authoring 1.15.0，本仓实现和本地验收完成；main 交付复验见验收记录，真实服务另验 | [设计与Schema/架构影响](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/period-comparison-query-page/design.md)、[验收记录](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/period-comparison-query-page/acceptance.md)、[可运行示例](../../pages/capabilities/data/period-comparison/period-comparison-query-page.json) |
| 表格同比环比 | Schema 6.77，本仓实现与本地验收完成；真实服务待接入验收 | [使用说明](../../pages/capabilities/data/period-comparison/README.md)、[交付验证](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/period-comparison/delivery.md) |
| AI Summary 容器组合与顶部位置 | Schema 6.56，本仓实现与本地验收完成；未提交/推送 | [设计](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/ai-summary-regions/design.md)、[验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/ai-summary-regions/result.md)：组合卡准入、显式所在区域、顶部约束及独立 local-authoring |
| 显式数字颜色与图表标签 | 6.16声明、商务SDT迁移及本地验收完成；真实集成/发布未执行 | [批次结论](../archive/2026-10-12-explicit-presentation/README.md)、[验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/2026-10-12-explicit-presentation/result.md) |
| 早期创作架构/模块收敛 | 本仓实现及各批次本地检查；外部待办已转当前接入入口 | [批次结论](../archive/authoring-foundation-2026-09/README.md)、[部署就绪证据](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/2026-09-23-authoring-deployment-readiness-report.md) |
| 9235/9236执行整改 M0–M7 | 本地回归、真实模型分批复验及本地浏览器；内部采用/生产未执行 | [执行报告](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/2026-09-29-authoring-mc-execution-report.md) |
| 页面参数本仓实现 | 提取、实例、引用与正交化等历史实现；外部链路和旧页整批迁移单列待办 | [批次结论](../archive/page-parameters-2026-09/README.md)、[现行参数文档](../../PAGE-PARAMETERS.md) |
| 报告日期筛选及完整实例导出 | Schema 6.13范围、本地测试和浏览器/PDF验收 | [验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/report-date-filters/acceptance.md)、[本地交付记录](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/report-date-filters/main-delivery.md)；CI/部署不由本表推断 |
| Tiny OS日期选择器及白色工具带 | 指定范围内本地视觉/行为验收已收口 | [批次结论](../archive/report-date-ui-2026-10/README.md) |
| 通用HTML微前端及候选loader | 本地实施、构建及候选主应用验收 | [实施证据](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/qiankun-platform/implementation.md)；真实门户仍在上表 |
| 本次创作流程设计 | 两页范围、整体文本流程和D1–D7；生产实现尚未开始 | [主计划完成状态](2026-10-12-report-dashboard-authoring-plan.md#1-完成状态)、[ADR-0098](../adr/0098-profiled-page-composition-and-incremental-navigation.md) |

## 历史分稿与本次整理

- **2026-11-28 整理（`W1-2`）**：将 20 项已收口能力计划及历史交接/评测输入（共 22 个文件，且在 `docs/adr/`、`docs/agents/`、源码及测试中均无外部引用）归档至 [2026-11 整理批次](../archive/plan-cleanup-2026-11/README.md)，并补齐上表遗漏索引以消除孤儿文档。
- IOC 选择控件、搭建画布 C、Dashboard 期间筛选与表格 TinyVue OS 的历史过程件已退出 `plan/`；现行说明分别见[筛选](../page-metadata/filters.md)、[页面搭建](../page-metadata/sections-and-layout.md#页面搭建中的移动与删除)、[表格外观](../page-metadata/components/table.md#渲染外观与变体)。真实服务接入仍按对应待办验收。
- 必要历史记录使用清理前固定版本：[选择控件](https://github.com/CCharlesMeng/MetricCanvas/tree/5dba4d40a0474f47bdf55cb2d0998bfbdb86ae2e/docs/plan/ioc-header-selection)、[搭建画布 C](https://github.com/CCharlesMeng/MetricCanvas/tree/5dba4d40a0474f47bdf55cb2d0998bfbdb86ae2e/docs/plan/platform-canvas-c)、[期间筛选](https://github.com/CCharlesMeng/MetricCanvas/tree/5dba4d40a0474f47bdf55cb2d0998bfbdb86ae2e/docs/plan/dashboard-period-filter)、[表格视觉验收](https://github.com/CCharlesMeng/MetricCanvas/tree/5dba4d40a0474f47bdf55cb2d0998bfbdb86ae2e/docs/plan/table-tiny-os)。
- 历史报告还记录了选择控件的主题 token 字面量债务，以及选择控件、搭建画布 C 因缺少明确命名规范而未完成的 C1 规范检视。这些结论保留在固定记录中，后续按当前源码复核；移出过程件不代表这些问题已关闭。
- [本次六份方案的历史快照](../archive/report-dashboard-design-2026-10-12/README.md)：已被统一主计划替代，不再作为执行入口。
- [旧IOC阶段计划](../archive/ioc-planning-2026-09/README.md)：旧五页推进顺序被四页主计划替代，未完成缺口仍保留。
- [2026-10 整理记录与移动表](../archive/plan-cleanup-2026-10-12/README.md)：可追溯原路径；归档不代表相关产品能力全部完成。

后续一个批次只维护一份执行主计划。已确认原则链接 ADR；验证过程保存在本地，结果在答复或 PR 中报告，长期结论更新正式文档。主计划就地更新流程、任务和状态，不再为每次补充新增独立方案；移走旧计划前先转移仍未完成的任务。

## 四种寿命，四个去处

判据两条：**这份文件还会被改吗？还会被当论据引吗？**

下表解释现存文档分类，不构成提交许可。新产生的验证过程、evidence 与批次附件遵守 [提交内容与文件体积](../../AGENTS.md#提交内容与文件体积必选)，默认只留本地；不为归档另造一套待提交附件。

| 去处 | 什么进去 |
|---|---|
| `docs/plan/`（这里） | 还在做的计划、规格草案、进行中的盘点 |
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

IOC当前：B0–B4本地完成；B5按用户收窄为显式跨页传值、不恢复；B6挂起。主计划§22为准。
