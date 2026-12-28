# MetricCanvas 代码架构与维护者指南

本文面向仓库维护者与工程 Agent，提供包职责划分、静态依赖方向、自动化治理门禁、改动落点决策树与按包快速验证矩阵。新人代码走读与本地调试见 [docs/onboarding.md](docs/onboarding.md)，产品背景见 [docs/product-vision.md](docs/product-vision.md)，领域术语以 [CONTEXT.md](CONTEXT.md) 为唯一真源，页面协议入口见 [PAGE-METADATA.md](PAGE-METADATA.md)，高频任务黄金模板见 [docs/agents/golden-templates.md](docs/agents/golden-templates.md)。

## 1. 工作区包拓扑与依赖方向

```mermaid
flowchart TB
  subgraph apps["应用与嵌入入口"]
    platform["apps/platform<br/>平台（页面搭建与管理）"]
    playground["apps/playground<br/>页面试验场（开发预览）"]
    embed["@metriccanvas/embed<br/>浏览器嵌入产物（ES / global）"]
  end

  subgraph authoringUI["搭建画布交互层"]
    mc["@metriccanvas/metric-canvas<br/>MetricCanvas 选框与拖拽意图"]
  end

  subgraph engine["@metriccanvas/engine（统一运行时与渲染包）"]
    rui["engine/runtime-ui<br/>RuntimeView / 分区布局 / 状态装配 / AI 总结"]
    widgets["engine/widgets<br/>20 类纯渲染组件"]
    runtime["engine/runtime<br/>筛选状态 / 数据编排 / 导航意图"]
    gw["engine/data-gateway<br/>兼容导出"]
  end

  subgraph foundation["共享基础层与领域核心"]
    ui["@metriccanvas/ui<br/>基础 UI 原语（Svelte）"]
    exec["@metriccanvas/data-execution<br/>共享取数规划 / 组合查询 / DQE 协议 / Node CLI"]
    page["@metriccanvas/page<br/>页面 Schema / 校验 / 版本策略 / 能力目录"]
  end

  appRt["@metriccanvas/application-runtime<br/>私有运行配置读取器（仅 apps）"]

  authoring["metriccanvas-authoring/core<br/>创作核心"]
  authoring --> page
  platform --> ui
  platform --> page
  platform --> runtime
  platform --> rui
  platform --> appRt
  platform --> gw
  platform --> mc
  playground --> ui
  playground --> page
  playground --> runtime
  playground --> rui
  playground --> gw
  playground --> appRt
  appRt --> gw
  appRt -. type .-> runtime
  exec --> page
  embed --> runtime
  embed --> rui
  embed --> gw
  embed -. type .-> page
  gw --> exec
  rui --> widgets
  rui --> page
  rui --> runtime
  rui --> ui
  rui --> exec
  runtime --> page
  runtime --> exec
  widgets --> page
  widgets --> exec
  widgets --> ui
  mc --> page
  mc --> rui
```

图中只列出上述 12 层之间的引用，外部依赖、创作契约及试验场夹具另行检查。实线表示直接依赖，虚线表示两层之间只有类型引用。数据网关兼容入口只转出共享取数包。

### 核心包职责一览

