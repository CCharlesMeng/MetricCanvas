# MetricCanvas 新人代码导读与本地调试手册

本文面向刚加入 MetricCanvas 的研发与工程 Agent，提供从页面 JSON 到浏览器渲染的端到端代码走读路径、本地多服务启动方式及高频排障手册。

> 阅读前建议先浏览 [产品目标](product-vision.md) 与 [领域词汇表](../CONTEXT.md)（输出与代码命名均以词汇表为准，例如统一使用「集成应用」「页面试验场」，避免混用旧称）；包依赖规则与改动落点决策树见 [ARCHITECTURE.md](../ARCHITECTURE.md)。

---

## 1. 一条页面请求如何跑通（端到端代码导读）

MetricCanvas 将**创作期**与**渲染期**严格隔离：渲染期只确定性消费页面文档，不生成查询也不挑选组件。顺着数据流动方向，按以下 6 站即可读通主干链路：

```mermaid
flowchart LR
  json["页面 JSON 文档"] --> page["1. @metriccanvas/page<br/>Schema 校验与规范化"]
  page --> exec["2. @metriccanvas/data-execution<br/>取数规划 / DQE 编码 / 组合源"]
  exec --> runtime["3. engine/runtime<br/>筛选状态 / 数据编排 / 表格会话"]
  runtime --> rui["4. engine/runtime-ui<br/>RuntimeView / 布局 / 派发"]
  rui --> widgets["5. engine/widgets<br/>20 类纯渲染组件"]
  rui --> embed["6. @metriccanvas/embed<br/>Shadow DOM / ES & global 入口"]
```

### 按站走读清单

| 站次 | 所在包 / 目录 | 首读核心入口 | 贴身模块指南 | 核心职责与边界 |
|---|---|---|---|---|
| **1. 页面协议与校验** | `packages/page/src/` | `packages/page/src/index.ts`、`packages/page/src/version.ts`、`packages/page/src/validate.ts`、`packages/page/src/normalize/compatibility.ts` | [PAGE-METADATA.md](../PAGE-METADATA.md) | 唯一版本真源（`version-bounds.ts`）、结构与语义校验、兼容字段一次性反腐败归一化；**零 DOM / 网络依赖** |
| **2. 共享取数内核** | `packages/data-execution/src/` | `packages/data-execution/src/runtime.ts`、`packages/data-execution/src/program.ts`、`packages/data-execution/src/query/query-projection.ts`、`packages/data-execution/src/finalization/finalization-preparation.ts` | [共享取数程序](../packages/data-execution/src/source-program/README.md)、[数据源协议](page-metadata/data-sources.md) | 浏览器与 Node 共享的 `SourceProgram`、条件/定稿/候选准备、`pagedJoin` / `pagedUnion`、`compute` 算子与 DQE 请求归一化 |
| **3. 运行时状态与编排** | `packages/engine/runtime/src/`、`packages/data-execution/src/dqe/` | `packages/engine/runtime/src/filter-state.ts`、`packages/engine/runtime/src/orchestrator.ts`、`packages/data-execution/src/dqe/http-gateway/transport.ts`（`engine/data-gateway` 兼容转出） | [筛选状态](../packages/engine/runtime/src/filter-state/README.md)、[编排器](../packages/engine/runtime/src/orchestrator/README.md)、[表格运行时](../packages/engine/runtime/src/table/README.md) | 页面级筛选状态总线、URL 同步、按需取数裁剪与竞态取消、浏览器 DQE 批处理与脱值诊断 |
| **4. 交互挂载与派发** | `packages/engine/runtime-ui/src/` | `packages/engine/runtime-ui/src/RuntimeView.svelte`、`packages/engine/runtime-ui/src/RuntimeSurface.svelte`、`packages/engine/runtime-ui/src/component-dispatch/ComponentRenderer.svelte`、`packages/engine/runtime-ui/src/component-dispatch/plan.ts` | [挂载面](../packages/engine/runtime-ui/src/surface/README.md)、[表格接入与导出](../packages/engine/runtime-ui/src/table/README.md)、[报告导出](../packages/engine/runtime-ui/src/report-export/README.md)、[AI 总结](../packages/engine/runtime-ui/src/ai-summary/README.md) | 生命周期控制、12 列分区与 IOC 页头吸顶、`Record<Component['type'], ...>` 穷尽派发、`WidgetHost` 态管理、详情浮层与导出 |
| **5. 纯渲染组件** | `packages/engine/widgets/src/`、`packages/ui/src/` | `packages/engine/widgets/src/components/table/Table.svelte`、`packages/engine/widgets/src/shared/charts/EChart.svelte` | [纯渲染表格](../packages/engine/widgets/src/components/table/README.md) | 20 类纯渲染组件（统一 `<svelte:options css="injected" />` 严守 Shadow DOM）；**只消费数据槽与 props，禁止发起查询或直读筛选总线** |
| **6. 嵌入交付与第一方应用** | `packages/embed/src/`、`apps/platform/`、`apps/playground/` | `packages/embed/src/index.ts`、`packages/embed/src/EmbedRoot.svelte` | [Embed 接入](../packages/embed/README.md)、[运行态架构](runtime-architecture.md)、[集成应用契约](host-contract.md) | Shadow DOM 挂载与 `mount/update/destroy` 生命周期；第一方平台（目录与页面搭建工作台）与页面试验场（开发态样例验证） |

