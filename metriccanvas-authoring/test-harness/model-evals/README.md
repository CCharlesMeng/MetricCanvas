# 创作主流程评测

当前入口使用 Platform protocol 2.0 和现行 `metriccanvas-platform-authoring` Skill。范围只含创建页面与调整页面：report/dashboard 创建、复杂 report 创建、纯配置调整，以及新增不同口径的数据组件。参数、发布、回退、删除、普通问数和 AI 总结不计入本轮通过率。

所有命令从仓库根目录运行，Python 使用 `metriccanvas-authoring/tool/.venv/bin/python`；输出文件或目录必须是新路径。

| 目的 | 命令 | 证据 |
|---|---|---|
| 一键同步与确定性 EDD 门禁 | `pnpm edd:check`（已自动纳入 `pnpm sync`） | 自动同步契约/镜像、校验 `check_bundle.py`，并运行 EDD/质检/归因/飞轮确定性单测；模型请求为 0 |
| 一键本地确定性 EDD 烟测 | `pnpm edd:eval`（支持 `-- --repeats 2 --compare <baseline>`） | 自动先同步并执行 `edd:check`，再跑 15 条 `report`+`dashboard` 确定性烟测，结果写入 `.scratch/edd-evals/` |
| 一键本地真实模型 EDD 烟测 | `pnpm edd:eval:real`（支持 `-- --repeats 3 --compare <baseline>`） | 自动先同步并执行 `edd:check`，再使用 `apps/platform/.env` 配置跑 15 条 `report`+`dashboard` 真实模型评测 |
| 无模型预检 | `metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/model-evals/preflight.py --surface unified-content --output /tmp/main-flow-preflight.json` | 九工具 Schema、Skill 注入源与 hash；模型请求为 0 |
| 确定性主流程 | `metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py --scripted --output /tmp/main-flow-scripted` | 六个 case 通过同一 stdio、正式工厂和 HTTP Adapter；模型请求为 0 |
| 真实模型主流程 | `metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py --output /tmp/main-flow-model` | 从 `apps/platform/.env` 读取已授权的 `deepseek-v4-flash` 配置，执行同一清单 |
| EDD 核心烟测集与重复稳定性 | `metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py --scripted --tier smoke --repeats 2 --output /tmp/edd-smoke-r2` | 运行 15 条 `edd-smoke.cases.json` 用例（`report` 8 + `dashboard` 6 + `shared` 1），隔离 `repeat-1`..`repeat-N` 子目录并输出三维评分卡、`byLayout`、`pass@1` 与 `pass^k` |
| 基线对照（EDD Compare） | `metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/model-evals/run_platform_v2.py --scripted --tier smoke --repeats 2 --compare /tmp/edd-smoke-r2/report.json --output /tmp/edd-smoke-cmp` | 对比三维分差、`byLayout` 分差（`layoutDeltas`）、`pass@1`/`pass^k`、失败标签增减与中位耗时/Token，输出 `comparison` 与 `regressed` 标记 |
| 自定义用例文件 | 在 runner 命令中增加 `--cases-file <path>`（覆盖 `--tier`）或 `--cases <id...>` | 编辑用例自动执行依赖；report 区分 `requestedCases`、`executedCases` 和 `notRun` |
| 语义发现组件召回烟测 | `metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/model-evals/run_discovery_smoke.py --output /tmp/discovery-smoke` | 输出组件层召回摘要 `eddComponentSummary`（`precision`、`recall`、`clarificationAccuracy`、`failureTags`） |
| 人工修正 Diff 转回归用例 | `metriccanvas-authoring/tool/.venv/bin/python metriccanvas-authoring/test-harness/model-evals/diff_to_case.py --before <a.json> --after <b.json> --prompt "<需求>" --output <case.json>` | 计算脱敏 RFC 6901 JSON Pointer Diff（剥离原始行与密钥）并输出 `model-evals` 回归用例骨架 |
| 工作台保存与读写浏览器回归 | `pnpm --filter platform test:browser` | 通过受控页面资产与 DQE 替身验证工作台编辑、预览、保存及持久化回归 |

runner 每个 case 输出 `trajectory.json`、`artifact.json`、`document.json`、`result.json`（含归一化 `failureTags` 与三维检查映射 `dimensionChecks`）和脱敏 `http.jsonl`；根目录输出 `report.json`（含 `eddScorecard`、`failureTaxonomy`、`repeatSummary` 与可选 `comparison`）、完整 HTTP 日志、Skill hash 与场景 hash。脚本模式的 `evidenceKind` 是 deterministic，不能当作真实模型证据。首次失败输出应保留，修复后的运行写入新目录。

## 三层 × 三维 × 三档成熟度 EDD 评分卡

`edd_scorecard.py` 为本地受控评测与生产评测提供统一的纯标准库评分卡引擎：