| 路径 / 包名 | 交付属性 | 核心职责 | 明确不承担 |
|---|---|---|---|
| `packages/page` (`@metriccanvas/page`) | 对外交付物 | 页面 Zod/JSON Schema、[结构校验](packages/page/src/validate/components/)、[组件语义诊断](packages/page/src/lint/component-diagnostics/)、[布局兼容](packages/page/src/normalize/layout-compatibility.ts)与[版本升级](packages/page/src/upgrade/)、`versionPolicy` 唯一版本真源、组件能力目录 | 网络请求、UI 渲染、浏览器 API |
| `packages/data-execution` (`@metriccanvas/data-execution`) | 对外交付物 | 跨浏览器与 Node 共享的取数编排、条件/定稿/候选准备、`pagedJoin`/`pagedUnion`、`compute` 算子与 DQE 协议执行 | Svelte/DOM、组件呈现、应用路由 |
| `packages/ui` (`@metriccanvas/ui`) | 共享基础库 | 通用无领域 UI 原语组件（输入、弹层、选择、滚动等） | 页面协议、数据快照、业务查询 |
| `packages/engine/runtime` (`@metriccanvas/engine`) | 对外交付物 | 筛选状态与 URL 同步、按需取数与条件裁剪、数据快照存储、导航意图解析 | 具体框架壳、DOM 渲染、HTTP 传输细节 |
| `packages/engine/data-gateway` (`@metriccanvas/engine`) | 对外交付物 | 兼容转出 `@metriccanvas/data-execution/dqe`。实际调度、HTTP 与诊断见 [dqe](packages/data-execution/src/dqe/index.ts) | 组件状态、页面导航、资产管理 |
| `packages/engine/widgets` (`@metriccanvas/engine`) | 对外交付物 | 20 类纯渲染组件、格式化展示与受控语义 HTML 解析渲染 | 发起查询、直接读筛选状态、路由跳转 |
| `packages/engine/runtime-ui` (`@metriccanvas/engine`) | 对外交付物 | 独立按需加载的 `./ui/inspector` 应用面板、`RuntimeView` 正式入口、内容分区网格、筛选控件、详情视图、导出与 AI 总结垂直 Module | 资产持久化、发布治理、NL2DQE |
| `packages/metric-canvas` (`@metriccanvas/metric-canvas`) | 对外交付物 | 叠在 `RuntimeView` 渲染主体上的搭建画布选框、拖拽与编辑意图回传 | 持有持久化文档、属性面板、第二套渲染器 |
| `packages/embed` (`@metriccanvas/embed`) | 对外交付物 | Shadow DOM 挂载、[浏览器地址读写](packages/embed/src/browser-navigation/)、ES/global 入口、`mount/update/destroy` 生命周期与分包产物 | 集成应用路由栈、鉴权实现、资产存储 |
| `packages/application-runtime` | 仓内私有 | `apps/platform` 与 `apps/playground` 共用的运行配置读取器 | 对外发布或被引擎反向依赖 |
| `apps/platform` / `apps/playground` | 第一方应用 / 开发工具 | 平台（页面目录、搭建工作台、保存与发布）；页面试验场（开发态样例浏览与实时校验预览） | 绕过 `@metriccanvas/engine` 另建渲染路径 |

> 创作侧（Relay、Python 内容工具与独立分发 Skill）的架构边界见 [metriccanvas-authoring/ARCHITECTURE.md](metriccanvas-authoring/ARCHITECTURE.md)。

## 2. 强制边界与自动化不变式

| 门禁命令 | 守护的不变式 | 规则说明 |
|---|---|---|
| `pnpm verify:fast` | 一次跑通 `lint` + `hygiene:check` + `architecture:check` + `docs:check` + `test:governance:check` + `floor:check`（秒级本地必跑基线） | [ci-delivery.md](docs/agents/ci-delivery.md) |
| `pnpm verify floor` | Diff 级防降标守卫（仅扫描新增/修改行与未跟踪文本）：拦截消音注释、测试弱化、生产空 `catch`/占位抛错、维护 TS/Svelte 新增裸 `any` 与脱敏凭据泄漏（提交前支持 `--staged`） | [worker-contract.md](docs/agents/worker-contract.md) |
| `pnpm verify architecture` | 零新增循环依赖、跨层违规与跨层深路径绕过（覆盖 `packages/` 全部层与 `apps/platform`、`apps/playground`）；五个纯逻辑层禁止引入 Svelte/ECharts/导出编码依赖 | [architecture-ratchet.md](docs/agents/architecture-ratchet.md) |
| `pnpm verify complexity` | TS/JS/Svelte 与 Python 各自平均 `CC < 5`；新增函数 `selfCC ≤ 15`；生产/工具嵌套闭包 `subtreeCC ≤ 45`；存量台账只降不升（文件行数改为非阻断审计提醒，Svelte 剔除 `<style>` 统计） | [code-complexity.md](docs/agents/code-complexity.md) |
| `pnpm verify hygiene` | 全部跟踪文件（加 `--staged` 查暂存区 blob）单文件 `≤ 1,000,000` 字节；`docs/evidence/` 仅留 `README.md`；强制根路径白名单、`src/` 过程件禁令与全仓遗留 `*-browser.mjs` 清零棘轮（禁止新增） | [03-docs-and-onboarding.md](docs/agents/03-docs-and-onboarding.md) |
| `pnpm verify docs` | 5 合 1 活文档检查：禁用旧称、协议版本号漂移、相对链接存活、源码路径存活（含包内 `README.md`）、`pnpm` 命令一致性 | [03-docs-and-onboarding.md](docs/agents/03-docs-and-onboarding.md) |
| `pnpm verify test-governance` | 测试治理门禁：零 `skip`/`only`/`fixme`、`waitForTimeout` 与浏览器 `setTimeout` 只降不升棘轮、PR 测试篡改 Diff 审计与 `test-health-ledger.json` 过期提醒 | [testing-governance.md](docs/agents/testing-governance.md) |
| `pnpm verify coverage` | `@vitest/coverage-v8` 分包覆盖率采集与未覆盖分支数只降不升棘轮（`tools/scripts/coverage-ratchet.json`） | [testing-governance.md](docs/agents/testing-governance.md) |
| `pnpm authoring:materialize` | 一键幂等物化已从 Git 解绑的契约与本地 Skill 生成镜像（`contracts/metriccanvas/{authoring,page/reference,page/conformance}/` 与 `local-authoring` 生成目录），并以轻量指纹锁 `contracts/authoring-mirrors.lock.json` 校验零漂移 | [local-authoring-skill-maintenance.md](docs/agents/local-authoring-skill-maintenance.md) |
| `pnpm lint` | ESLint 静态代码检查（配合 `pnpm verify format` 核对 Prettier 变更格式） | `eslint.config.mjs`、`.prettierrc.json` |
| `pnpm verify packages` | 校验真实 tarball 导出入口、`.d.ts` 类型声明与组件闭合；Embed 另受单 JS 文件 `≤ 1,000,000` 字节门禁约束 | [embed-distribution.md](docs/agents/embed-distribution.md) |

