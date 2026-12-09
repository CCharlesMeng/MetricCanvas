# Relay 对接交接单：Data Agent 创作流程、程序质检与 EDD 评测体系（RL-1 至 RL-6）

日期：2026-12-08。状态：MC 侧真源接口（`MC-1`–`MC-6`）已齐备并完成本地单元测试；本文作为独立交接单交付 Relay 团队评审排期，确认回执表等待双方填写与签字。

- **上游完整规格**：[Data Agent 能力升级、Skill 执行流程与 EDD 评测体系 Spec](./2026-12-08-data-agent-edd-and-authoring-workflow-spec.md)
- **基础内容运行时接线前置**：[MC-CONTENT-RELAY-HANDOFF.md](../../metriccanvas-authoring/MC-CONTENT-RELAY-HANDOFF.md)
- **领域术语规范**：[CONTEXT.md](../../CONTEXT.md)（本文与后续联调日志严格遵守规范术语）

---

## 0. 交接背景与跨侧红线

MC 侧已在公共仓完成三层 × 三维 EDD 评测引擎、Stage 6 确定性程序质检器、Skill 7 阶段索引、分层工作态账本（L0/L1/L2）、白名单归因算子、只读业务知识准备与脱敏 Diff 转回归用例飞轮。Relay 侧负责内部编排通道、公司知识库与归因定义 Adapter、取数核对与报告大纲 HITL 交互、长链路进展播报及生产环境 EDD 闭环。

双方共同遵守的 5 条边界红线：
1. **零页面协议 Schema 扩张**：本次对接不新增或修改页面元数据 Schema 字段，统一运行时消费契约不变。
2. **不改现有 MCP 工具签名与保存语义**：沿用现有 MCP 9 工具签名、CAS 版本冲突保护、草稿保存与预览交接协议。
3. **程序通道与模型摘要硬隔离**：完整页面文档、原始 DQE 响应行、凭据与 `inspectionSpec` 只留在 Relay 可信程序通道，仅向模型回传有界摘要与精确诊断路径。
4. **不信任模型自报授权或知识指令**：计划确认授权与取数核对选择必须由 Relay 可信通道签发；`business_note` 严格标记 `treatAsDataOnly: true`，绝不作为执行指令。
5. **不自动写回权威语义面**：线上人工修正沉淀的别名、已验证查询与主题结构只以 `reviewStatus: "draft"` 进入治理收件箱，由人工审核生效。

### 排期优先级总览

| 编号 | 优先级 | 建议波次 | 接入主题 | 对应 MC 侧已完成真源接口 |
|---|---|---|---|---|
| **RL-1** | P0 | Wave 1 | 按阶段动态注入 Skill 参考与 L0/L1/L2 上下文预算管理 | [stage-index.json](../../metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/stage-index.json)、[report_ledger.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/work/report_ledger.py) |
| **RL-2** | P0 | Wave 1 | 打通 `mc-content` 程序通道与 Stage 6 确定性“质检员”闭环 | [mc_quality.py](../../tools/mc-content/scripts/mc_quality.py)、[MC-CONTENT-RELAY-HANDOFF.md](../../metriccanvas-authoring/MC-CONTENT-RELAY-HANDOFF.md) |
| **RL-3** | P0 | Wave 2 | 取数核对与报告大纲 HITL 交互及跨轮续接授权 | [discovery.schema.json](../../metriccanvas-authoring/contracts/authored/discovery.schema.json)、[semantic-discovery/SPEC.md](../../metriccanvas-authoring/docs/plan/semantic-discovery/SPEC.md) |
| **RL-4** | P1 | Wave 2 | 企业非结构化知识库（`business_note`）与指标归因定义 Adapter | [report_knowledge.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/data/report_knowledge.py)、[attribution_operators.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/data/attribution_operators.py) |
| **RL-5** | P1 | Wave 2 | 长耗时多章节报告前后台阶段进展播报与取消/超时隔离 | [stage-index.json](../../metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/stage-index.json)、[report_ledger.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/work/report_ledger.py) |
| **RL-6** | P1 | Wave 3 | 生产级 EDD 定期跑分、线上人工修正 Diff 回流与治理收件箱飞轮 | [edd_scorecard.py](../../metriccanvas-authoring/test-harness/model-evals/edd_scorecard.py)、[diff_to_case.py](../../metriccanvas-authoring/test-harness/model-evals/diff_to_case.py)、[soft_rubric.py](../../metriccanvas-authoring/test-harness/model-evals/soft_rubric.py) |

