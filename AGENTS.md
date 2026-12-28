# MetricCanvas（指标画布）

以业务需求为起点的 AI 原生数据应用平台：受控查询定义提供动态数据，`inline` 保留静态数据场景，声明式页面描述应用，统一运行时渲染页面，AI 完成查询生成、页面组合与数据分析。

## 核心入口导航

- **代码架构与改动定位**：[`ARCHITECTURE.md`](ARCHITECTURE.md)（包职责、依赖边界与按包快速验证）
- **产品目标与页面协议**：[`docs/product-vision.md`](docs/product-vision.md)、[`docs/solution.md`](docs/solution.md)、[`PAGE-METADATA.md`](PAGE-METADATA.md)（版本真源 `packages/page/src/version.ts`）、[`docs/page-parameters.md`](docs/page-parameters.md)、[`docs/schema-metadata.md`](docs/schema-metadata.md)
- **领域词汇表**：[`CONTEXT.md`](CONTEXT.md)（涉及领域概念**必须**采用规范术语，零 `_Avoid_` 旧词）
- **架构决策与治理索引**：[`docs/adr/README.md`](docs/adr/README.md)（先查速查表再进 [`docs/adr/topics/`](docs/adr/topics/)）、[`docs/agents/README.md`](docs/agents/README.md)
- **过程性文档分工**：`docs/plan/`（在做）、`docs/evidence/`（默认只留本地）、`docs/archive/`（已收口，默认不读）；见 [`docs/plan/README.md`](docs/plan/README.md)

## Agent Skills

- **随仓 Skill（`.agents/skills/`）**：`scoped-main-delivery`（基线同步、波次与范围交付）、`repair-page-metadata`（页面元数据排障）、`verify-metriccanvas`（按需浏览器试驾）、`dual-axis-review`（按需高风险独立审查）、`metriccanvas-local-authoring`（指向 `metriccanvas-authoring/skill/metriccanvas-local-authoring/`，维护见 [`docs/agents/local-authoring-skill-maintenance.md`](docs/agents/local-authoring-skill-maintenance.md)）。
- **可选上游软链 Skill**（`.gitignore` 排除）：SDD 系列与 `session-optimize`，以上游为准，不就地修改。

## 研发与交付硬红线（Stage 0 → Stage 5）

完整触发矩阵见 [`docs/agents/README.md`](docs/agents/README.md)。以下仅保留必须遵守的底线：

#### Schema 演进（必选）