> 创作侧（Relay、Python 内容工具与独立分发 Skill）的架构与目录边界请另读 [metriccanvas-authoring/ARCHITECTURE.md](../metriccanvas-authoring/ARCHITECTURE.md)。

---

## 2. 本地环境初始化

### 前置依赖

1. **Node.js 22+** 与 **pnpm**（根目录运行 `pnpm install` 安装全部 12 个工作区依赖）。
2. **新 clone 或新建 worktree 必跑物化命令**：仓库将 4 份生成契约镜像从 Git 解绑（由轻量指纹锁 `contracts/authoring-mirrors.lock.json` 守门）。运行 `pnpm test:page`、`pnpm authoring:check`、`pnpm mc:content:check` 等契约相关测试前，先执行一次：

```bash
pnpm authoring:materialize
```

3. **Python 维护环境（`.venv`）**：运行 `pnpm complexity:check`（需要 `radon`）以及 `pnpm authoring:materialize` / `pnpm authoring:contracts:check` / `pnpm authoring:test`（需要 `fastmcp` 等）时，需指向项目 Python 虚拟环境：

```bash
# 运行复杂度门禁（指定 Python 解释器）
METRICCANVAS_PYTHON="<repo>/metriccanvas-authoring/tool/.venv/bin/python" pnpm complexity:check

# 运行契约物化 / 漂移校验（将 .venv/bin 置于 PATH 最前）
PATH="<repo>/metriccanvas-authoring/tool/.venv/bin:$PATH" pnpm authoring:contracts:check
```

---

## 3. 本地启动与调试流

| 调试目标 | 启动命令 | 默认访问地址 | 说明 |
|---|---|---|---|
| **Platform + DQE Sim（最常用）** | `pnpm dev` | Platform：`https://127.0.0.1:5174`（Windows：`https://local.cloudbu.huawei.com`）；DQE Sim：`http://127.0.0.1:18228` | 并行拉起第一方平台与本地 DQE 仿真服务；Platform 开发态使用自签名 HTTPS 证书 |
| **仅启动 DQE Sim** | `pnpm dev:dqe` | `http://127.0.0.1:18228/rest/cdi/cdinl2databuilderservice/v1/dsl/execute` | 支持通过环境变量 `DQE_SIM_PORT` 修改监听端口 |
| **页面试验场（浏览样例与实时校验）** | `pnpm dev:playground` | `http://127.0.0.1:5173` | 浏览 `pages/` 下全部能力样例（如 `/pages/ioc-header-demo`、`/pages/table-toolbar-demo`）；DQE 请求默认代理到本机 DQE Sim |
| **仅启动 Platform** | `pnpm dev:platform` | `https://127.0.0.1:5174`（Mac/Linux） | 与 `pnpm dev:dqe` 分终端组合时使用 |
| **本地页面资产调试服务** | `pnpm dev:assets` | 见 [apps/platform/README.md](../apps/platform/README.md) | 用于调试平台页面资产保存/修订接口 |
| **Embed 产物构建与浏览器验证** | `pnpm --filter @metriccanvas/embed build && pnpm test:embed` | 默认示例端口 `4175`（可用 `MC_EMBED_EXAMPLE_PORT` 覆盖） | 验证真实构建后的 ES / global 入口、Shadow DOM 样式隔离与分包体积门禁 |

### 页面 JSON 离线校验与试验场联调

1. **秒级校验任意页面文档**：
   ```bash
   pnpm validate pages/capabilities/filters/filter-group-page.json --json
   ```
