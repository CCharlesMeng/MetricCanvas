# 全仓测试体系、示例资产与 CI 分层治理主计划（Wave T1–T5，已收口归档）

> **立项日期**：2026-12-01  
> **起始基线**：`origin/main` @ `938fff789d0a3a18b936077f8aaf2ea0e79048ff`（Wave 1–5 源码架构与活文档治理收口之后）  
> **配套权威规范**：[`docs/agents/testing-governance.md`](../../agents/testing-governance.md)  
> **跨会话执行约定**：每个波次作为独立 PR 按 [`scoped-main-delivery`](../../../.agents/skills/scoped-main-delivery/SKILL.md) 交付合入 `origin/main`；全波次（Wave T1–T5）已收口归档至本目录，详见[收口结论](./README.md)。

## 1. 起始基线量化审计（2026-12-01 实测）

1. **分包密度与盲区**：
   - 越界/碎片热区：`packages/embed` 5 源文件配 78 Playwright spec（273 用例 / 9,358 行，测试/源码比 16.20）；`apps/playground` 52 源文件配 95 `.browser.ts` + 49 遗留 `.mjs`（140/144 不进任何 CI）；`packages/engine/runtime` 33 源文件配 85 Vitest 文件（2.58x）；根 `tests/` 71 文件含 `local-authoring-*` 27 个、`partner-health-*` 10 个。
   - 显性盲区：`packages/application-runtime` 0 测试；`packages/ui` 27 源文件仅 2 Vitest + 4 Playwright（其中 3 个不进 CI）；`packages/metric-canvas` 2 浏览器 spec 不进 PR CI；`apps/platform` 18 个工作台 `*-browser.mjs` 全部游离 CI。
2. **`pages/` 265 页引用摸底**：
   - 共 265 份 JSON（4.04 MB、116 个 `schemaVersion`、`6.5`–`6.143`），192 页 `< 6.100`，60 页带废弃根键；
   - 37 页同时被 Playground `.browser.ts` 与 Embed `.spec.ts` 双重测试；45 页仅在 Embed 浏览器测试（瘦身 Embed 前须先转移覆盖）；37 页仅被遗留 `.mjs` 引用；7 页全仓零引用；`pages/temporary/` 9 页中有 7 页仍被单测/DQE Sim 强引用（须迁夹具而非盲删）。
3. **静态卫生基线**：全仓 897 个 TS/JS 测试文件 `skip = 0`、`only = 0`、`fixme = 0`；`waitForTimeout` 9 处；浏览器裸 `setTimeout` 7 处。
4. **`capability-matrix.json` 冗余**：48 KB / 1,286 行 / 213 项能力，其中 111 条 `SCHEMA_ONLY` 重复同一句 100 字节样板 `reason`（~11 KB）且未登记 L2/测试真源。

## 2. 分波次实施路线与状态跟踪

