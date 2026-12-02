---
name: verify-metriccanvas
description: 启动、诊断、真实浏览器试驾并清理 MetricCanvas 本地验证环境（页面试验场、DQE 仿真及平台/嵌入表面），在 .scratch/verify/<run-id>/ 输出截图与 Console 证据。用于 UI/交互改动验收、复现渲染期缺陷与核对页面呈现。
---

# MetricCanvas 本地浏览器验证驱动

为当前工作树提供“拉起 → 体检 → 真实浏览器试驾 → 留证 → 精准清理”五步闭环，避免误连其他分支遗留服务、端口冲突或往测试目录堆砌一次性 `*-browser.mjs` 脚本。

全部脚本入口位于 `.agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs`，零外部依赖，复用仓库已安装的 Playwright 与 `DQE 仿真`。

## 五步闭环

### 1. Launch（动态探测端口并启动）

```bash
node .agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs launch \
  --surface playground \
  [--run-id <run-id>] \
  [--timeout-ms 45000]
```

- 动态绑定 `127.0.0.1:0` 探测 2 个互不冲突的空闲回环端口（`dqePort` 与 `appPort`），绝不使用 `5173`/`4173`/`18228` 等硬编码默认端口。
- 以独立进程组（`detached: true`）拉起 `DQE 仿真`（`tools/dqe-sim/src/server.ts`）与目标前端表面，通过环境变量 `DQE_SIM_HOST=127.0.0.1`、`DQE_SIM_PORT=<dqePort>` 将前端代理指向本次启动的仿真进程。
- 轮询 `http://127.0.0.1:<dqePort>/__health` 与前端入口直至返回 HTTP `200`；若中途启动失败，自动清理已拉起的子进程后退出。
- 将 `runId`、`repoRoot`、`surface`、`dqeUrl`、`appUrl`、`dqePort`、`appPort`、`pids`、`startedAt` 写入 `.scratch/verify/<run-id>/session.json` 并输出 JSON 摘要；子进程日志落盘到同目录 `dqe-sim.log` 与 `app.log`。

### 2. Doctor（校验进程存活与工作树归属）

```bash
node .agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs doctor --run-id <run-id>
```

每次试驾前或观察到页面行为异常时先执行 `doctor`：

1. 校验 `session.json` 尚未清理且 `session.repoRoot` 与当前工作树一致；
2. 校验 `session.pids` 记录的全部 PID 存活；
3. 校验 `dqePort` 与 `appPort` 实际监听进程的 `cwd` 归属当前工作树，防止误连其他分支或并行会话遗留的旧服务；
4. 校验 `DQE 仿真` 与前端 HTTP 就绪探针均返回 `200`。

任一检查未通过时退出码为 `1` 并打印逐项诊断。

### 3. Drive（真实浏览器试驾与取证）

```bash
node .agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs drive \
  --run-id <run-id> \
  --page <page-id> \
  [--wait-ms 500] \
  [--allow-errors]
```

- 通过 `createRequire` 加载仓库已安装的 `@playwright/test`（优先 `apps/playground/package.json`，回退 `packages/embed/package.json`），以无头浏览器访问 `<appUrl>/pages/<page-id>`（若 `--page` 以 `/` 开头则直接拼接该相对路径，例如 `/files` 或 `/pages/ioc-header-controls-and-map#thsr-hierarchy`）。
- 等待加载骨架（`.page-frame [aria-busy="true"]`）消失且主内容渲染稳定后，采集：
  - 整页截图：`.scratch/verify/<run-id>/screenshot-<page-id>.png`；
  - 机器回执：`.scratch/verify/<run-id>/evidence.json`（含 `finalUrl`、`title`、`hasErrorPage`、`sectionCount`、`componentCount`、`consoleErrors`、`consoleWarnings`、`pageErrors`、`failedRequests`）。
- 只要出现错误页（`.page-frame > .error-page`）、`console.error` 或 `pageerror` 且未传 `--allow-errors`，命令返回非 `0` 退出码。

### 4. Evidence（证据目录规范）

单次验证的所有过程文件统一保存在已加入 `.gitignore` 的本地目录：

```text
.scratch/verify/<run-id>/
├── session.json                # 端口、URL、PID、工作树路径、startedAt / cleanedAt
├── evidence.json               # DOM 摘要与 Console / PageError / 请求失败清单
├── screenshot-<page-id>.png    # 真实浏览器整页截图
├── dqe-sim.log                 # DQE 仿真进程输出
└── app.log                     # 前端开发服务输出
```

- 证据只留本地并在最终答复或 PR 说明中引用结论，**严禁提交进 Git**（`pnpm hygiene:check` 与仓库提交约束禁止追踪验证过程件）。
- 复现缺陷或验收交互时，保留动作前后与最终状态，不以“未抛异常”替代可观察结果核对。

### 5. Cleanup（按记录 PID 精准回收）

```bash
node .agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs cleanup --run-id <run-id>
```