2. **在页面试验场复现**：启动 `pnpm dev:dqe` 与 `pnpm dev:playground`，打开 `http://127.0.0.1:5173/pages/<页面id>`；如需按业务场景排查页面元数据故障，配合仓内 Skill `repair-page-metadata` 使用。

---

## 4. 日常开发与提交前验证

提交任何代码或文档前，遵循 [AGENTS.md](../AGENTS.md) 的六阶段研发治理（按改动范围查 [ARCHITECTURE.md#4-按包快速验证矩阵](../ARCHITECTURE.md#4-按包快速验证矩阵)）：

```bash
# 1. 秒级治理基线（Biome + 仓库卫生 + 架构依赖边界 + 5 合 1 活文档）
pnpm verify:fast

# 2. 按改动范围跑定向测试
pnpm test:page
pnpm test:data-execution
pnpm test:engine
pnpm test:platform
pnpm test:playground

# 3. 类型、Svelte 编译与逻辑复杂度门禁
pnpm check
pnpm complexity:check

# 4. 打包与分发产物校验（改动运行时/组件/打包配置时必跑）
pnpm build
pnpm packages:check
```

> 每次新开发或恢复开发（尤其在并行工作树中）先同步最新 `origin/main` 并使用隔离 worktree，清理规则见 [git-cleanup.md](agents/git-cleanup.md)。

---

## 5. 高频排障手册（Troubleshooting）

| 现象 | 常见根因 | 解决方法 |
|---|---|---|
| 新 clone 或新 worktree 跑 `pnpm test:page` / `pnpm authoring:check` 报 `contracts/metriccanvas/page/reference/...` 不存在 | 尚未物化从 Git 解绑的生成契约镜像 | 执行 `pnpm authoring:materialize`（确保 `.venv/bin` 在 `PATH` 最前） |
| `pnpm authoring:materialize` / `pnpm authoring:contracts:check` 报 `ModuleNotFoundError: No module named 'fastmcp'` | 命中了系统 `python3` 而非项目 `.venv` | 将 `<repo>/metriccanvas-authoring/tool/.venv/bin` 置于 `PATH` 之前再执行 |
| `pnpm complexity:check` 报缺少 `radon` 或某函数超出 `selfCC > 15` / `subtreeCC > 45` | 未指定 `METRICCANVAS_PYTHON`，或改动引入了过深分支/闭包 | 设置 `METRICCANVAS_PYTHON=<repo>/metriccanvas-authoring/tool/.venv/bin/python`；用 `node tools/scripts/measure-ts-complexity.mjs <file>` 定位具体函数，按职责内聚拆解（不要拆无语义微碎壳） |
| 隔离 worktree 跑 `pnpm test:embed` 命中了主工作区的旧构建，或出现莫名断言偏差 | `packages/embed/playwright.config.ts` 在默认端口 `4175` 开启了 `reuseExistingServer: true` | 为 worktree 指定独立端口，例如 `MC_EMBED_EXAMPLE_PORT=4185 pnpm test:embed`，且在改源码后先 `pnpm build` |
| `pnpm docs:check` 报 `prohibited-legacy-term`、`broken-relative-link`、`stale-source-path` 或 `unknown-pnpm-script` | 混用旧称、移动源码未更新贴身 `README.md`、或写了无效命令/断链 | 按报错行号对照 [CONTEXT.md](../CONTEXT.md) 与 [活文档规范](agents/03-docs-and-onboarding.md) 修正 |
| `pnpm hygiene:check` 报 `forbidden-root-entry`、`forbidden-src-artifact` 或单文件超过 1 MB | 临时报告/日志/过程 JSON 放进了根目录、`src/` 或 `docs/evidence/` | 验证过程件一律放入已忽略的 `.scratch/`、`artifacts/` 或 `test-results/`；提交前跑 `node tools/scripts/check-repo-hygiene.mjs --staged` |
| 本地执行 `tests/authoring-export-isolation.test.ts` 偶发变慢或 90s 超时 | 本机默认 `$TMPDIR` 中堆积了大量历史 `tsx-*` 临时目录 | 使用干净临时目录运行，例如 `TMPDIR=/tmp/mc-clean-tmp pnpm exec vitest run tests/authoring-export-isolation.test.ts` |
| Embed Shadow DOM 中新组件样式失效 | 新增纯渲染 Svelte 子组件漏写 `<svelte:options css="injected" />` | 在组件顶部补齐 `<svelte:options css="injected" />` 并用 `pnpm --filter @metriccanvas/embed build && pnpm test:embed` 复验 |
