# 测试体系治理、演进宪法与失败修复规范

本文是 MetricCanvas 测试体系与示例治理的唯一真源规范，嵌入全生命周期工程治理（[治理总表](README.md)），旨在保障代码、页面协议、规范示例与本地创作 Skill 四维同步演进，杜绝测试冗余膨胀、CI 黑洞与测试篡改。

## 1. 项目级测试演进宪法（T1–T7）

所有新功能开发、协议演进、重构与缺陷修复，均须遵守以下 7 条硬约束：

1. **T1 正交单点验真（Zero-Triple-Testing）**：每一类缺陷只在一个权威层拦截，严禁同一视觉或组件渲染规则在 Vitest、页面试验场与 `@metriccanvas/embed` 重复验证三遍。
2. **T2 按域归并，禁止“一 Bug / 一需求一文件”**：逻辑回归必须追加到对应领域测试文件并用表驱动（`it.each`）表达；禁止按缺陷单、PR 或单属性新建零碎测试文件。
3. **T3 先下沉、后上浮（Lowest-Layer First）**：凡可在 L1 纯 Node Vitest 验清的规则（格式计算、排序、筛选状态机、异步竞态、版本边界、查询错误分类），严禁推到 L3 浏览器层测；浏览器只验 L1 无法证明的真实 DOM、CSS 布局、交互联动、真实导出与打包产物行为。
4. **T4 规范页单一真源（Canonical Page SSOT）**：新增页面协议能力优先扩展对应组件/机制的规范合集页分区，不轻易为单个属性新开孤立页面 JSON；禁止在 `pages/` 堆积临时诊断页或纯历史兼容旧页。
5. **T5 零黑洞 CI 归属（100% Executed）**：仓库内保留的测试文件须归属 PR `CI` 或定期全量 `CI full` 执行范围；严禁提交 `test.skip`、`it.skip`、`test.fixme`、`test.only` 或游离在 CI 之外的遗留 `*-browser.mjs` 脚本。
6. **T6 测试退场与熵减（Test GC）**：重构拆解或能力退役时，同步清理绑定内部实现的脆弱白盒测试（Change-Detector Tests）及被上/下层全覆盖的重复用例；遗留 `*-browser.mjs` 已在 Wave T4 全部清退归零，禁止新增。
7. **T7 失败修复防作弊与零债务（No Reward Hacking）**：测试不通过时先判因再修复；未经用户明确确认规格变更，严禁修改、放宽或删除既有断言使 CI 变绿，也严禁靠特例补丁或时间等待掩盖根因。

## 2. 正交五层测试职责矩阵