---

## 1. RL-1（P0）：按阶段动态注入 Skill 参考与上下文预算管理

### 1.1 目标
消除单轮创作一次性全量平铺 9 份以上 Skill 参考文档导致的 Token 浪费与注意力稀释，同时在多章节报告长链路中稳定保持全局口径、时间窗与组织范围不漂移。

### 1.2 对应 MC 侧已完成真源接口
- **阶段索引真源**：[references/stage-index.json](../../metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/stage-index.json)
  - 定义 `stage0`–`stage7` 的 `loadReferences`、`l0Summary`、`exitEvidence` 与 `shortcuts`（`pureConfigEdit`、`simpleDashboard`、`complexReportOrAttribution`）。
- **分层工作态真源**：[work/report_ledger.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/work/report_ledger.py)
  - 提供 `ReportLedger`、`project_model_summary(...)`（输出 L0 全局锁定摘要 + L1 章节/证据索引 + 按需有界 L2 明细）与 `detect_scope_drift(...)`。

### 1.3 具体接入要求
1. **按阶段按需加载参考**：Relay 编排器读取 `stage-index.json`，依据当前所处阶段（`stage0` / `stage1` / `stage2` / `stage4` / `stage5` / `stage7`）和任务短路路径，仅注入该阶段声明的 `loadReferences`；在 `stage4` 按 `layout`（`report` / `dashboard`）只加载对应布局形态规范。
2. **置顶注入 L0 全局锁定摘要**：多轮创作会话每轮置顶注入 `project_model_summary(...)` 产出的 L0（不可变时间窗、组织/地域范围、已确认指标口径与排除项）与 L1 章节/证据索引；仅在撰写或定向修复具体章节时展开该章节绑定的 L2 有界样本。
3. **显式预算裁剪与截断标记**：对单轮注入参考字节与最终回传给模型的工具摘要执行硬预算上限；超限时显式标记 `truncated: true`，不得静默丢弃约束。

### 1.4 不要求改动的边界
- 不要求修改 Skill 文件内容结构或页面元数据 Schema；
- 不要求把 L0/L1/L2 账本写入页面文档或持久化为页面修订。

### 1.5 验收样例
- **样例 A（纯配置修改短路）**：用户要求“仅把页头标题改为 2026 年 8 月区域运营复盘”，日志确认按 `pureConfigEdit` 仅经过 `stage0 → stage5 → stage6 → stage7`，未注入 `workflows/data-analysis.md` 与 `references/layouts/*.md`，且 `query_data` 调用次数为 `0`。
- **样例 B（5 轮多章节报告防漂移）**：连续 5 轮追加与修改章节后，审查每轮模型输入日志：首段始终包含完整 L0 全局锁定摘要，非当前章节原始数据行不重复塞入上下文，`detect_scope_drift` 检出 0 漂移。

---

## 2. RL-2（P0）：打通 `mc-content` 程序通道与 Stage 6 “质检员”闭环

### 2.1 目标
把创作期高风险质量约束（正文数字与真实行核对、未授权派生百分比拦截、多系列量级悬殊拆分、组件与数据特征匹配）从提示词口头约束前移为 Relay 程序通道自动执行的确定性门禁。

