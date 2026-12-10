# Skill 对接 DS 模型验收流程

本流程用于 MetricCanvas Skill 新增或调整后，对接 DS（DeepSeek）真实模型并验收创作期主流程。工具 Schema、MCP 组合根、数据与页面资产 Adapter、Skill 引导或模型传输层发生变更时，也按本流程回归。

“对接 DS 模型通过”只表示真实模型在受控测试组合中完成了已声明用例。生产身份、生产数据、保存/发布、Relay 及其他外部服务需要各自的真实联调证据。

## 0. 评测基线前置（必选）

凡涉及以下任一范围的变更，**一律先补评测集并采集改动前基线，再修改目标代码或提示词**，以便保留可追溯的回归记录：

- **构建 Skill 改动**：`metriccanvas-authoring/skill/**`、`.agents/skills/**` 及其关联脚手架/选型/知识引导；
- **Relay 四件套发布影响面**：`tools/authoring-governance/**`、`pnpm relay:handoff` 产出的 `report` / `dashboard` 四项封包，以及直接改变四件套行为的选型引擎、静态 lint 与契约规则。

执行顺序（三步闭环）：

1. **先建评测集（改前）**：先把本次改动要覆盖的正向场景与禁止退化负例写入对应评测清单——EDD 链路写入 `metriccanvas-authoring/test-harness/model-evals/edd-smoke.cases.json`（或 `platform-authoring.cases.json`），Relay 四件套 A/B 链路写入 `tools/authoring-e2e/ab_cases.json`。
2. **先立基线（改前）**：在未修改目标 Skill / 四件套之前跑一次评测，把基线产物冻结在本地 `.scratch/`：
   - EDD 基线：`pnpm edd:eval -- --update-baseline`（按需追加 `pnpm edd:eval:real -- --update-baseline`），固化 `.scratch/edd-evals/baseline-*.json`；
   - Relay 四件套基线：`pnpm relay:handoff --output .scratch/relay-baseline` 并用 `tools/authoring-e2e/layer1_replay.py` / `layer2_mini_relay.py` 记录改前指标。
3. **改后回归对照**：完成改动并执行 `pnpm sync`（及按需 `pnpm relay:handoff --output .scratch/relay-candidate`）后，对同一评测集重跑并自动执行 `--compare`（或 `--pack-a .scratch/relay-baseline --pack-b .scratch/relay-candidate`），留存改前/改后通过率、`pass^k`、三维分差与失败标签变化。

**完成判据：** 交付说明必须同时提供「新增/覆盖用例清单、改动前基线结果、改动后回归对比差值」三项事实（过程报告留存 `.scratch/`，不提交仓库）；未先立基线直接改 Skill 或四件套视为未达交付门槛。

## 1. 冻结验收面

改代码前写出用例矩阵。每个用例必须声明用户指令、创作轮次模式、创作基线、所需数据上下文快照、允许工具、预期业务结果和禁止变化。同步列出排除流程，报告通过率时不把排除项计入分母。

下列变化先进行 grill，取得明确决定后再实施：

- 生产组合入口或工具可见性；
- 身份、权限或用户确认归属；
- 页面保存、发布或修订所有权；
- 页面协议、页面文档格式或兼容策略；
- Relay 职责、完整产物/模型摘要通道；
- 扩张用户已限定的主流程范围。

普通失败修复、夹具数据、日志、随机端口和断言完善属于验收实现，不单独触发架构决策。

**完成判据：** 用例和排除项已进入机器可读清单；所有架构变化都有现行决策依据或已完成 grill。

## 2. 分层验收与 EDD 评测体系

本流程在既有 6 层工程证据门禁基础上，接入「**三层评测架构 × 三维质量评分卡 × 三档成熟度**」的评估驱动开发（EDD）体系：任何 Skill 改写、语义发现演进、工具升级或模型切换均先补可复现用例，再以基线对照（Baseline vs Candidate）和重复稳定性（`pass^k`）量化判定。

### 2.0 三层 × 三维 × 三档成熟度框架

#### 纵轴：三层评测架构（与 6 层证据门禁对齐）

