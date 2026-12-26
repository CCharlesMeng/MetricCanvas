# 创作 Skill 瘦身、Chart 调优能力补齐与纯 TS 评测演进方案

2026-12-26 · 完整实施方案（待确认，未开工）。全方案严格基于 **Relay 3.0.0 纯 TS / 零依赖 JS 四件套**（`packages/page` + `metriccanvas-authoring/core` + `tools/authoring-governance` + `relay-eval`），**零页面元数据 Schema 扩张**，保持 `mc-tools/cli.mjs` 严格无状态。

---

## 0. 目标与已确认原则

1. **消除仓内“历史 Python vs 纯 TS 四件套”双轨幻觉**：明确唯一主线，按风险分两步清理或归档旧 Python 资产与陈旧导航文档。
2. **无状态 JIT 报错导航 + 双层备选排序**：不在 `mc-tools/cli.mjs` 引入隐藏状态，也不强迫 Relay 改入参；所有确定性错误与 Lint 统一按 **`[首选精确修复, 安全退守方案]`** 输出 `fixOptions`，并将高频修错配方从先验 Skill 文档下沉到校验器/Linter。
3. **集中补齐 Chart / `echartsOption` 调整能力缺口**：从“禁用键盲拒 + 裸写 ECharts”升级为“**45 禁用键 JIT 定向导航 + `page.normalize` 自动升降级容错 + `chart.patch` 结构化高频调图糖衣 + 语义 Lint**”，不引入新页面 Schema 字段。
4. **纯 TS 评测提速与防过拟合**：在现有 `tools/authoring-governance/relay-eval/` 上补齐**单步切片真实评测（Checkpoint Replay）**、**Regression / Capability / Holdout 三分池**与**定期消融剪枝**。
5. **硬边界策略收口到 MC 纯 TS 包**：产物/编辑半径/阶段策略判定全部收口为 MC 纯函数，Relay 保持薄执行壳（管认证、数据隔离、HITL 令牌、`turnId` 与工具裁剪）。

> **前置红线（遵守 `AGENTS.md`）**：凡波次涉及改动 `metriccanvas-authoring/skill/**`、`.agents/skills/**` 或 `tools/authoring-governance/**` / `pnpm relay:handoff` 产物，实施前必须先补齐对应评测用例并固化改前基线，改后做回归对照。

---

## Wave 0：清理造成幻觉的旧链路与文档（分 0A / 0B 两步）

### 现状盘点（幻觉来源）

当前仓内并存两套不同时期的创作分发链，文档未做清晰主次隔离，极易误导开发者与 AI Agent：

| 资产 | 性质 | 当前 CI/脚本引用情况 | 处置建议 |
|---|---|---|---|
| `tools/authoring-governance/` + `metriccanvas-authoring/core/` | **现行唯一主线**：Relay 3.0.0 纯 TS/JS 双 Profile 四件套与 TS `relay-eval` | `pnpm relay:handoff`、`pnpm governance:check`、`pnpm relay:eval` | 明确标为唯一主线真源 |
| `tools/mc-content/scripts/*.py`（`mc_layout_compiler.py`、`mc_quality.py` 等） | **历史 1.x/2.x Python `mc-content` 包** | 仍挂载于 `package.json`（`mc:content:*`）与 `.github/workflows/ci-full.yml`（L94–161） | **0A 标明冻结/历史兼容**；**0B 确认无外部消费方后连同 CI 一并下线** |
| `tools/authoring-e2e/*.py` | 历史 Python Mini-Relay 回放脚本 | 仍挂载于 `.github/workflows/ci-full.yml`（L111） | **0A 标明历史兼容**；**0B 确认迁至 TS `relay-eval` 后退场** |
| `metriccanvas-authoring/tool/` & `test-harness/model-evals/` | 历史 Python Platform MCP + EDD 跑分链 | `package.json`（`edd:eval*`）与本地验收文档引用 | **0A 明确限定作用域为“Platform Python 旧链路”**；**0B 随 Platform 切换纯 TS 核后清理** |
| `docs/plan/2026-12-08-relay-edd-and-workflow-handoff.md`、`docs/agents/skill-ds-model-acceptance.md`、`metriccanvas-authoring/SOURCES.md`、`tools/mc-content/README.md` | 文档入口未区分主线与历史兼容层 | 易被检索直接命中并误当成 Relay 3.0 现状 | **0A 立即加注主线/历史边界声明并归档被替代的交接稿** |