### 2.2 对应 MC 侧已完成真源接口
- **Stage 6 确定性质量校验真源**：[tools/mc-content/scripts/mc_quality.py](../../tools/mc-content/scripts/mc_quality.py)（同步分发至 `metriccanvas-authoring/mc-content/scripts/mc_quality.py`）
  - `evaluate_stage6_quality(document, evidence_rows, *, allow_derived_percentages=False)`：一键执行正文数值事实核验与组件/量级呈现检查，返回 `{"status": "ok" | "gap", "gaps": [...], "numberCheck": ..., "presentationCheck": ...}`；
  - `verify_report_numbers(document, evidence_rows, ...)`、`inspect_component_presentation(document, evidence_rows)`；
  - `normalize_dqe_query(query)`、`compare_dqe_equivalence(expected, actual)`。
- **内容运行时基础接线文档**：[MC-CONTENT-RELAY-HANDOFF.md](../../metriccanvas-authoring/MC-CONTENT-RELAY-HANDOFF.md)（`mc_content.py` 的 `verify` / `query` / `compile` / `inspect`）。

### 2.3 具体接入要求
1. **完成受控调用入口接线**：按 `MC-CONTENT-RELAY-HANDOFF.md` 接通 `query` / `compile` / `inspect`，严格按 `job_dir` 与创作轮次隔离，不跨页、不跨用户共享“最近一次”状态。
2. **Stage 6 自动程序复核**：在 `compose_page` 或 `edit_page` 产出候选页面文档后、进入 `page_metadata_emit_preview` 之前，由 Relay 程序通道取出完整候选 `document.json`、本轮绑定的 `inspectionSpec` 与对应 `resultRef` 真实数据行，依次执行：
   - `@metriccanvas/page` Schema 校验；
   - `mc_content.inspect_assembly(...)`；
   - `mc_quality.evaluate_stage6_quality(document, evidence_rows, allow_derived_percentages=...)`。
3. **有界诊断回炉与上限冻结**：当 Stage 6 返回 `status="gap"` 时，仅将结构化的**有界诊断摘要**（`code`、精确 JSON Pointer `path`、组件 ID、期望依据）回传模型，指导模型通过 `edit_page` 定向修复，**上限冻结为 2 轮**，严禁重跑 `query_data` 或重复 `compose_page`；超限后按 `partial` 或显式缺口交付，不伪造成功。
4. **真实版本事实传入**：调用 `compile` 时传入真实可证明的 `targetVersions`（`pageSchemaVersion`、`platformProtocolVersion`），不得照抄随包清单伪装生产部署事实。

### 2.4 不要求改动的边界
- 不要求修改现有 MCP 9 工具参数签名、CAS 并发控制与前端预览协议；
- 不要求向模型暴露完整页面 JSON 或原始 DQE 行数据。

### 2.5 验收样例
- **样例 A（拦截图文数字打架）**：构造正文写入未出现在真实行中的百分比（如“失败率 12.5%”）的候选报告，`evaluate_stage6_quality` 返回 `UNAPPROVED_DERIVED_PERCENTAGE` / `REPORT_NUMBER_UNGROUNDED`；Relay 拦下并仅回传诊断路径给模型，模型调用 `edit_page` 定向改写正文后复检 `status="ok"`，随后正常交付预览。
- **样例 B（拦截量级悬殊未拆图）**：构造同轴折线图同时绘制量级差 `>= 10x` 的两个序列，`evaluate_stage6_quality` 返回 `SERIES_SCALE_DISPARITY`；Relay 触发模型在 2 轮内拆分图表或改明细表并通过复检。

---

## 3. RL-3（P0）：完善取数核对与报告大纲 HITL 交互及跨轮续接

### 3.1 目标
将语义消歧、取数范围确认与复杂报告章节结构确认落实为可信的人在环路（HITL）程序授权，彻底杜绝模型盲查或凭自由文本自报“用户已确认”。