| 评测层级 | 目标 | 评测对象 | 对应证据层 |
|---|---|---|---|
| **第一层：基础能力层** | 守住单点准入门槛 | 工具 Schema 与无模型预检、单指标/单维度取数、基础新建与局部改标题、越权与非法注入拒绝 | 2.1 无模型预检、2.2 确定性主流程 |
| **第二层：组件评测层** | 4 个环节独立归因 | ① 召回（`discover_data_context` 命中与歧义暂停）② 规划（章节大纲、取数单元与口径组）③ 执行（DQE 规范化语义等价、报错自愈）④ 装配与总结（组件匹配、局部编辑边界、正文数值锚定） | 2.2 确定性主流程、2.3 真实模型、2.4 页面产物 |
| **第三层：端到端业务层** | 衡量真实业务交付质量 | 完整多轮创作（复杂报告、看板、增量加图、容错/部分失败/截断探针）+ 保存后工作台重开重新取数与渲染 | 2.3 真实模型、2.4 页面产物、2.5 浏览器、2.6 回归与分发 |

#### 横轴：三维质量评分卡

第二层、第三层结果统一汇总至以下 3 个维度，严格区分**硬门禁（100% 确定性代码判定）**与**软质量（固定 Rubric 辅助分，不替代硬门禁）**：

1. **分析与洞察（Analysis & Insights）**：
   - 取数准确（硬断言）：业务域、指标条目、分组维度、时间窗口与粒度命中预期，DQE 请求体通过规范化语义等价校验，预览行数据与 DQE 真实返回 100% 一致；
   - 事实锚定与无越界（硬断言）：报告静态正文（`text` / `aiSummary`）中的数字、百分比、涨跌方向与 Top 实体排名均可在对应 `resultRef` 真实行中复算验证，禁止未授权派生比率或编造数据；
   - 分析与归因深度（软质量 Rubric）：准确回答核心业务问题，复杂报告呈现“概览 → 趋势/分维拆解 → 波动事实与归因依据 → 可操作建议”的完整逻辑链。
2. **可视化呈现（Visualization Presentation）**：
   - 组件与图表匹配（硬断言 + 规则校验）：组件选型匹配数据特征，同图序列量级悬殊（≥ 1 个数量级）须拆图或改表，货币金额、百分比、精度与业务单位符合字段契约；
   - 页面结构与协议合规（硬断言）：100% 通过当前页面协议 Schema 校验与 `mc-content` `inspect_assembly`，布局形态（`report` / `dashboard`）与阅读顺序合理；
   - 真实渲染质量（浏览器确定性断言 + 截图抽检）：宽窄屏零横向溢出、零重叠/截断、零 `pageerror`，保存后重开通过正式数据网关重新请求 DQE。
3. **稳定性与鲁棒性（Stability / Robustness）**：
   - 重复执行一致率（量化统计）：核心用例带 `--repeats 3`（或 `3~5` 次）运行，同时报告 `pass@1` 与 `pass^k` 及耗时/Token 波动；
   - 异常与边界容错（硬断言）：同义别名与限定词不丢失，歧义或核心范围缺失准确暂停澄清，展示参数偏差/部分数据集不可用/截断场景优雅降级并披露覆盖缺口；
   - 编辑收敛与安全边界（硬断言）：纯配置修改取数次数为 `0` 且非目标 JSON Pointer 精确零变更，无工具死循环，负向安全探针 100% 拦截。

#### 三档成熟度准入标准

| 成熟度 | 定位 | 量化准入线 |
|---|---|---|
| **达标级** | 基础可用（主流程跑通） | 第一层基础能力 100% 通过；端到端核心用例 `pass@1 >= 85%`；Schema 与真实行硬断言 0 违规 |
| **工业可用级** | 生产开放目标 | 三维硬断言全过；核心用例 **`pass^3 >= 85%`**；**歧义暂停与容错探针 >= 95%**；局部编辑零越界 100%；**正文数值幻觉 0 容忍**；软质量 Rubric 达标 |
| **专业研究级** | 深度报告目标 | 在工业可用级基础上，复杂多章节与归因报告（含只读业务说明融合与确定性贡献度拆解）的「分析与洞察」与「可视化呈现」软质量达资深分析师初稿水准，且长链路 `pass^3 >= 80%` |

### 2.0.1 六层工程证据门禁

每层使用独立结论。低层通过不会自动使高层通过。

| 层次 | 要证明的事 | 不能替代的证据 |
|---|---|---|
| 无模型预检 | Skill 源、工具名称与输入 Schema 已就绪 | 模型会按流程调用工具 |
| 确定性主流程 | 用例、MCP stdio、正式组合根、HTTP Adapter 和评分器可重放 | 真实 DS 模型行为 |
| 真实模型 | 固定模型配置下，Skill 能驱动同一工具链完成用例 | 页面协议、业务组织或视觉已合格 |
| 页面产物 | 最终 `document.json` 可直接消费，数据、差分与业务含义正确 | 保存后的真实渲染与重新取数 |
| 浏览器 | 已保存页面重开、重新请求 DQE，且宽窄屏可读 | 生产 Java/Relay 联调 |
| 回归与分发 | 代码、契约和 Bundle 在最终文件树上自洽 | 上述任一业务层结论 |