| 波次 | 范围与核心交付 | 退出条件 | 状态 | PR / 合并提交 |
|---|---|---|---|---|
| **Wave T1** | 立宪（`docs/agents/testing-governance.md` + `AGENTS.md`/`docs/agents/README.md` 路由）、`test:governance:check`（零 skip/only/fixme、Flake 原语棘轮、PR Test-Tampering Diff 审计、体检台账新鲜度提醒）、`test:audit` + `test-health-ledger.json`、71 个遗留 `.mjs` 全仓棘轮、`@vitest/coverage-v8` 与分包未覆盖分支棘轮、`packages/application-runtime` 单测、全 Playwright `forbidOnly`、`packages/ui` 与 `packages/metric-canvas` 接入 PR CI | `verify:fast`、`test:governance:check`、`coverage:check`、`complexity:check`、`tests/ci-workflow.test.ts` 与 PR CI 全绿 | **已完成** | PR #228 (`e3c3d0e56`) |
| **Wave T2A** | `capability-matrix.json` 按 7 域拆瘦至 `tools/authoring-governance/capabilities/*.json`（删 111 样板 `reason` + 页面能力自动扫描 + `verificationTarget` 五维锚点）；12 份 L1 黄金示例与 `pages/` 四合一合流；`pages/temporary/` 9 页迁夹具并清零 | `check-governance.mjs` 213 项 `UNCOVERED = 0`（derived L1=70 / L2=199）、`pages/temporary/` = 0、Skill/MC 导出与单测全绿 | **已完成** | PR #229 (`b17fcb14a`) |
| **Wave T2B** | 228 个 `pages/capabilities/` 碎片页按正交分区重组为 23 份高内聚 L2 能力合集页；纯历史兼容旧 JSON（含 `ioc-legacy-*`、`period-query-defaults-legacy` 等）迁出 `pages/` 入 `packages/page/fixtures/compat/`；精选 20 份 L3 业务页 + `partner-health.json`（共 44 份）并清零 `6.143` 零引用页面 | `pages/` 压降至 44 份全 `6.143` 规范页、0 废弃根键滞留 `pages/`、`validate`、`authoring:contracts:check`、`verify:fast`、`check` 与 PR CI 全绿 | **已完成** | PR #232 (`9dd45533f`) |
| **Wave T3** | Playground vs Embed 正交瘦身（现行 44 份 `pages/` 全数收敛至 Playground `.browser.ts`；**纯历史兼容旧写法**退场其在 Playground `/compat/` 与 `/ioc-header-review` 及 Embed 的 UI spec 与专属 `/compat/` 路由/mock，保留 `packages/page` 单测证明；Embed 78 → 20 纯分发与集成应用边界 spec，瘦身 `consumer-fixtures.mjs` 与 `serve.mjs`）；Playground CI 改跑构建产物 `vite preview` + `reducedMotion: 'reduce'` + `fullyParallel: true`；清零全仓 `waitForTimeout` 与浏览器裸 `setTimeout` 债务并收紧 `test-health-ledger.json` | Playground 合集 `--repeat-each=3` 1032/1032 零抖动、Embed 84/84 + `compatibility:check` 全绿、Flake 债务归零 | **已完成** | PR #238 (`ed8f080cf`) |
| **Wave T4** | 67 个遗留 `*-browser.mjs` 全清退（45 Playground + 1 根目录代理收拢 + 21 Platform 整合为 6 份工作台与 3 份微前端 `.browser.ts` 并接入 CI），全仓遗留棘轮清零、Platform Playwright 3 连跑全绿（工作台 51/51、微前端 9/9） | 全仓遗留 `*-browser.mjs` 棘轮归零、Platform 工作台与微前端 Playwright 3 连跑全绿、`.github/workflows/ci.yml` 与 `ci-full.yml` 接管 | **已完成** | PR #239 (`188f744e3`) |
| **Wave T5** | 零黑洞分层 CI 闭环（PR 路径感知精确浏览器回归 `select-pr-browser-targets.mjs` + `~/.cache/ms-playwright` 缓存；`CI full` 4 分片 `playground-browser` + 全 20 份 Embed + UI/MetricCanvas/Platform + `authoring-e2e` 100% 浏览器与工具覆盖；`tests/ci-workflow.test.ts` 强制校验 0 孤儿测试）；Vitest 碎片热点按域归并（`engine/runtime` 85 → 22、`packages/page` 149 → 19、`partner-health` 10 → 2、`local-authoring` 27 → 9，全仓 Vitest 文件 651 → 432）；纯逻辑核 Stryker 增量变异审计（`pnpm mutation:audit`）、防审查死循环规则落盘、`test:audit --write-ledger` 与本主计划收口归档 | 全仓 0 游离测试黑洞、PR CI 路径精准回归、`CI full` 全分片就位、主计划归档至 `docs/archive/` | **已完成** | `feat/wave-t5-layered-ci-and-vitest-consolidation` |

## 3. 跨会话接力标准交接协议

每个波次合并到 `origin/main` 后，若继续下一波次，新建会话必须包含：
1. 当前最新 `origin/main` SHA 与上一波次 PR 链接；
2. 归档前本主计划位于 `docs/plan/2026-12-01-test-and-example-governance.md`（现已收口归档至 `docs/archive/test-and-example-governance-2026-12-01/`），规范真源为 `docs/agents/testing-governance.md`；
3. 每个波次按 `scoped-main-delivery` 建独立 `.worktrees/wave-<id>`、本地预检、PR 交付、等 CI 绿、合入、清理 worktree、回写进度表。

## 4. 历史债务退场决议（Wave T2B 收口起生效）

1. **纯历史兼容旧写法**（v6.36–6.46 根级 `iocHeader`、`dashboardToolbar`、`ioc-legacy-*`、`period-query-defaults-legacy` 等）：仅在 `packages/page` 单元测试层保留解析与升级兼容证明；已在 Wave T3 退场 Playground `/compat/` 与 Embed 中对应的旧 UI 浏览器 spec 及专属 `/compat/` 路由/mock，不把历史兼容 UI 测试搬进 Playground 长期维护。
2. **71 个遗留 `*-browser.mjs`**：已在 Wave T3/T4 退场清零，严禁新增任何 `.mjs` 浏览器脚本。
3. **`packages/page/fixtures/contract-valid/`**：定性为纯 Schema 与跨语言契约校验夹具库，不纳入前端或 Playground 维护面（后续按需清理冗余）。