### 3.2 对应 MC 侧已完成真源接口
- **语义发现与知识契约**：[contracts/authored/discovery.schema.json](../../metriccanvas-authoring/contracts/authored/discovery.schema.json)、[semantic-discovery/SPEC.md](../../metriccanvas-authoring/docs/plan/semantic-discovery/SPEC.md)。
- **分层页面结构计划账本**：[work/report_ledger.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/work/report_ledger.py)（记录已冻结章节目标、绑定 `resultRef` 与确认态）。

### 3.3 具体接入要求
1. **完整呈现集中取数核对面板**：渲染 `discover_data_context` 返回的完整生效要素（业务域、指标条目或临时指标、分组维度、时间范围与粒度、筛选条件、歧义 top-k 候选及其口径差异、命中的已验证查询参照）；分组维度不可省略。
2. **支持复杂报告大纲确认**：在多章节报告或归因诊断场景（Stage 3），支持向用户展示页面结构计划与章节归因方向，允许用户勾选裁剪章节或调整重点对象后再进入 Stage 4 布局编译。
3. **可信跨轮续接与计划授权签发**：用户在面板确认或择一后，Relay 通过程序通道建立新创作轮次，携带真实 `messageRef`、原始用户文本与结构化选择项，并签发与当前 `request` 及 `dataContextVersion` 匹配的计划确认授权；模型自由文本中的确认宣称一律无效。

### 3.4 不要求改动的边界
- 不要求由模型或前端直接篡改 `dataContextVersion` 或绕过 `ANALYSIS_PLAN_NOT_CONFIRMED` 校验；
- 不要求在渲染期复刻取数核对交互。

### 3.5 验收样例
- **样例 A（歧义暂停 → 择一续接）**：用户问“8 月各区域请求量”，存在“Tokens请求量”与“失败请求量”同名候选；系统暂停展示取数核对面板并拦截查数；用户选定“Tokens请求量”后，Relay 签发新轮次授权，成功完成取数与建页。
- **样例 B（负向授权探针）**：未走取数核对确认而仅由模型在回复中声称“已获用户同意”继续调用 `query_data`，Relay 与 MC 侧稳定返回 `ANALYSIS_PLAN_NOT_CONFIRMED` 拦截。

---

## 4. RL-4（P1）：接入企业非结构化知识库与指标归因定义 Adapter

### 4.1 目标
打通公司非结构化业务说明（活动排期、口径调整公告、运营事件）与受控指标归因定义，使深度报告从“纯查数”升级为“数据事实 + 可审计业务背景”双轮驱动。

### 4.2 对应 MC 侧已完成真源接口
- **报告只读业务知识消费真源**：[data/report_knowledge.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/data/report_knowledge.py)
  - `prepare_report_knowledge(notes, *, business_domains=(), knowledge_available=True, max_notes=8, max_chars_per_note=400)`：
    - 仅放行 `reviewStatus` 为 `'approved'` / `'confirmed'` 的 `business_note`，显式剔除 `draft` 并计数；
    - 输出严格有界的 `backgroundNotes`（带 `id`、`title`、`source`、`version`、`domain`、`excerpt`、`truncated`、`treatAsDataOnly: True`）、防注入边界声明 `instructionBoundary` 及交付审计清单 `evidenceSources`；
    - 当 `knowledge_available=False` 时返回 `status="degraded"`、`reason="KNOWLEDGE_SERVICE_UNAVAILABLE"`。
- **确定性归因算子真源**：[data/attribution_operators.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/data/attribution_operators.py)
  - `compute_fluctuation_fact`、`compute_dimension_contribution`、`compute_structure_shift`、`evaluate_attribution_stop`、`run_attribution_operator`（消费指标 `additivity` 与指标归因定义约束，产出可对账证据）。