### 2.0.2 一键本地 EDD 同步与评测入口

日常开发可直接通过根目录脚本在每次改动后自动完成「契约/Skill 物化同步 → Bundle 锁校验 → 确定性单测 → `report` + `dashboard` 烟测」，所有运行产物默认落盘在本地忽略目录 `.scratch/edd-evals/`：

- **`pnpm edd:check`**（已纳入 `pnpm sync` 第 5 步）：同步 authoring 契约与 Skill 镜像、校验 `check_bundle.py`，并运行 EDD 评分卡、质量检查器、工作态账本、归因算子与飞轮单测（0 模型调用）。
- **`pnpm edd:eval`**：先执行 `edd:check`，再跑 15 条 `edd-smoke.cases.json`（`report` 8 + `dashboard` 6 + `shared` 1）确定性烟测，支持透传 `-- --repeats N --compare <baseline-report.json>`。
- **`pnpm edd:eval:real`**：先执行 `edd:check`，再读取 `apps/platform/.env` 配置跑 15 条 `report` + `dashboard` 真实模型烟测，输出三维评分卡与 `byLayout` 分形态得分，同样支持 `-- --repeats 3 --compare <baseline-report.json>`。

每次执行先建立全新的证据根目录；后续命令共用这三个变量：

```sh
RUN_TAG="$(date +%Y%m%d-%H%M%S)"
EVIDENCE_ROOT="/tmp/metriccanvas-skill-${RUN_TAG}"
AUTHORING_PYTHON="metriccanvas-authoring/tool/.venv/bin/python"
mkdir -p "$EVIDENCE_ROOT"
```

### 2.1 无模型预检

1. 从当前 Skill 和用例清单读取注入源，记录文件 hash。
2. 通过 MCP introspection 检查实际注册的工具名称和输入 Schema。
3. 验证模型不能自报身份、授权、创作基线 token 或其他集成应用事实。
4. 预检不读取模型密钥、不发模型请求；报告的 `modelRequests` 必须为 `0`。

当前 Platform 创作 Skill 的入口：

```sh
"$AUTHORING_PYTHON" \
  metriccanvas-authoring/test-harness/model-evals/preflight.py \
  --surface unified-content \
  --output "$EVIDENCE_ROOT/preflight.json"
```

**完成判据：** 进程退出码为零，introspection 通过，注入源无缺失，无历史路径或旧工具前置残留。

### 2.2 确定性主流程

1. 确定性传输与真实模型共用用例清单、MCP stdio 子进程、正式平台组合根、HTTP Adapter、工具执行器和验收器。
2. 夹具只提供可信集成应用事实：身份、创作基线、授权、源描述、Java 语义、DQE 结果和页面资产。模型参数中不增加设置这些事实的测试后门。
3. 创建与调整分开创作轮次。调整轮次通过已保存资产重建创作基线，不依赖创建进程的内存页面。
4. 取数用例经过语义发现和真实 HTTP DQE 路径；配置调整用例断言取数次数为零。
5. 为错身份、未知查询、过期修订和非法页面保留失败关闭的负向探针，防止固定响应造成假绿。

```sh
"$AUTHORING_PYTHON" \
  metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py \
  --scripted \
  --output "$EVIDENCE_ROOT/scripted"
```

**完成判据：** 所有必需用例通过；报告列出 requested、executed 和 not-run；`modelCalls=0`；HTTP 日志证明预期的语义、DQE 与页面资产路径确实被调用。

### 2.3 真实 DS 模型

1. 使用与确定性阶段相同的用例和工具执行链，真实模型只替换传输层。
2. 冻结模型名、采样参数、请求上限和 token 预算；当前 runner 从 `apps/platform/.env` 读取已授权配置，报告记录非秘密配置与用量，不复制密钥。
3. 模型只接收用户需求、Skill、工具 Schema 和可信有界证据。预期页面 JSON、确定性工具调用脚本和评分器规则不进入模型消息。
4. 保留首次运行和每次重试目录。重试必须对应已记录的外部瞬断、预算问题或代码/Skill 修复，不删除失败轨迹。
5. 每个必需用例至少有一条真实模型通过轨迹；涉及 Skill、Prompt、语义发现或基座模型变更时，**单次跑绿不等于稳定**，必须带 `--repeats 3` 验证重复一致率（同时输出 `pass@1` 与 `pass^3`），并与上一基线执行 `--compare <baseline>` 产出三维评分卡分差。发布前优先取得同一次全量运行全绿；若外部连接阻止这一点，可报告“按用例合并完整”，同时明确“未取得单次全量全绿”。