### Wave 0 交付动作

- **Wave 0A（零破坏，立即执行）**：
  1. 在 `AGENTS.md`、`docs/agents/local-authoring-skill-maintenance.md`、`docs/agents/skill-ds-model-acceptance.md`、`metriccanvas-authoring/SOURCES.md`、`tools/mc-content/README.md` 顶部统一增加**“主线架构声明”**：明确 Relay 3.0.0 四件套与离线评测均为纯 TS / Node 22+ JS（入口在 `tools/authoring-governance/` 与 `metriccanvas-authoring/core/`），Python `mc-content` / `model-evals` 仅属历史兼容维护态，新能力不再往 Python 侧追加。
  2. 将已被 Relay 3.0.0 纯 JS 四件套替代的旧交接文档迁入 `docs/archive/`（并在 `docs/plan/README.md` 清理入口）。
- **Wave 0B（需确认外部零消费方后执行）**：
  1. 盘点 `mc_quality.py` 中尚未迁入纯 TS 的独特校验（重点：`verify_report_numbers` 正文数值锚定、`SERIES_SCALE_DISPARITY` 量级悬殊检查），迁入 `packages/page/src/lint/` 或 `tools/authoring-governance/relay-eval/score.ts`。
  2. 从 `.github/workflows/ci-full.yml` 与 `package.json` 移除 `mc:content:*` 及 `tools/authoring-e2e/*.py` 历史门禁，物理删除退场的 Python 目录并同步 `docs/archive/` 收口记录。

---

## Wave 1：JIT 报错导航升级 + `[首选精确修复, 安全退守方案]` 统一规范

### 识别到的现状缺口

1. `packages/page/src/validate/semantic-diagnostic-enrichment.ts` 已为 13 条语义规则提供 `code` / `relatedPaths` / `fixOptions`，但部分规则仅有 1 条建议，未统一按 `[首选精确修复, 安全退守方案]` 排序；
2. `packages/page/src/components/chart-option.ts` 全部报错仍为裸文本 `issue(path, message)`，**无 `code`、无 `hint`、无 `fixOptions`、未接入 `semantic-diagnostic-enrichment.ts`**；
3. `metriccanvas-authoring/skill/metriccanvas-local-authoring/references/` 中 `region-local-filter-repair.md`、`period-selection-repair.md` 等高危语义坑仍停留在先验 Markdown 文档，校验器未自动检出。

### Wave 1 交付动作

1. **建立诊断排序契约（无状态防死循环）**：
   - 在 `packages/page/src/validate/semantic-diagnostic-enrichment.ts` 与 `packages/page/src/lint/` 中，将高频结构/语义报错的 `fixOptions` 统一规范为至少两项：`[首选精确修复（直接给最小合法字段/JSON 骨架）, 安全退守方案（最小可用替代或清理冲突项）]`。