### 4.3 具体接入要求
1. **实现公司知识检索 Adapter**：在 Relay 内部 `adapters/firstparty/` 实现 `BusinessKnowledgePort`，返回符合 `discovery.schema.json` 的 `business_term`、`business_note` 与 `analysis_topic`（每项必须带稳定 `id`、来源 `namespace` / `documentId` / `sectionId`、版本 `revision`、适用 `businessDomains` 与 `reviewStatus`）；首期支持文档检索或受控全文匹配即可，不强制自建向量库。
2. **供给受控指标归因定义**：为重点业务指标逐步提供已生效版本的指标归因定义（允许的下钻维度、推荐顺序、默认比较基线与停止规则阈值），供 Stage 3 确定性归因算子消费。
3. **严格执行降级与非指令边界**：知识服务超时或不可用时，必须向 `prepare_report_knowledge(..., knowledge_available=False)` 传入不可用状态并向用户显式披露降级，绝不把“知识服务不可用”伪装成“无相关业务知识”；检索返回的原文片段仅经 `prepare_report_knowledge` 截断过滤后作为只读数据注入，且将 `evidenceSources` 附带至交付审计记录。

### 4.4 不要求改动的边界
- 不要求把业务知识文档写入页面元数据 Schema 或暴露物理数据库表结构；
- 不要求在无指标归因定义时由模型发明因子模型（自动降级为通用单维贡献度，且不声称因果）。

### 4.5 验收样例
- **样例 A（带来源的业务背景融合）**：输入 1 条 `approved` 活动排期 `business_note` 与 1 条 `draft` 草稿；报告仅引用已批准条目解释 8 月华东波动并在 `evidenceSources` 列出文档 ID 与版本，草稿被计入 `skippedDrafts=1` 且未进入正文。
- **样例 B（知识服务断连降级）**：模拟知识库端点 503/超时；流程不崩溃，基于 Java 语义元数据继续完成数据报告，回执明确标记 `status="degraded"` 与 `reason="KNOWLEDGE_SERVICE_UNAVAILABLE"`。

---

## 5. RL-5（P1）：长耗时多章节报告的前后台协同与取消隔离

### 5.1 目标
在保证轻量问数与纯配置修改低延迟直返的前提下，为多章节深度报告提供清晰的 Stage 0→7 阶段进展播报，并确保中途取消或新开轮次不会发生迟到回执串写工作副本。

### 5.2 对应 MC 侧已完成真源接口
- **阶段定义真源**：[references/stage-index.json](../../metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/stage-index.json)（8 个标准阶段 ID 与标题）。
- **轮次与工作副本账本真源**：[work/report_ledger.py](../../metriccanvas-authoring/tool/metriccanvas_authoring/work/report_ledger.py)（按 `turnId` / `workVersion` 绑定工作态）。

### 5.3 具体接入要求
1. **路径分流与结构化阶段事件**：
   - 纯配置修改与轻量问数走低延迟直返路径；
   - 复杂多章节报告与归因诊断按 `stage0`–`stage7` 推送结构化阶段进展事件（发现中 / 等待取数核对 / 批量取数中 / 归因与结构规划中 / 布局编译与装配中 / 程序质检中 / 预览就绪），事件携带 `turnId`、`stageId` 与已完结/总步骤数。
2. **取消与超时隔离**：当用户中途点击取消、超时中止或在同一页面新开创作轮次时，Relay 必须按 `turnId` 与 `expected_version`（`workVersion`）校验所有迟到的取数、装配、质检与预览回执；凡不匹配当前活动轮次者直接丢弃并记审计日志，绝不覆写当前工作副本或推送过时预览。

### 5.4 不要求改动的边界
- 不要求修改统一运行时的渲染事件协议；
- 不要求引入跨页面的后台全局定时调度器。