| 层级与工具 | 覆盖包 / 入口 | 唯一必测职责 | 严禁重复测 |
|---|---|---|---|
| **L0 静态与编译期护栏** | 全仓 | Biome、TypeScript、`svelte-check`、三层 `Record<Component['type'], ...>` 编译期穷尽、0 循环/跨层依赖、复杂度棘轮、活文档与契约指纹锁、测试治理门禁 | 动态数据与 DOM 渲染 |
| **L1 纯逻辑与契约核心**（Vitest 纯 Node） | `packages/page`、`packages/data-execution`、`packages/engine/runtime`、`packages/engine/data-gateway`、`packages/engine/widgets`（纯算法）、`packages/engine/runtime-ui`（纯状态装配）、`packages/application-runtime` | 页面元数据 Schema 与版本下限、入口兼容归一化（`compatibility.ts`）、取数规划、`pagedJoin`/`pagedUnion`、具名算子、筛选状态机、异步竞态/取消/迟到响应、查询错误分类、组件选项/格式纯函数、运行配置读取 | 启动浏览器、DOM 像素测量、复制内部私有结构的脆弱 mock |
| **L2 基础 UI 原语与搭建画布微交互**（Vitest / 组件沙箱 Playwright） | `packages/ui`、`packages/metric-canvas` | 无领域 UI 原语（日历、弹层边界、选择态、键盘焦点）、搭建画布选框/拖拽意图与事件上抛 | 页面协议解析、完整页面数据源取数 |
| **L3-A 产品能力与视觉渲染**（页面试验场 Playwright `*.browser.ts`） | `apps/playground` | **唯一浏览器业务真源**：20 类纯渲染组件渲染、布局、行对齐、安全区、受控语义 HTML、真实交互、DQE 仿真联调、Excel/PDF 导出内容与宽窄屏响应式 | ES/global 双入口、Shadow DOM 外部隔离、Webpack 打包、微前端集成 |
| **L3-B 分发产物与集成应用边界**（Embed Playwright `*.spec.ts`） | `packages/embed` | **仅测分发与集成应用边界**：`metriccanvas-runtime.es.js` / `global.js` 公开 API（`mount`/`update`/`destroy`）、Shadow DOM 样式隔离、分包按需加载与单 JS ≤ 1 MB 门禁、图片 data URL 与 `<base>`、集成应用回调与导出权限、Webpack 5 + Terser 压缩保真 | 重复验证页面试验场已覆盖的组件文案、色值或通用表格/图表逻辑 |
| **L3-C 第一方平台与工作台流程**（Vitest + 平台浏览器回归） | `apps/platform` | 页面搭建工作台编辑/撤销/保存、发布租约与精确修订预览、AI 创作对话恢复、微前端源码映射与部署配置迁移 | 重复验证纯渲染组件通用呈现细节 |
| **L4 创作侧、Skill 与跨端分发**（Python / Node CLI / 仓外 tarball） | `metriccanvas-authoring`、`tools/mc-content`、`tools/relay-reference`、`tools/package-build` | 确定性底座（Node 校验同源、契约物化、Skill 读取预算与独立归档验证、MC 覆盖率、Relay 回放、跨平台 tarball 消费）与按需触发的真实模型 Eval 严格分层 | 替代产品核心 L1–L3 测试；将非确定性模型 Eval 混入常规 PR CI |

## 3. 测试失败处置协议（防技术债 & 防测试篡改）

测试失败时必须先按以下五类定性，再执行唯一允许的修复动作：

| 失败类型 | 判定信号 | 唯一允许的修复动作 | 绝对禁止 |
|---|---|---|---|
| **Type 1：实现回归** | 规格与协议未变，本次改动破坏既有契约或行为 | **锁定原测试文件只读**，只修生产源码直至原测试原样变绿 | 修改既有测试断言去迁就新输出 |
| **Type 2：架构 / 契约缺口** | 多条用例同源失败，或需跨层穿透才能修通 | 回到权威归属包做结构化修复（遵循规范态内核不变量） | 在统一运行时或纯渲染组件塞页面 id / 旧版本号特例 `if` |
| **Type 3：环境 / Flaky 竞态** | 偶发超时、动画未完、共享状态或系统时钟依赖 | 根治不确定性：改用确定性 DOM / 网络断言、隔离状态、冻结时钟与动画 | 新增 `waitForTimeout`、裸 `setTimeout`、`retries > 0` 掩盖抖动 |
| **Type 4：脆弱白盒测试（Change-Detector）** | 纯等价重构未改外部契约，仅因绑定私有内部实现而失败 | **先**在公开接口补齐等价行为测试并验证通过，**再**移除旧内部绑定，并在说明中逐条对照等价性 | 直接删断言而不补公开接口覆盖 |
| **Type 5：已批准的规格变更** | 业务规格、Schema 或设计标准发生有意演进 | **先出示用户明确确认的规格/ADR/协议决议**，再同步更新测试预期、文档、规范页与 Skill | 未经确认擅自改动既有断言预期 |

### 强制反作弊与防债务红线

- **既有测试默认不可变**：修 Bug 或重构任务中，未经用户明确确认规格变更，严禁删除、弱化或跳过既有测试断言；若确需调整断言，必须暂停并逐条报告原测试守护的业务目标、失效原因与规格依据。
- **Red → Green 锁定**：修复缺陷先补失败复现用例，再改生产源码使之通过，变绿过程中禁止回调刚写好的失败用例断言。
- **确定性零抖动（Flaky Zero-Tolerance）**：浏览器测试禁止新增 `waitForTimeout` 与裸 `setTimeout`；所有 Playwright 配置开启 `forbidOnly: !!process.env.CI`；新增或迁移的浏览器测试合入前须通过 `--repeat-each=3` 连续 3 次零抖动验证。
- **AI 上下文工程范式**：测试文件是 Agent 理解规格的活文档与模仿模板——文件顶部用 2–3 行声明守护的不变量与规格锚点；复用极简 Fixture Builder 暴露差异字段，优先使用 `it.each` 表驱动，不在测试源码中大段拷贝完整页面 JSON。