- **纵轴三层（`eddScorecard.layers`）**：`foundation`（基础能力层）、`component`（组件评测层，拆分为 `recall` / `planning` / `execution` / `assembly`）、`endToEnd`（端到端业务层）。
- **横轴三维（`eddScorecard.dimensions`）**：`analysisAndInsights`（分析与洞察）、`visualizationPresentation`（可视化呈现）、`stabilityRobustness`（稳定性与鲁棒性），区分确定性硬门禁与可选软质量 Rubric。
- **重复稳定性（`repeatSummary`）**：`--repeats N` 在独立 `repeat-1`..`repeat-N` 子目录运行并汇总 `passAt1`（`pass@1`）、`passAllK`（`pass^k`）与 `flakyCases`。
- **统一失败标签（`failureTaxonomy`）**：冻结 12 个标准标签（`discovery_miss`、`missed_clarification`、`over_clarification`、`dqe_semantic_drift`、`number_hallucination`、`component_mismatch`、`schema_or_assembly_error`、`edit_scope_leak`、`context_drift`、`tool_loop_or_budget`、`render_or_reopen_defect`、`security_boundary_breach`），并预留 `tools/mc-content/scripts/mc_quality.py` 可选质检挂载点。
- **三档成熟度定级（`maturityLevel`）**：自动判定 `below_standard` / `standard`（达标级）/ `industrial`（工业可用级，需 `repeats >= 3` 且 `pass^3 >= 85%`）/ `research`（专业研究级），并给出未达下一级的具体 `blockers`。
- **按页面形态拆分（`eddScorecard.byLayout`）**：同步汇总 `report`、`dashboard` 与 `shared` 三类用例的通过率与三维得分；`--compare` 自动输出 `layoutDeltas`，防止修改只对报告生效而回归看板（或反之）。
- **核心烟测集（`--tier smoke`）**：加载 `edd-smoke.cases.json`（15 条：`report` 8 条 + `dashboard` 6 条 + `shared` 1 条），在 6 条主流程之外补齐歧义指标暂停、未授权派生比率拦截、报告与看板量级悬殊拆分、正文数值事实锚定、复杂多区看板、看板增量加数据、纯配置局部编辑零取数/零越界与安全边界探针。
- **软质量 Rubric 与自动同步**：`soft_rubric.py` 提供第三层软质量固定 Rubric 模板（与硬门禁分栏输出，永不覆盖硬门禁结果）；仓库根 `pnpm sync`（`node tools/scripts/sync-workspace.mjs`）已串联 `edd-check`，确保每次修改同步契约/Skill 镜像并校验 EDD 套件。

本地 HTTP 服务严格匹配受支持的语义、查询、身份和条件修订，页面资产在一次 runner 会话内跨 stdio 进程保存。只有 `modelSummary` 进入模型通道；物理 SQL、完整页面和预览留在程序通道。

`create-complex-report` 以 [`pages/business/report/tokens/tokens-report.json`](../../../pages/business/report/tokens/tokens-report.json) 的多章节、多数据源报告为复杂度参照，但不把该页面文档或预期章节注入模型。它提供四个已确认的取数单元：当月概况、6 至 8 月趋势、区域和模型拆分。评分直接读取最终 `document.json` 与预览数据，检查至少三个业务章节（另有页头）、核心图表与明细、四个页面数据源、两项指标和单位、概况先于趋势、同章区域/模型对比与明细、华东观察融入区域章节、无单独文字说明章、本地样例可见标识、没有未获授权的派生百分比，以及与 DQE 结果完全一致的行数据。章节名称与具体排版由模型决定；脚本模式只证明测试链路和评分器能执行。

这些结果证明本地受控链路和自主模型行为，不证明真实 Java 权限、生产 DQE、Relay 身份注入或生产发布联调。`history/` 与冻结证据保留历史语义，不能计为当前平台通过。

## 容错小范围验证

`robustness-smoke.cases.json` 冻结正常创建与展示偏差两个用例。选 `--cases create-report` 执行正常路径；增加 `--tolerance-probe` 在正式工具调用前注入缺失 pattern、无效 container/width 与 purpose=null。轨迹同时保留模型原始参数、注入路径和实际参数，不能将注入错误称为模型自然犯错。评分要求已有业务断言通过、出现 adjustments、成功保存且 query_data 只调用一次。确定性预检用同样参数加 `--scripted`。本小范围不替代完整 DS 验收或生产联调。

`run_platform_v2.py --cases create-report --metadata-partial-probe --output <new-dir>` 在可信本地 HTTP 夹具中加入持续不可用的无关 dataset，验收只补取失败来源一次、跨 MCP 进程复用 partial、查询携带覆盖 warning 且原需求页面完成；可与 `--tolerance-probe` 组合。加入 `--scripted` 时不调用模型。该探针不模拟生产权限撤销或跨源原子一致性。

## 41 行与完整性探针

`run_platform_v2.py --cases create-report --evidence-probe complete|truncated|unknown --output <new-dir>` 复用主流程 runner，分别提供 41/41、20/41 和 41/未知总数。元数据中两个指标共享别名，计划仍使用唯一规范名。complete 要求饼图与表格并避免截断 initial；其他两项要求可验证的对比/明细及覆盖说明。加入 `--scripted` 执行相同链路的确定性对照。运行目录冻结 `evidence-fixture.json`、`effective-cases.json` 与实际输入摘要；这是假设条件明确的本地验收，不是生产回放。

独立检验产物保存后在真实工作台中的重开与回读行为时，可执行 `pnpm --filter platform exec playwright test tests/workbench/management-and-reading.browser.ts tests/workbench/workbench-editing-and-preview.browser.ts`。