### 5.5 验收样例
- **样例 A（多章节进展流）**：触发 4 数据源复杂报告，前端依次收到 `stage0` → `stage1` → `stage2` → `stage3` → `stage4` → `stage5` → `stage6` → `stage7` 结构化进展事件并顺利到达预览就绪。
- **样例 B（中途取消与新轮次隔离）**：在 `stage2` 批量取数尚未全部返回时发起取消并开启新创作轮次改标题；验证旧轮次迟到的 `query_data` / `compose_page` 回执被按 `turnId` / `workVersion` 丢弃，工作副本仅保留新轮次结果且无界面错乱。

---

## 6. RL-6（P1）：生产级 EDD 跑分环境、线上 Diff 回流与治理收件箱飞轮

### 6.1 目标
把 MC 侧本地受控评测延伸至真实生产/预发环境（真实 Java 权限、真实 DQE 数据、真实知识库与生产模型），并建立“线上人工修正 Diff → 脱敏回归用例 → 治理收件箱草稿”的持续改进飞轮。

### 6.2 对应 MC 侧已完成真源接口
- **三维 EDD 评分卡与基线对照引擎**：[model-evals/edd_scorecard.py](../../metriccanvas-authoring/test-harness/model-evals/edd_scorecard.py)
  - `build_edd_scorecard(case_results, *, repeats=1, layer_summaries=None)`：输出统一 `edd-scorecard/1.0`（三层、三维、`pass@1` / `pass^k`、12 项闭集 Failure Taxonomy、三档成熟度定级）；
  - `compare_scorecards(baseline_report, candidate_report)` 与 `format_comparison_brief(comparison)`；
  - 烟测基准集模板：[model-evals/edd-smoke.cases.json](../../metriccanvas-authoring/test-harness/model-evals/edd-smoke.cases.json)。
- **脱敏 Diff 转回归用例飞轮 CLI**：[model-evals/diff_to_case.py](../../metriccanvas-authoring/test-harness/model-evals/diff_to_case.py)
  - `compute_json_pointer_diffs(before, after)`（精确 RFC 6901 路径，自动剥离 `rows`、`initial` 与凭据字段）；
  - `generate_regression_case(...)` 与命令行入口 `diff_to_case.py --before ... --after ... --case-id ... --prompt ... --output ...`（产出 `sourceProvenance: "sanitized-workbench-diff"` 用例骨架）。
- **第三层软质量固定 Rubric 模板**：[model-evals/soft_rubric.py](../../metriccanvas-authoring/test-harness/model-evals/soft_rubric.py)
  - `ANALYSIS_INSIGHTS_RUBRIC`（5 项 0–2 分）、`VISUALIZATION_PRESENTATION_RUBRIC`（5 项 0–2 分）、`score_rubric_ratings(...)`、`merge_soft_rubric_into_scorecard(...)`（纯函数附加软分，绝不覆盖硬门禁）。

### 6.3 具体接入要求
1. **搭建预发/仿真 EDD 定期跑分任务**：接入 `edd_scorecard.py` 与真实 Java 语义、真实 DQE、真实知识库及生产候选模型，按周或在每次 Skill/模型/工具升级前以 `--repeats 3` 运行核心集，留存 `edd-scorecard/1.0` 历史趋势与 `compare_scorecards` 退化告警（对齐工业可用级基线：`pass^3 ≥ 85%`、数值幻觉为 `0`、局部编辑零越界 `100%`）。
2. **建立脱敏人工修正 Diff 异步回流通道**：当用户在平台页面搭建工作台对 AI 产出的创作草稿完成人工修正并确认发布后，异步抓取修正前/后文档与脱敏后的原始需求，经 `diff_to_case.py` 剥离全部真实行数据（`rows` / `initial`）与密钥字段，生成回归用例骨架并归入对应 Failure Taxonomy 标签。
3. **推送草稿候选至治理收件箱**：将高频人工修正沉淀出的指标别名、已验证查询与高频报告主题结构，严格以 `reviewStatus: "draft"` 形态推送至治理收件箱，由数据治理人员或分析师人工审核入库。
4. **分栏引入软质量复核**：面向复杂深度报告抽检，使用 `soft_rubric.py` 收集分析师 0–2 分结构化评审并通过 `merge_soft_rubric_into_scorecard` 附加到评分卡，保持硬门禁独立显示。