优先保持或减少 Schema，把可复用计算、容错与执行沉淀到统一运行时。凡涉及页面元数据 Schema 变更（字段增删、类型、约束、默认值或语义调整，含净增为零），实施前按 [`docs/agents/page-metadata-changes.md`](docs/agents/page-metadata-changes.md#schema-最小化必选) **先向用户说明现有协议为何不足、可选方案及最小完整声明，等待明确确认后再编码**。

- **何时走 SDD**：仅需对着外部设计源（设计稿、规格、旧系统截图）还原视觉或结构时走 `sdd-dev-frontend`；纯逻辑、重构、修 Bug、加测试不走。
- **IOC 页头迁移**：用户要求修改的 IOC 看板仍使用旧工具栏或自拼页头时，按 [页头迁移](.agents/skills/metriccanvas-local-authoring/references/ioc-header-migration.md) 迁移为首 section 首组件 `type: "iocHeader"` 并告知实际改动；无法等价承接的保留原件并说明缺口。

### 编码与架构底线（Stage 1–3）

- **基线与隔离**：开工与交付走 [`scoped-main-delivery`](.agents/skills/scoped-main-delivery/SKILL.md)（`git fetch origin main` 并确认基线祖先）；派发子代理首行须指向 [`docs/agents/worker-contract.md`](docs/agents/worker-contract.md)。
- **架构与编码规范**：严守 0 循环/0 跨层/0 深路径导入（[`docs/agents/architecture-ratchet.md`](docs/agents/architecture-ratchet.md)）与 ESLint + Prettier + `r10-v36` 硬门禁（[`docs/agents/coding-standard-r10.md`](docs/agents/coding-standard-r10.md)，含变更文件格式校验、空值合并 `??`、禁用 `!`/方法简写/`T | undefined`/超 3 项 `if`/缺尾 `else`/超 100 行函数）；纯渲染子组件声明 `<svelte:options css="injected" />` 严守 Embed Shadow DOM；改动模块入口或核心状态机时就地同步贴身 `README.md`（[`docs/agents/03-docs-and-onboarding.md`](docs/agents/03-docs-and-onboarding.md)）。
- **逻辑复杂度（单向棘轮）**：`pnpm verify complexity` 自动探测仓库 `.venv` Python，守住新增 `selfCC ≤ 15`、生产/工具嵌套闭包 `subtreeCC ≤ 45`、全仓均值 `< 5`；只拦新增与恶化，降分自动放行并可通过 `pnpm sync` 一键收紧台账（[`docs/agents/code-complexity.md`](docs/agents/code-complexity.md)）。
- **测试红线**：严守 [`docs/agents/testing-governance.md`](docs/agents/testing-governance.md) T1–T7（正交单点、按域归并、零 `skip`/`only`/`fixme`、禁新增 `waitForTimeout` 与 `*-browser.mjs`）。**未经用户明确确认规格变更，严禁擅自放宽或删除既有断言使 CI 变绿**；但若既有经验阈值/魔鬼数字卡住演进且硬压会引入脆弱 hack 牺牲稳定性，**禁止硬凑过关，应第一时间摆出实测数据与利弊请用户拍板是否调整阈值**；确经确认的豁免统一使用 `floor-allow: <原因>`。
- **两级验收与一键同步**：按 [`docs/agents/feature-acceptance.md`](docs/agents/feature-acceptance.md) 分级验收——常规功能与小幅协议演进仅需「代码 + 单测 + 基础协议文档 + `pnpm sync`」；涉及 UI/交互或渲染缺陷时按需运行 [`verify-metriccanvas`](.agents/skills/verify-metriccanvas/SKILL.md)。新增 `pages/` 示例默认显式使用 `layout: "dashboard"`（[`docs/agents/playground-example-maintenance.md`](docs/agents/playground-example-maintenance.md)）。

#### Skill 与 Relay 四件套评测基线前置（必选）

凡改动任意构建 Skill（`metriccanvas-authoring/skill/**`、`.agents/skills/**`）或涉及影响 Relay 四件套发布（`tools/authoring-governance/**`、`pnpm relay:handoff` 产物及关联选型/契约逻辑）的变更，**必须先补齐目标评测集并建立改动前基线报告，再实施修改**；改动后与基线做回归对照并留存对比记录（流程见 [`docs/agents/skill-ds-model-acceptance.md`](docs/agents/skill-ds-model-acceptance.md#0-评测基线前置必选)）。

#### Skill 验收范围

默认仅验收 `metriccanvas-local-authoring`（随 `pnpm sync` / CI 闭环）；其他 Skill、历史 authoring Bundle 行为测试与真实 DS 模型验收（[`docs/agents/skill-ds-model-acceptance.md`](docs/agents/skill-ds-model-acceptance.md)）仅在用户明确要求时追加。

### 本地快检与交付底线（Stage 4–5）

- **本地 30 秒快检**：提交前执行 `pnpm verify:fast`（`lint` + `hygiene:check` + `architecture:check` + `docs:check` + `public-api:check` + `test:governance:check` + `governance:check` + `floor:check`）+ 受影响定向单测；改契约/导出面或引入 `6.146+` 新能力时同步 L1 黄金示例与 Skill 治理卡并跑一次 `pnpm sync`。全量构建、跨包分片与浏览器回归交由远端 PR CI 执行（[`docs/agents/ci-delivery.md`](docs/agents/ci-delivery.md)）；交付 Embed 时满足 [`docs/agents/embed-distribution.md`](docs/agents/embed-distribution.md) 单 JS `≤ 1 MB`。
- **独立审查按需触发**：常规改动默认不拉子代理审查；仅在用户明确要求或跨包核心状态机/安全边界大重构时按 [`docs/agents/code-review-and-retro.md`](docs/agents/code-review-and-retro.md) 启用 `dual-axis-review`。

#### 提交内容与文件体积（必选）

- 仅提交产品源码、必要配置、正式文档及测试最小夹具。验证过程件、evidence、截图、日志与临时脚本只留本地（`.scratch/`、`artifacts/`、`test-results/`），禁止写入 `src/` 或提交 `docs/evidence/` 新增/过程更新，禁止 `git add -f`。
- **单文件上限 1 MB（1,000,000 字节）**、根路径白名单与 Diff 防降标底线：暂存后必跑 `node tools/scripts/check-repo-hygiene.mjs --staged && node tools/scripts/check-diff-floor.mjs --staged`。超限默认精简/拆分或移出提交范围；例外须逐文件报告路径、字节数、用途并取得明确确认。

**协作约定**：GitHub Issues（`CCharlesMeng/MetricCanvas`，[`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md)）、Triage 标签（[`docs/agents/triage-labels.md`](docs/agents/triage-labels.md)）、领域文档（[`docs/agents/domain.md`](docs/agents/domain.md)）。