2. **45 个 `echartsOption` 禁用键与根入口接入 JIT 导航**：
   - 为 `packages/page/src/components/chart-option.ts` 补齐稳定错误码（`CHART_OPTION_UNSUPPORTED_ROOT`、`CHART_OPTION_FORBIDDEN_KEY`、`CHART_OPTION_PROTECTED_KEY`、`CHART_OPTION_COLLECTION_OVERFLOW`、`CHART_OPTION_PIE_NO_GRID`、`CHART_OPTION_HTML_TOOLTIP`、`CHART_OPTION_INVALID_FORMATTER` 等）；
   - 在 `semantic-diagnostic-enrichment.ts`（或独立 `chart-option-diagnostics.ts`）为高频踩雷键提供精准重定向 `fixOptions`：
     - 根键 `title` → `[删除 echartsOption.title，改在组件顶层 props.title 声明标题, 移除标题改由所属分区 title 承接]`
     - `markLine` / `markPoint` / `markArea` → `[删除 markLine，在 props.series[] 新增 { value: <常量>, label: "..." } 常量参考线, 移除参考线保持纯净数据图]`
     - `yAxisIndex` / `xAxisIndex` → `[删除 yAxisIndex，改设 props.dualAxis: true（barChart 同步在 series[] 写 axis: "primary"|"secondary"）, 保持单轴或拆为两张独立图表]`
     - `stack` / `stackStrategy` / `stackOrder` → `[删除 echartsOption 中的 stack，改设 props.stacked: true（barChart 支持 series[].stackOrder）, 改为普通分组图]`
     - `valueFormatter` → `[删除 valueFormatter，改在 props.series[].format 或数据源 fields[].format 声明标准格式枚举, 沿用字段契约默认格式]`
     - `data` / `dataset` / `encode` / `dimensions` → `[删除数据类键，数据绑定一律通过 data.main + props.xField/categoryField + props.series[] 完成, 清空该 echartsOption 节点]`
     - `series[i]` 越界或含 `id`/`name`/`type` 保护键 → `[仅保留与 props.series 等长的样式补丁并删除 id/name/type, 移除 echartsOption.series 改用 props 顶层开关]`
     - `pieChart` 写 `grid`/`xAxis`/`yAxis` → `[删除 grid/xAxis/yAxis，改用 echartsOption.series[0].center/radius 调整饼图位置与大小, 移除 echartsOption]`
3. **补齐跨节点语义 Lint，给 `*-repair.md` 减负**：
   - 在 `packages/page/src/lint/component-diagnostics/filter-rules.ts` 补齐两项高危反模式诊断（附带两档 `fixOptions`）：
     - `FILTER_HIDDEN_WITHOUT_BINDING_WHEN`：局部 `filterGroup` / 筛选控件声明了 `visibleWhen` 但关联数据源 `filterBindings` 未声明对应的 `when`（给出提示区分“隐藏即暂停查询”vs“隐藏仍保留过滤”）；
     - `PERIOD_FIXED_MONTH_UNDER_PERIOD_FILTER`：页面使用 `timeRange + display: "period"`（支持年/季/月）但非趋势普通指标查询绑定仍显式硬编码 `periodPolicy: { kind: "fixed", period: "month" }`（提示核对是否需移除 `periodPolicy`）。
   - 完成后精简 `region-local-filter-repair.md`、`period-selection-repair.md` 中的冗余铺垫，保留最短路由与验收核对表。

---

## Wave 2：Chart / `echartsOption` 能力缺口修复（零 Schema 变更）

### 识别到的现状缺口

1. **`page.normalize`（`metriccanvas-authoring/core/page/authoring-tolerance.ts`）对 Chart 零容错**：目前 `normalizeSingleComponent` 仅处理 `table.defaultSort` 与 `iocHeader.back`，模型在图表上最常犯的机械小错（`barChart` 写 `xField`、`lineChart` 写 `categoryField`、`echartsOption.title`、无害禁用键 `toolbox`/`silent`、单系列 `echartsOption.series` 漏写数组、图例放底部忘记加 `grid.bottom`）全部直接打回；
2. **缺少高频调图结构化操作**：模型想改“图例放底部 / 把第二条线改虚线和蓝色 / Y 轴从 0 到 100 / 加一条 80% 达标线 / 柱宽调细”时，不得不在 `props.*` 与深层嵌套且按数组下标对齐的 `echartsOption.series[i]` 之间手工拼装，极易下标错位或踩禁用键；
3. **`packages/page/src/lint/component-diagnostics/chart-rules.ts` 缺 4 类高频图表质量规则**（`lineChart` 误写 `series[].axis`、单系列开 `dualAxis`、图例与 `grid` 防重叠缺留白、同轴量级悬殊 ≥ 10x）。

### Wave 2 交付动作