- 仅向 `session.json` 中本次启动记录的精确 PID / 进程组发送 `SIGTERM`（超时后升级 `SIGKILL`），**严禁按进程名 `pkill`**，避免误杀其他工作树或用户终端服务。
- 轮询确认 `dqePort` 与 `appPort` 已释放后，向 `session.json` 回写 `cleanedAt`。
- 完整保留 `.scratch/verify/<run-id>/` 下的截图、`evidence.json` 与日志。

### 模式切换：自动清理 vs 人工验收交接（Handoff Mode）

| 模式 | 适用场景 | 生命周期规则 |
| :--- | :--- | :--- |
| **自动清理模式（默认）** | Agent 自检、CI 预检、修复复核与无人工介入的浏览器采证 | 完成 `launch → doctor → drive` 并保存 `.scratch/verify/<run-id>/` 证据后，**同一轮内立即执行 `cleanup`** 释放端口与进程。 |
| **人工验收交接模式（Handoff Mode）** | 用户要求“启动页面试验场让我验收 / 看效果”或波次阶段性手工验收 | 先由 Agent 完成 `launch → doctor → drive` 确认页面 0 错误且首屏可见后，**刻意跳过 `cleanup` 保持服务存活**；向用户返回可点击的完整本地 URL（含分区锚点）、`run-id`、端口与逐项操作验收清单。待用户明确反馈“验收通过 / 开始收口”或需要切环境时，再按该 `run-id` 执行 `cleanup` 精准回收。 |

## 支持表面与切换方式

| 表面 (`--surface`) | 适用场景 | 实际拉起方式 | 备注 |
|---|---|---|---|
| `playground`（默认） | 验收 `pages/` 页面呈现、组件交互、筛选联动、`DQE 仿真` 联调与报告导出 | `DQE 仿真` + `pnpm --filter playground dev --host 127.0.0.1 --port <appPort> --strictPort` | 主验证表面，覆盖 `/pages/<id>`、`/files`、`/preview` 与合成评审路由 |
| `platform` | 验收第一方 `平台` 页面目录、页面搭建工作台与精确修订预览 | `DQE 仿真` + `pnpm --filter platform dev:local -- --host 127.0.0.1 --port <appPort> --strictPort` | 使用本地 HTTP 模式（不启用 `basicSsl`），通过 `DQE_SIM_PORT` 转发仿真查询 |
| `embed` | 验收 `@metriccanvas/embed` 实际分发产物、Shadow DOM 边界与外部集成路径 | `node packages/embed/tests/serve.mjs`（注入 `MC_EMBED_EXAMPLE_PORT=<appPort>`） | 启动前须先执行 `pnpm --filter @metriccanvas/embed build` 生成最新 `dist/` 产物；`serve.mjs` 内置仿真端点 |

## 核心试驾配方（本仓稳定选择器）

需要编写针对性交互回归或扩展试驾步骤时，优先复用本仓既有稳定语义定位器，避免依赖易碎的 CSS 类名或坐标：

- **打开样例页面**：`/pages/<page-id>`（如 `/pages/table-hierarchy-and-expansion`、`/pages/ioc-header-controls-and-map#thsr-hierarchy`、`/pages/layout-cards-tabs-and-i18n`）；核对 `[role="complementary"]`（`页面 JSON` 抽屉）可见且 `.page-frame > .error-page` 数量为 `0`。
- **切换时间 / 层级维度筛选器**：
  - 筛选器容器：`[data-filter-id="<filter-id>"]`（如 `[data-filter-id="region"]`、`[data-filter-id="year"]`、`[data-filter-id="months"]`）；
  - 页头容器：`[data-ioc-header]`；触发按钮：`button[aria-haspopup]`；候选项：`getByRole('option', { name: '<显示名>', exact: true })`。
- **展开 / 收起行内子表格**：
  - 组件容器：`[data-component="<section-id>/<component-id>"]` 或 `[data-section-id="<section-id>"]`；
  - 行内子表格区域：`table.getByRole('region', { name: '子表格', exact: true })`；
  - 收起按钮：`table.getByRole('button', { name: '收起子表格', exact: true })`。
- **触发报告导出**：
  - 样例入口：`/pages/report-png-export` 或 `/pages/report-filters-and-queries#tcvr-report-header`；
  - 导出按钮：`getByRole('button', { name: '导出 PDF', exact: true })` / `getByRole('button', { name: '导出 PNG', exact: true })`，配合 `page.waitForEvent('download')` 核验下载字节头（`%PDF` / `PNG`）。

## 测试目录红线

- **禁止向 `apps/playground/tests/`、`apps/platform/tests/` 或 `tests/` 新增一次性 `*-browser.mjs` / `*.browser.mjs` 脚本**（已由 `tools/scripts/check-repo-hygiene.mjs` 全仓棘轮冻结，只降不升）。
- 临时验收、截图核对与渲染排障统一使用本 Skill（证据落 `.scratch/verify/<run-id>/`）；确需沉淀为长期自动化浏览器回归的用例，按 `docs/agents/testing-governance.md` 归入对应领域目录并写成标准 Playwright `*.browser.ts`（页面试验场）或 `*.spec.ts`（`@metriccanvas/embed`）。