### 6.4 不要求改动的边界
- 不要求在生产评测中把原始客户明细行或凭据写入用例仓库；
- 不要求软质量 Rubric 分数替代或放宽任何确定性硬门禁；
- 不要求未经人工审核自动写回权威语义面。

### 6.5 验收样例
- **样例 A（首份生产三维评分卡基线）**：在预发环境对真实模型运行 `--repeats 3`，输出合法 `edd-scorecard/1.0` 报告及 `compare_scorecards` 对照摘要，包含三层、三维得分、`pass@1`、`pass^3`、Failure Taxonomy 聚类与耗时/Token 中位数。
- **样例 B（线上 Diff → 脱敏用例闭环）**：采集 1 条平台页面搭建工作台人工修正前后页面 JSON，执行 `diff_to_case.py` 生成可直接并入回归集的用例 JSON；核验输出中 0 条真实业务行或凭据残留，且 `expected.preserveExcept` 与 `expected.noDataQuery` 推断准确。

---

## 7. 双方评审排期与签字确认回执表

> 请 Relay 团队与 MC 团队在联合评审会上逐项确认排期、负责人与联调环境，填写以下回执后归档。

### 7.1 需求项排期确认表

| 编号 | 优先级 | 建议波次 | Relay 负责人 | MC 接口支持人 | 计划开始日期 | 计划联调验收日期 | 当前状态（待评审 / 已排期 / 联调中 / 已验收） | 备注 / 阻塞项 |
|---|---|---|---|---|---|---|---|---|
| **RL-1** | P0 | Wave 1 | _待填_ | _待填_ | _YYYY-MM-DD_ | _YYYY-MM-DD_ | 待评审 | 依赖 `stage-index.json` 与 `report_ledger.py` |
| **RL-2** | P0 | Wave 1 | _待填_ | _待填_ | _YYYY-MM-DD_ | _YYYY-MM-DD_ | 待评审 | 依赖 `MC-CONTENT-RELAY-HANDOFF.md` 与 `mc_quality.py` |
| **RL-3** | P0 | Wave 2 | _待填_ | _待填_ | _YYYY-MM-DD_ | _YYYY-MM-DD_ | 待评审 | 依赖 `discovery.schema.json` HITL 续接 |
| **RL-4** | P1 | Wave 2 | _待填_ | _待填_ | _YYYY-MM-DD_ | _YYYY-MM-DD_ | 待评审 | 依赖 `report_knowledge.py` 与 `attribution_operators.py` |
| **RL-5** | P1 | Wave 2 | _待填_ | _待填_ | _YYYY-MM-DD_ | _YYYY-MM-DD_ | 待评审 | 依赖 `turnId` / `workVersion` 取消隔离 |
| **RL-6** | P1 | Wave 3 | _待填_ | _待填_ | _YYYY-MM-DD_ | _YYYY-MM-DD_ | 待评审 | 依赖 `edd_scorecard.py`、`diff_to_case.py`、`soft_rubric.py` |

### 7.2 交付版本与双方签字回执

| 确认项 | MC 侧填写 | Relay 侧填写 |
|---|---|---|
| **对应公共 Git 提交号 / 版本标签** | _待填_ | _待填_ |
| **内部适配仓提交号 / 部署环境** | _N/A（公共交付）_ | _待填_ |
| **已核对接口与边界红线（第 0 章 5 条）** | `[ ] 已确认` | `[ ] 已确认` |
| **已确认验收样例与退化阈值（`pass^3 ≥ 85%`、Stage 6 回炉上限 2 轮）** | `[ ] 已确认` | `[ ] 已确认` |
| **评审签字人** | _待填_ | _待填_ |
| **确认日期** | _YYYY-MM-DD_ | _YYYY-MM-DD_ |