1. **增强 `page.normalize` 的零歧义 Chart 容错（`metriccanvas-authoring/core/page/authoring-tolerance.ts`）**：
   - 轴字段别名自动归一：`barChart.props.xField`（当无 `categoryField` 时）→ `categoryField`；`lineChart.props.categoryField`（当无 `xField` 时）→ `xField`；
   - `echartsOption` 确定性升降级与净化（全部记入 `adjustments` 透明可审计）：
     - `echartsOption.title.text` 提升至 `props.title`（若 `props.title` 为空）并删除 `echartsOption.title`；
     - `echartsOption.series` 为单对象且 `props.series.length === 1` 时自动包装为单元素数组；
     - 剥离 `echartsOption.series[i]` 上的保护键 `id` / `name` / `type`（保留样式键）；
     - `echartsOption.series[].stack` 为真值且 `props.stacked` 未声明时，提升 `props.stacked = true` 并剥离 `stack`；
     - 剥离无害噪声键 `toolbox` / `silent` 及 `pieChart` 上非法的 `grid` / `xAxis` / `yAxis`；
     - `barChart` / `lineChart` 声明 `echartsOption.legend.bottom`（或 `top`）但未声明对应 `echartsOption.grid.bottom`（或 `top`）时，自动补齐安全留白（如 `bottom: 40`、`containLabel: true`）。
2. **新增纯 TS 确定性调图糖衣操作 `chart.patch`（接入 `mc-tools/cli.mjs` 的 Dashboard & Report 双 Profile）**：
   - 位置：`metriccanvas-authoring/core/page/chart-patch.ts`（纯函数，输出 100% 过 `parsePage` + `chartOptionErrors` + `lintPage` 校验，**不改页面 Schema**）。
   - 输入按 `componentId` 定位，支持 5 组覆盖 ~90% 调图需求的声明式意图：
     - `legend`: `{ show?, position?: 'top' | 'bottom' | 'left' | 'right' }`（自动同步调整 `echartsOption.grid` 防遮挡）；
     - `palette`: `string[]`（写入 `echartsOption.color`）；
     - `seriesStyles`: 按**字段名或系列标签名**索引（彻底消灭 `echartsOption.series[i]` 下标错位！），支持 `{ color?, lineType?: 'solid'|'dashed'|'dotted', lineWidth?, smooth?, areaGradient?, barWidth?, barMaxWidth?, labelShow?, labelPosition?, axis?, kind?, format?, unit? }`，自动分流至 `props` 与安全对齐的 `echartsOption.series[idx]`；
     - `xAxis` / `yAxis`: `{ hide?, min?, max?, splitNumber?, labelRotate?, labelMode?, name? }`，自动分流至 `props.hideYAxis` / `props.categoryLabels` 与安全 `echartsOption.xAxis` / `yAxis`；
     - `referenceLines`: `Array<{ value, label?, color?, lineType? }>`，编译为合法常量系列 `props.series[]` + 对应线型补丁。
   - 长尾样式仍保留 `rawEchartsOption`（受控深合并 + 立即过 Wave 1 的 `chartOptionErrors` JIT 校验）。
3. **补齐 `chart-rules.ts` 缺失语义 Lint**：
   - `CHART_LINE_SERIES_AXIS_IGNORED`（`lineChart.props.series[]` 误写 `axis`）；
   - `CHART_DUAL_AXIS_SINGLE_SERIES`（`dualAxis: true` 但系列数 `< 2`）；
   - `CHART_ECHARTS_LEGEND_GRID_OVERLAP`（`legend` 设在底部/顶部/右侧但 `grid` 缺少对应留白，提示可直接跑 `page.normalize` 或 `chart.patch`）；
   - `CHART_SERIES_SCALE_DISPARITY`（当数据源含静态行或 dry-run 样本行时检测同轴系列极值差 ≥ 10 倍，承接原 Python `mc_quality.py` 能力）。
4. **同步组件卡与治理门禁**：更新 `tools/authoring-governance/{dashboard,report}/components/{barChart,lineChart,pieChart}.md` 指向 `chart.patch`，并新增自测向量至 `profile-cli-dashboard.ts` / `profile-cli-report.ts` 与 `packages/page/tests/diagnostics-and-errors.test.ts`。

---

## Wave 3：纯 TS `relay-eval` 评测体系升级（提速 + 防过拟合 + 减法治理）