## 4. 自动化门禁、覆盖率棘轮与周期性熵减体检

```sh
# 1. 测试治理硬门禁（已集成进 pnpm verify:fast 与 CI architecture job）
pnpm test:governance:check
# 在分支上模拟 PR diff 测试篡改审计：
METRICCANVAS_TEST_BASE=origin/main pnpm test:governance:check

# 2. 分包 V8 覆盖率采集与未覆盖分支棘轮（只降不升）
pnpm coverage:check

# 3. 周期性测试熵减体检（输出 4 项熵减榜单，加 --write-ledger 刷新台账）
pnpm test:audit
pnpm test:audit --write-ledger

# 4. 纯逻辑核心增量变异测试审计（基于 Stryker + Vitest related 模式）
pnpm mutation:audit -- --base origin/main
pnpm mutation:audit -- --core
```

- **测试治理门禁（`tools/scripts/check-test-governance.mjs`）**：
  - 强制全仓测试文件 `skip = 0`、`only = 0`、`fixme = 0`；
  - 锁定 `waitForTimeout` 与浏览器裸 `setTimeout` 存量债务台账（`tools/scripts/test-health-ledger.json`）只降不升，实测下降时同批收紧；
  - 在配置了比较基线（`METRICCANVAS_TEST_BASE`）时，自动审计 PR diff：拦截新增 `skip`/`.only`/`waitForTimeout`、同时改源码且净减少 `expect(` 或用例数、以及将精确断言弱化为 `toBeDefined`/`toBeTruthy`（确经确认的测试重组须在改动处注明 `// @test-governance-allow-assertion-change: <原因>`）；
  - 核对 `tools/scripts/test-health-ledger.json` 的体检新鲜度：超过 **14 天或 30 次提交**输出醒目软提醒（并写入 CI Summary），夜间 `CI full` 使用 `--strict-freshness` 在超过 **30 天或 80 次提交**时升级阻断提醒。
- **遗留 `*-browser.mjs` 全仓禁令棘轮**：`tools/scripts/check-repo-hygiene.mjs` 统一检查 `apps/playground/tests/`、`apps/platform/tests/` 与 `tests/` 路径（Wave T4 已将存量清零），严禁新增任何 `*-browser.mjs` / `*.browser.mjs` 脚本。
- **纯逻辑核心增量变异审计（`tools/scripts/run-mutation-audit.mjs` + `tools/scripts/stryker.config.mjs` + `tools/scripts/vitest.mutation.config.ts`）**：针对 `packages/{page,data-execution,engine/runtime,engine/data-gateway,application-runtime}/src/` 纯逻辑核，默认按 `git diff` 增量变异并开启 `incremental` 与 `related: true`、`ignoreStatic: true`（结果落入 `.scratch/stryker/`，不进仓库交付），`CI full` 定期执行 `--core` 冒烟验证。
- **0 孤儿测试套件与零黑洞分层 CI（`tests/ci-workflow.test.ts`）**：`tests/ci-workflow.test.ts` 动态扫描全仓 `apps/`、`packages/`、`tests/`、`tools/` 下的 `.test.ts`、`.test.mjs`、`test_*.py`、`.spec.ts` 与 `.browser.ts`，校验 100% 均有 `CI` 或 `CI full` 执行承接（仅明确标注 `SDD_RESTORE_COLLECTOR` 的采集器文件除外）；`CI` 的 PR `build` 经 `tools/scripts/select-pr-browser-targets.mjs` 做 step 级路径精准裁剪并缓存 Playwright，`CI full` 经 4 分片 `playground-browser` 与全包浏览器任务保证 100% 全覆盖。
- **分包覆盖率棘轮（`tools/scripts/check-coverage-ratchet.mjs` + `tools/scripts/coverage-ratchet.json`）**：以 `@vitest/coverage-v8` 实测各包未覆盖分支数作为只降不升基线，避免一刀切百分比门槛诱发无断言刷覆盖，同时让空白盲区机器可见。