### 维护期六条架构不变量（Invariants）

1. **规范态内核（Canonical-Only Core）**：所有历史字段与版本号特例（`layoutForm`、`dashboardToolbar`、根 `iocHeader`、`back: 'auto'`、`tab.component` 等）只在入口反腐败层 `packages/page/src/normalize/compatibility.ts` 一次性归一化；统一运行时与纯渲染组件内禁止版本号分支与特定业务文案硬编码（IOC 区域策略集中于 `ioc-region-policy.ts`）。
2. **单一校验与版本真源（Single SSOT）**：页面协议版本真源只在 `packages/page/src/version-bounds.ts` / `version.ts` 定义；语义校验只在 `@metriccanvas/page` 维护一份，本地创作 Skill 与纯 JS Relay 四件套直接复用同一实现。
3. **双视图 Schema（Compat Read vs Strict Authoring）**：运行期读取保持兼容（`contracts/metriccanvas/page/schema.json`）；面向 AI 与文档的纯净规范态视图（`contracts/metriccanvas/page/schema.authoring.json`，由 `packages/page/src/schema-canonical.ts` 同源派生）仅暴露单一当前版本并自动剥离所有 `.meta({ deprecated: true })` 字段。
4. **深模块与显式边界（Deep Modules & Zero Bypass）**：禁止跨包或跨子目录绕过显式入口（`internal.ts`）深路径直连私有源码；对外公开包（`embed`、`engine`）不得重新导出 `@metriccanvas/page/internal`；`packages/engine/widgets` 保持纯渲染隔离，不发起查询也不读全局筛选状态。
5. **声明式扩展与编译期穷尽（OCP）**：组件校验注册表、版本能力探测、一致性向量按领域/组件内聚组织；`component-dispatch/ComponentRenderer.svelte` 与 `component-dispatch/widget-host-state.ts` 采用三层 `Record<Component['type'], ...>` 编译期穷尽派发（漏接即 `pnpm check` 报错），纯渲染子组件统一声明 `<svelte:options css="injected" />` 严守 Embed Shadow DOM。
6. **轻指令、重护栏（Harness-First AI-Native）**：凡能由 ESLint、Prettier、TypeScript、`svelte-check`、`architecture:check`、`complexity:check`、`hygiene:check`、`docs:check`、`floor:check` 与 CI 拦截的规则，不依赖自然语言提示词；新 clone 或新建 worktree 在运行依赖契约夹具的测试（如 `pnpm test packages/page`、`pnpm verify skills`）前先执行一次 `pnpm authoring:materialize`。

## 3. 维护者改动落点决策树

> “这次改动应该落在哪个包？”——自上而下匹配首个命中项：

1. **改页面 JSON 字段、Schema 结构、版本号、语义校验、升级迁移或组件目录？**
   → 落 `packages/page/src/`；先按 [page-metadata-changes.md](docs/agents/page-metadata-changes.md) 做 Schema 最小化评估，再同步 `pages/`、`docs/page-metadata/` 与 `pnpm authoring:materialize`。
2. **改 DQE 请求/响应编码、筛选/定稿/候选异步准备、`pagedJoin` / `pagedUnion`、表格远程视图求值或 `compute` 算子？**
   → 落 `packages/data-execution/src/`（浏览器与 Node 共享，不引入 DOM 或 Svelte）。
3. **改筛选状态机、URL 参数解析/清理、按需取数裁剪、数据源编排、缓存/竞态或导航意图解析？**
   → 落 `packages/engine/runtime/src/`（HTTP 传输与网关诊断分别见 [transport.ts](packages/data-execution/src/dqe/http-gateway/transport.ts) 和 [diagnostics.ts](packages/data-execution/src/dqe/http-gateway/diagnostics.ts)）。[实例诊断](packages/engine/runtime/src/inspection/session.ts) 只读关联执行与采纳结果，集成应用按需加载[独立面板](packages/engine/runtime-ui/src/inspection/DataInspectorPanel.svelte)，见 [ADR-0135](docs/adr/0135-instance-data-inspection.md)。
