# 报告与报表双包拆分、知识入口重构及示例治理主计划

日期：2026-11-30。基线：`origin/main` @ `1da03ad0b2781103e798cf26a6b71a130aa3befa`（页面 Schema 真源 `6.143`，已合入 `feat/page-i18n` 与 Wave 0–4 架构治理且 CI 全绿）。

状态：**Phase 0–3、`metriccanvas-local-authoring` v1.106.0（1:1 组件卡 + 10 份 L1 黄金示例 100% 组件覆盖）、批次 2（Relay `mc-tools/cli.py` 双 Profile 合流与旧 v1 裁剪）及批次 3（无 Relay 本地三层端到端验收环）本仓实现与本地验收已全部完成**（位于独立工作树分支 `feat/authoring-profile-batch1`；线上真实 Relay 接入与部署切换另验）。

## 1. 背景与核心问题

1. **业务边界**：`report` 为**报告**，`dashboard` 为**报表**，在 Relay 侧由两套独立的上层 Skill 消费，但底层共用 MetricCanvas 的产品协议与统一运行时（当前 `metriccanvas-authoring/mc-content/` 物化体量约 34 MB，其中 14 MB 为 conformance 测试向量、9.6 MB 为未裁剪参考手册，报告与报表/IOC 内容混装；`tools/relay-reference/` 消费基线仍停留在 `0.5.1` / Schema `6.120`）。
2. **入口分散与文档膨胀**：`metriccanvas-local-authoring/references/` 顶层散落 28 个 `.md` 文件，`docs/page-metadata/` 非组件机制文档达 342 KB、单 `table.md` 达 91 KB；过去按业务场景和线上踩坑持续追加 `.md` 补丁导致结构失控。
3. **示例污染**：`pages/` 共 263 页，横跨 115 个 `schemaVersion`（`6.5`–`6.142`），193 页（73%）`< 6.100`，50 页仍使用 `schema.authoring.json` 已标记 `deprecated` 裁剪的根级 `iocHeader`，另有 9 个 `pages/temporary/` 诊断临时页；285 个示例未加筛选地涌入创作参考目录，而带结构化任务说明的仅有 17 个。
4. **三个真实开发痛点**：
   - 高度依赖用户手工提供正确 DSL 样例；
   - 错误提示不够准确（跨节点语义错误缺少 `relatedPaths` 与 `fixOptions`，且未区分协议错、静态风险预警与外部 DQE/网关前置）；
   - 表格类复杂组件（多指标表、多对象表）的搜索、排序与后端分页经常不能一次达到预期。

## 2. 总体架构设计（已共识原则）

### 2.1 单源共享核心 → 按 Profile 双包最小化分发

仓内只维护一套真源（`@metriccanvas/page`、`metriccanvas-authoring/core/`、统一文档与 L1 示例），构建侧按 `--profile report` 与 `--profile dashboard` 分别投影为两套最小化四项包（`mc-content/`、`mc-content.md`、`mc-tools/`、`mc-tools.md`），并同步供给 `metriccanvas-local-authoring`：

| 维度 | `report`（报告）四项包 | `dashboard`（报表）四项包 |
| :--- | :--- | :--- |
| **裁剪后 Schema** | `schema.authoring.report.json`（保留 `layout:"report"`、`reportHeader`、`aiSummary`、基础 10 类组件、日期筛选、基础查询） | `schema.authoring.dashboard.json`（保留 `layout:"dashboard"`、`iocHeader`、复杂表格、`pagedJoin`/`pagedUnion`、多类筛选与下钻；裁掉 `aiSummary`/`reportHeader`） |
| **剔除的公共包袱** | 剔除 14 MB conformance 测试夹具、140+ 历史兼容 `deprecated` 字段、旧 MCP 迁移文档 | 同左 |
| **工具范式差异** | 模板化章节叙事，延续受控 `compose` / `edit` 为主，强约束换高稳定性 | 协议已达 213 项能力、19 类组件，不再强追 O(N) 细粒度 `edit` 原语；转向 **`scaffold` 脚手架 + `scan`/`rebind`/`patch` 局部改造 + 强 `validate`/`Table Linter`**；完整页面文档与授权查询结果仍留在 Relay 程序通道，不破坏安全与上下文边界 |

### 2.2 知识与流程防膨胀机制：封闭集合 + 动静分离

彻底杜绝“按 300 个业务场景无限加文件”以及 `workflow` 与 `spec` 职责打架：