在现有纯 TS [tools/authoring-governance/relay-eval/](file:///Users/moon/Documents/Code/公司项目/DataDashboard/tools/authoring-governance/relay-eval/README.md) 上做 3 项增量增强，不另起炉灶：

1. **单步切片真实评测（Checkpoint Replay）**：
   - 扩展 `relay-eval/replay.ts` 与 `live-runner.ts`，支持按冻结的 `checkpoint` 快照（固定前置对话上下文、真实返回的数据摘要与基线文档）仅对**单个创作环节**（如 Chart 样式微调、组件选型、查询修正、正文事实核验）执行真实模型重放（默认 `--repeats 5`）；
   - 首批建立 8~10 条 Chart 调整 & JIT 报错自愈切片用例，作为 Wave 1–2 的改前基线与改后回归对照。
2. **评测集三分（Regression / Capability / Holdout）**：
   - 在 `relay-eval/cases.ts` 与用例元数据增加 `tier: 'regression' | 'capability' | 'holdout'` 标签：
     - `regression`：PR/发版硬门禁（目标 `pass^3 >= 95%`）；
     - `capability`：高难爬坡题（不卡合并，跟踪增量收益）；
     - `holdout`：独立盲测清单路径（发版前由流水线/维护者单独执行，不暴露给日常调优代理，防止过拟合）。
3. **季度/换模“消融剪枝”机制（Skill Pruning）**：
   - 在 `relay-eval` 增加 `--ablate-doc <relative-path>` 开关（临时屏蔽指定参考文档或卡片跑指定切片集），量化“删掉某份参考后通过率/Token/轮次变化”；凡删去后 `pass^3` 不降反稳的冗余规则，纳入常规删减清单。

---

## Wave 4：硬边界策略纯函数化（MC 策略层 vs Relay 薄执行壳）

延续现有无状态纯 JS CLI 架构，在不破坏 Relay 3.0.0 现有契约的前提下，提供一个可选的纯函数策略入口（`turn.policy` / `gate.evaluate`）：

- **MC 纯 JS 包输出策略**：给定 `{ profile, intentKind, stage, validationReport, lintReport, repairRound }`，纯函数返回 `{ action: 'allow' | 'repair' | 'halt', allowedOperations, recommendedDocs, budgetLimit }`（例如 `pureConfigEdit` 直接把 `allowedOperations` 裁剪为不含取数工具，`repairRound >= 2` 返回 `halt`）。
- **Relay 侧保持薄执行壳**：只管不可伪造的信任根（用户认证、DQE 真实行隔离、HITL 确认令牌、`turnId` 防串写、CAS 保存），以及按需消费 `allowedOperations` 裁剪暴露给模型的工具列表；业务规则调整无需跨仓改 Relay 代码。

---

## 执行排期与验证口径

| 波次 | 范围与主要改动位置 | 本地验证与交付门禁 | 依赖 / 需确认项 |
|---|---|---|---|
| **Wave 0A** | 文档主线声明 + 旧交接归档 | `pnpm docs:check`、`pnpm verify:fast` | 无，可立即执行 |
| **Wave 1** | `packages/page/src/components/chart-option.ts`、`validate/semantic-diagnostic-enrichment.ts`、`lint/component-diagnostics/filter-rules.ts` | 先立基线；定向 Vitest + `pnpm verify:fast` + `pnpm sync` | 无 |
| **Wave 2** | `metriccanvas-authoring/core/page/{authoring-tolerance,chart-patch}.ts`、`packages/page/src/lint/component-diagnostics/chart-rules.ts`、`tools/authoring-governance/profile-cli-*.ts` | 先立基线；Chart 切片评测改前/改后对比 + `pnpm relay:handoff` 离线自检 + `pnpm verify:fast` | 无 |
| **Wave 3** | `tools/authoring-governance/relay-eval/{replay,live-runner,cases,score}.ts` | `relay-eval` 单测 + 冻结切片回放 + `--gate` 校验 | 无 |
| **Wave 0B** | 退场旧 Python `mc-content` / `authoring-e2e` 与对应 `ci-full.yml` 任务 | `pnpm verify:fast` + 远端 `ci-full` | **需先确认外部是否已零消费 Python `mc-content.tar.gz` 与 `model-evals`** |
| **Wave 4** | `metriccanvas-authoring/core/` 新增无状态 `turn.policy` 出口 + Relay 侧按需对接 | 纯函数单测 + `pnpm relay:handoff` 自检 | 与 Relay 侧排期对齐（MC 可先行无破坏落地） |