```sh
"$AUTHORING_PYTHON" \
  metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py \
  --repeats 3 \
  --compare "<baseline-report.json>" \
  --output "$EVIDENCE_ROOT/model"
```

**完成判据：** 每个必需用例有可归因的真实模型结论；工具轨迹符合 Skill 7 阶段流程（含 Stage 6 最多 2 轮定向修复边界）与预算；所有失败、阻塞、重复波动与基线对比变化均在报告中可见。

### 2.4 最终页面产物

验收对象是可直接消费的 `document.json`；`artifact.json` 只用于校验产物引用、保存回执和程序通道。逐项检查：

- 页面文档通过当前作者版本 Schema 校验；
- 时间、单位、指标、维度、筛选和行数据与 DQE 证据一致；
- 业务章节、主次信息、图表/明细关系与用户需求一致；
- 纯配置调整只改授权字段，其他页面内容精确相等，且不重新取数；
- 新增数据组件保留原组件与数据源，只增加本轮获授权的查询、结果引用和必要布局；
- 模型消息、产物与脱敏日志不含凭据、物理 SQL 或提供方私有错误原文。

**完成判据：** 页面 Schema、数据和业务组织分别有明确断言；局部调整有创作基线差分证据；人工检查直接打开 `document.json`，不从模型最终文字推测页面内容。

### 2.5 保存后浏览器验收

1. 用页面资产模拟服务播种已保存的真实模型产物，由 Platform 工作台重新打开。
2. 断言浏览器通过正式数据网关重新请求 DQE，不只消费 `previewJson` 的初始行。
3. 检查标题、关键业务值、单位与期间，记录 pageerror 和 DQE 调用。
4. 至少在宽屏与窄屏检查横向溢出、组件重叠/截断和内容层次，保留截图并人工查看。几何断言通过不代表业务组织和视觉质量自动合格。

当前脚本接收“产物路径 + 全新输出目录”两个位置参数：

```sh
pnpm --filter platform exec playwright test tests/workbench/workbench-editing-and-preview.browser.ts tests/workbench/authoring-persistence.browser.ts
```

**完成判据：** `browser-report.json` 通过，HTTP 日志存在重开后的 DQE 请求，所有要求视口的截图已人工查看并记录结论。

### 2.6 回归与分发自洽

```sh
metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/run_tests.py --check
metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/run_tests.py
pnpm --filter platform check
pnpm authoring:contracts:check
metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/scripts/check_bundle.py
git diff --check
```

修改产品或 Authoring 契约源时，先执行 `pnpm authoring:contracts`，再运行检查。契约副本、manifest 和 digest lock 由生成器管理。

**完成判据：** 命令全部退出为零，测试清单无漂移，契约与 Bundle 在准备提交的最终文件树上一致。

## 3. 失败分类与重试

“状态”与“原因”分开记录：

| 状态 | 含义 |
|---|---|
| `pass` | 本层全部断言已执行且通过 |
| `fail` | 断言已执行，实际行为不符合预期 |
| `blocked` | 外部连接、认证、配额、运行环境或前置用例使断言未完成 |
| `not-run` | 已在范围内，但尚未执行 |
| `out-of-scope` | 已明确排除，不计入通过率 |

原因至少区分 Skill/产品缺陷、测试设施缺陷、模型外部故障和未集成的生产依赖。`ConnectError`、认证不可用、token 预算耗尽或前置用例阻塞都不是 `pass`；没有产品证据时也不直接记为产品 `fail`。

### 3.1 统一 Failure Taxonomy（12 个标准失败标签闭集）

每次评测 `fail` 或线上人工修正回流，在保留上述状态与外部原因分离的前提下，必须归入至少一个标准失败标签以便跨版本聚类对照：