1. **知识主入口极简**：对外主入口只保留两条知识树——**`patterns/`（有限拓扑结构，不按业务域命名）** + **`components/`（跟随组件枚举）**。
2. **横切机制封闭封顶（`specs/`，全仓最多 4 个固定文件）**：严格 1:1 绑定 `packages/page/src/schema/` 的 4 类非组件顶层原语（`data-sources.md`、`filters-and-params.md`、`formats-and-conditions.md`、`interactions-and-export.md`），`report` Profile 裁剪为 2 个；通过 **CI 封闭白名单门禁** 禁止任何 PR 私自按业务场景新增文件。
3. **动词与名词彻底切分（单向依赖）**：
   - `workflows/`（纯动词）：只写工具调用顺序、条件分支与收口判定；**CI 禁止出现 JSON DSL 代码块与具体协议字段规则**。
   - `patterns/`、`components/`、`specs/`（纯名词）：只写选型判据、跨节点对齐事实与运行前置；**CI 禁止出现操作流程步骤词与 `6.xx 起` 历史演进散文**，单张上限 4 KB。
4. **“先 Linter 后文档”准入原则**：凡静态校验器能判定并给出 `fixOptions` 的硬约束，下沉到 `validate` / `Table Capability Linter`，不靠文档背诵。

### 2.3 `pages/` 四层治理与完整性机器自证

不在 `pages/` 之外维护脱节副本，而是按身份分层并建立机器覆盖矩阵：

- **L1（Canonical / Golden 黄金示例）**：必须使用最新 `schemaVersion`、100% 通过 `pnpm validate` 与 `schema.authoring.<profile>.json`（零 `deprecated` 字段）、精简干净；**只有 L1 进入 AI 创作包**。
- **L2（Capability 能力回归页）**：保留原位继续服务 Playground 演示与单测（零破坏），但切断进入 AI 创作包的导出通道。
- **L3（Business 业务完整页）**：用于完整业务/集成回归，不作为零样本骨架喂给模型。
- **L4（Temporary / Legacy 隔离清理）**：核对引用后清理 `pages/temporary/` 与散落文件，历史兼容测试明确归入 compat 夹具。
- **机器完整性证明**：以 `packages/page/src/version.ts` 注册能力 + `schema.authoring.<profile>.json` 分支为分母，脚本自动扫描 L1 JSON 产出覆盖矩阵；每项能力必须显式归入 `COVERED_BY_L1`（自动验真节点存在）、`SCHEMA_ONLY` 或 `OTHER_PROFILE`，要求 `UNCOVERED = 0`。

### 2.4 用户自然语言诉求 → 唯一 L1 JSON 的三步路由链

1. **纯业务是非决策树**：零协议术语（数据源个数 → 横向补列还是纵向合并 → 关联键唯一与筛选是否一致），直接定位唯一 L1。
2. **正反向触发索引（`catalog.json`）**：每份 L1 显式声明 `whenToUse`（正向触发）、`whenNotToUse`（负向排除与改选目标）、`askIfMissing`（缺判别信号时必须先反问的业务问题）与 `covers`（机器验真的能力列表）。
3. **口语化路由评测集（`routing-eval.json`）**：用真实口语提问（含明确诉求与模糊陷阱诉求）回归验证命中与反问行为。

## 3. 分阶段实施路线与现状