4. **改单个组件（表格、图表、指标卡、地图等）的纯展示、格式化、受控语义 HTML 或交互事件上抛？**
   → 落 `packages/engine/widgets/src/`；若为跨组件通用的无领域基础控件，落 `packages/ui/src/`。
5. **改 `RuntimeView` 挂载装配、分区网格/吸顶布局、筛选控件连接、详情浮层、表格/报告导出或 AI 总结垂直 Module？**
   → 落 `packages/engine/runtime-ui/src/`。
6. **改搭建画布选框、拖拽排序或就地编辑意图？**
   → 落 `packages/metric-canvas/src/`（状态持久化、属性面板与撤销历史落 `apps/platform/`）。
7. **改 Shadow DOM 封装、ES/global 入口、分包策略或面向集成应用的浏览器接入 API？**
   → 落 `packages/embed/`（须满足 [embed-distribution.md](docs/agents/embed-distribution.md) 体积与分包门禁）。
8. **改开发态场景导航或第一方页面目录/工作台壳？**
   → 分别落 `apps/playground/` 或 `apps/platform/`；共用运行配置读取落 `packages/application-runtime/`。

### 首屏状态从哪里来

首屏取数与展示不一致时，先检查[受控页签的初值](packages/page/src/components/tab-state.ts)。`initialTabSelections` 对支持恢复的容器先取唯一且有效的 `tab.<组件 id>`，再依次检查显式参数、声明的默认页签和首项。[文档初始化](packages/engine/runtime-ui/src/surface/page-document-init.ts)另行读取只含有效显式输入的 `initialTabs`。

| 看到的现象 | 首先检查 | 下一步 |
|---|---|---|
| 显式页签参数没有生效 | [页面实例读取页签](packages/engine/runtime-ui/src/surface/initial-state/initial-tabs.ts)只接受唯一且存在的页签值 | [组件分派](packages/engine/runtime-ui/src/component-dispatch/plan.ts)分别传入初值和默认值。[页签组件](packages/engine/widgets/src/components/tab-container/tabs.ts)决定回退 |
| 打开页面时筛选初值不对 | [会话装配](packages/engine/runtime-ui/src/surface/initial-state/prepare-filters.ts)的 `prepareSessionFilters` 汇集声明、恢复值和即时准备结果 | [声明默认值](packages/data-execution/src/query/filter-values.ts)、[地址输入](packages/engine/runtime-ui/src/surface/url-param-sync.ts)和[严格校验](packages/engine/runtime-ui/src/surface/initial-state/filter-input.ts)分别检查 |
| 首次显示正确，提交后才出错 | [筛选状态](packages/engine/runtime/src/filter-state/README.md)处理提交、级联与候选校验 | [页面会话](packages/engine/runtime-ui/src/surface/README.md)说明刷新、事件与地址写回的分工 |

## 4. 按包快速验证矩阵

先跑定向包测试与 `pnpm verify:fast` 获得秒级反馈，再按影响面补全类型、构建与契约门禁：

| 修改范围 | 定向快速验证 | 交付前必补门禁 |
|---|---|---|
| 任意源码或文档变更 | `pnpm verify:fast` | `pnpm verify hygiene`（提交前可加 `--staged`） |
| `packages/page/` | `pnpm test packages/page`、`pnpm validate <file> --json` | `pnpm check`、`pnpm verify authoring-contracts`、`pnpm verify complexity` |
| `packages/data-execution/` | `pnpm test packages/data-execution` | `pnpm test packages/engine`、`pnpm check`、`pnpm verify complexity` |
| `packages/ui/` | `pnpm test:ui` | `pnpm --filter @metriccanvas/ui check`、`pnpm build:packages` |
| `packages/engine/` | `pnpm test packages/engine` | `pnpm check`、`pnpm --filter @metriccanvas/embed build`、`pnpm verify complexity` |
| `packages/metric-canvas/` | `pnpm --filter @metriccanvas/metric-canvas check` | `pnpm test apps/platform`、`pnpm build:packages`、`pnpm verify packages` |
| `packages/embed/` | `pnpm --filter @metriccanvas/embed build && pnpm test:embed` | `pnpm --filter @metriccanvas/embed check`、`pnpm verify packages` |
| `apps/platform/` | `pnpm test apps/platform` | `pnpm --filter platform check`、`pnpm --filter platform build` |
| `apps/playground/` 或 `pages/` | `pnpm test apps/playground`、`pnpm validate <path> --json` | `pnpm build:playground`、`pnpm verify authoring-contracts`（若为引用夹具） |
| 协议文档 / Skill / 契约真源 | `pnpm exec vitest run tests/page-reference.test.ts` | `pnpm verify authoring-contracts`、`pnpm verify skills` |