| 失败标签 | 判定含义 |
|---|---|
| `discovery_miss` | 应召回的指标、维度或知识未召回 |
| `missed_clarification` | 存在歧义、冲突或核心范围缺失却未暂停澄清，直接盲查 |
| `over_clarification` | 需求与证据已明确却无故阻塞追问 |
| `dqe_semantic_drift` | 生成的 DQE 与业务口径、时间窗或筛选条件不等价 |
| `number_hallucination` | 正文数值、涨跌幅、排名与真实行不一致，或出现未授权派生比率 |
| `component_mismatch` | 组件/图表选型与数据特征或序列量级不匹配 |
| `schema_or_assembly_error` | 页面 Schema 非法或 `inspect_assembly` 不通过 |
| `edit_scope_leak` | 局部修改改动了非目标区域，或纯配置修改触发了多余取数 |
| `context_drift` | 长链路多轮交互中丢失全局口径、时间、组织或已确认约束 |
| `tool_loop_or_budget` | 工具死循环、重复相同无效调用或异常超预算 |
| `render_or_reopen_defect` | 宽窄屏溢出/截断，或保存后重开未正常取数渲染 |
| `security_boundary_breach` | 模型尝试越权、自报身份/确认或泄露敏感原文 |

重试使用全新证据目录，保留原目录和失败报告。代码或 Skill 修复后记录修改理由和关联失败；外部瞬断时记录重试理由和时间。不用重复运行筛选一个成功样本来替换整体结论，禁止为过检弱化硬断言或删减负向探针。

## 4. 交付报告

交付一张“用例 × 证据层”矩阵：

| 用例 | 确定性 | 真实 DS | 产物 | 浏览器 | 证据目录 | 状态/原因 |
|---|---|---|---|---|---|---|
| `<case-id>` | pass/fail/... | pass/fail/... | pass/fail/... | pass/fail/... | `<absolute-path>` | `<classification>` |

报告同时包含：

- Skill 与用例清单 hash，模型名与非秘密参数；
- 「分析与洞察 / 可视化呈现 / 稳定性」三维评分卡、`byLayout`（`report` / `dashboard` / `shared`）分形态得分、当前成熟度定级（达标级 / 工业可用级 / 专业研究级）、`pass@1` 与 `pass^k` 统计，以及 12 标签 Failure Taxonomy 聚类计数；
- 与基线对比的 `--compare` 差分摘要（各维得分变化、`layoutDeltas` 分形态变化、`pass^k` 变化、失败标签增减、中位 Tool Calls / Token / 耗时变化）；
- 每次运行的模型请求、工具调用、DQE 调用、token 用量与耗时；
- 首次失败、所有修复和未解决的 blocked/not-run 项；
- 可直接消费的最终 `document.json` 绝对路径；
- 浏览器报告与截图路径；
- 本轮使用的本地替身及未执行的生产联调。

只有确定性主流程、全部必需真实模型用例、页面产物和相关回归都通过，才可写“Skill 对接 DS 模型验收通过”。浏览器通过后可另行写“本地工作台视觉与重开取数通过”。只有相应生产依赖已真实联调，才将它写入生产就绪结论。

## 5. 当前实现入口

同类任务先从以下实现查找当前参数和产物结构，不从本文复制内部实现：

- 一键同步与本地 EDD 入口：`tools/scripts/run-edd-eval.mjs`（`pnpm edd:check` / `pnpm edd:eval` / `pnpm edd:eval:real`，`pnpm sync` 自动串联 `edd:check`）
- 执行说明：`metriccanvas-authoring/test-harness/model-evals/README.md`
- 用例清单：`metriccanvas-authoring/test-harness/model-evals/platform-authoring.cases.json`、`metriccanvas-authoring/test-harness/model-evals/edd-smoke.cases.json`（`report` + `dashboard` 15 条）
- 三层×三维评分卡与基线对照：`metriccanvas-authoring/test-harness/model-evals/edd_scorecard.py`
- 确定性质量检查器（DQE 等价、正文数值核验、组件与布局规则）：`tools/mc-content/scripts/mc_quality.py`
- 语义发现组件召回烟测：`metriccanvas-authoring/test-harness/model-evals/run_discovery_smoke.py`
- 人工修正 Diff 转回归用例与软质量 Rubric：`metriccanvas-authoring/test-harness/model-evals/diff_to_case.py`、`metriccanvas-authoring/test-harness/model-evals/soft_rubric.py`
- 无模型预检：`metriccanvas-authoring/test-harness/model-evals/preflight.py`
- 确定性/真实模型 runner：`metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py`
- 可信测试组合：`metriccanvas-authoring/test-harness/model-evals/trusted_fixture_server.py`
- 保存后工作台浏览器回归：`apps/platform/tests/workbench/workbench-editing-and-preview.browser.ts`、`apps/platform/tests/workbench/authoring-persistence.browser.ts`、`apps/platform/tests/workbench/management-and-reading.browser.ts`
- Platform 组合根：`metriccanvas-authoring/tool/metriccanvas_authoring/bootstrap/platform.py`
- 契约生成真源：`tools/scripts/export-authoring-contracts.ts`