| 阶段 | 目标与交付物 | 当前状态 | 退出条件 |
| :--- | :--- | :--- | :--- |
| **Phase 0：多源复杂表格试点落盘** | 在 [`tools/authoring-governance/`](../../tools/authoring-governance/README.md) 落盘试点：原 18 页 L2 处置台账、4 份 `6.143` L1 黄金示例、1 Workflow + 3 Pattern + 1 封闭 Spec、`catalog.json`、`routing-eval.json` 及机器门禁 `check-pilot.mjs` + 单测 | **已完成（6.143）** | 4 份 L1 100% 通过 `pnpm validate` + `schema.authoring.json`；原 18 页 25 项特性 **25/25 覆盖（0 缺口）**；门禁与单测全绿 |
| **Phase 1：全量 `pages/` 264 页分层治理与 213 项能力矩阵** | 产出 [`pages-inventory.json`](../../tools/authoring-governance/pages-inventory.json)（264 页 L2/L3/L4 全量归类，60 页废弃根键隔离不进 AI 包）；补齐 `report`（2 份）与 `dashboard`（8 份）共 10 份 `6.143` L1 黄金示例、双套封闭知识树及 [`capability-matrix.json`](../../tools/authoring-governance/capability-matrix.json) + `check-governance.mjs` | **已完成（6.143）** | 10/10 L1 双校验通过；264 页零遗漏；213 项注册能力（含 `page-i18n`）`UNCOVERED = 0`；原测试零破坏 |
| **Phase 2：结构化自愈诊断升级、`Table Capability Linter` 与 `table.scaffold`** | `TypedError` 扩展 `relatedPaths` / `fixOptions`；新增 [`table-linter.ts`](../../packages/page/src/lint/table-linter.ts)（区分 `warnings` 与外部 `runtimePreconditions`）；新增 [`table-scaffold.ts`](../../metriccanvas-authoring/core/page/table-scaffold.ts) 确定性复杂表格脚手架与配套单测 | **已完成（6.143）** | 5 项 Linter 单测 + 5 项脚手架单测全绿；4 份多源表格 L1 静态预警 0；不改动页面渲染 Schema |
| **Phase 3：Profile 裁剪 Schema 与 `report`/`dashboard` 双包拆分** | 新增 [`schema-profile.ts`](../../packages/page/src/schema-profile.ts) 派生 `schema.authoring.{report,dashboard}.json`；新增 [`build-profile-pack.ts`](../../tools/authoring-governance/build-profile-pack.ts) 与 `tools/relay-reference/build.py --profile report\|dashboard` 严格四项包构建器及仓外黑盒测试 | **本仓已完成；真实 Relay 采用另验** | `report` `mc-content` 压至 ~336 KB（-99.0%），`dashboard` 压至 ~472 KB（-98.6%），双次导出 `releaseId` 一致，仓外 `check-release`/`validate`/`lint`/`scaffold` 全绿 |
| **Phase 3B：`metriccanvas-local-authoring` v1.105.0 接入** | `tools/scripts/export-authoring-contracts.ts` 同步物化 `references/governed/`（封闭知识树 + 8 份 L1 黄金示例 + `catalog.json`）、`scripts/scaffold-table.mjs`（~466 KB 独立脚手架）与 `scripts/validate-page.mjs --lint`；`SKILL.md` 升级至 `1.105.0` 并补齐仓外单测 | **已完成（6.143 / Skill 1.105.0）** | `pnpm authoring:contracts:check`、`tests/local-authoring/local-authoring-skill.test.ts`（含仓外 `scaffold-table.mjs` 与 `--lint`）、`tests/authoring-export-isolation.test.ts` 全绿；单文件均 ≤ 1 MB |
| **批次 1：组件 1:1 平铺 + 100% 覆盖 + 跨节点 Linter** | `dashboard/components/`（`index.md` + 18 张 1:1 组件卡）与 `report/components/`（`index.md` + 15 张 1:1 组件卡）；L1 黄金示例扩充至 10 dashboard + 2 report（18/18 与 15/15 组件全覆盖）；新增 `packages/page/src/lint/cross-node-rules.ts` 14 条跨节点规则并将 34 项能力归类为 `LINTER_AND_CARD`；升级门禁 A/B 与 `local-authoring` v1.106.0 | **已完成（6.143 / Skill 1.106.0）** | 门禁 A（1:1 双射）与门禁 B（18/18、15/15 覆盖）全绿；12/12 L1 双校验与 Linter 0 预警；`local-authoring-skill.test.ts` 全绿 |
| **批次 2：Relay 四项包工具链合流** | 在 `authoring-page-program.mjs` 接入 `page.lint` / `table.scaffold`，在 `tools/relay-reference/`（`profile_pack.py`、`export.py`、`content_operation.py`、`build.py`）合流 `--profile report\|dashboard` 正式四项包（`mc-tools/cli.py` + `invoke <op>` 标准信封 + 最小 `mc-tools/resources/`），新 Profile 直接裁剪 6 个旧 v1/check 入口（保留 `report` 14 项、`dashboard` 13 项核心同源算子） | **已完成（Interface 3.0.0）** | `report` `mc-content` ~356 KB / `dashboard` ~515 KB；双次导出 `releaseId` 一致；`check-release` 与 `self-test` 全绿；旧 `--profile all` 零回归 |
| **批次 3：无 Relay 本地三层端到端测试环** | 在 `tools/authoring-e2e/` 与 `apps/playground/tests/authoring-governed-e2e.browser.ts` 搭建 Layer 1（0 模型离线回放）、Layer 2（Mini-Relay 三工具 18 条口语用例 A/B 框架）与 Layer 3（Playground `/preview` + Mock DQE 无头浏览器渲染与分页/排序/搜索/条件列/地图交互验收） | **已完成（本仓三层闭环）** | Layer 1 报告+报表全链 0 失败；Layer 2 离线脚本通道与 A/B 指标全绿；Layer 3 Playwright 2/2 真实引擎交互通过 |

> **剩余项**：仅剩线上真实 Relay 环境接入验证与部署切换（`tools/relay-reference/build.py --profile report|dashboard` 对接线上双 Skill），以及可选接入真实大模型 API 运行 Layer 2 A/B 基准测试。
