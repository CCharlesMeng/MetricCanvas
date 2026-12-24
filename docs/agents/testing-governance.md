# 测试体系治理与失败修复规范

本页是 MetricCanvas 测试分层、演进与失败修复的唯一真源。

## 1. 测试演进宪法（T1–T7）

1. **T1 正交单点验真**：每类缺陷只在一个权威层拦截，禁止 Vitest、页面试验场与 `@metriccanvas/embed` 重复验证同一组件渲染。
2. **T2 按域归并**：逻辑回归追加到对应领域测试文件并用 `it.each` 表驱动，禁止“一 Bug 一新文件”。
3. **T3 先下沉、后上浮**：凡 L1 纯 Node Vitest 可验清的规则（格式、排序、筛选状态机、竞态、版本下限、查询错误分类）不推到浏览器测。
4. **T4 规范页单一真源**：新增协议演示优先扩展对应域既有页面分区，不向 `pages/` 堆积一次性诊断页。
5. **T5 零黑洞 CI 归属**：仓库内测试文件 100% 归属 `CI` 或 `CI full`（`tests/ci-workflow.test.ts` 强制 0 孤儿套件）；禁止 `skip`、`only`、`fixme` 与新增 `*-browser.mjs`。
6. **T6 测试熵减**：重构时清理绑定私有实现的脆弱白盒测试，先在公开接缝补等价行为测试再删旧断言。
7. **T7 失败修复红线**：未经用户明确确认规格变更，严禁修改、放宽或删除既有断言使 CI 变绿，亦严禁靠新增 `waitForTimeout` / 裸 `setTimeout` 掩盖竞态。

## 2. 正交五层职责

| 层级 | 覆盖范围 | 权威职责 |
|---|---|---|
| **L0 静态门禁** | 全仓 | `pnpm verify:fast`、`pnpm verify complexity`、`pnpm check` |
| **L1 纯逻辑（Vitest）** | `packages/page`、`data-execution`、`engine/*`、`application-runtime` | Schema 与版本下限、取数与算子、筛选/竞态状态机、错误分类与纯函数 |
| **L2 原语与画布** | `packages/ui`、`packages/metric-canvas` | 无领域 UI 原语微交互、搭建画布选框/拖拽事件 |
| **L3 浏览器业务与边界** | `apps/playground`（业务真源）、`packages/embed`（分发/Shadow DOM/1 MB）、`apps/platform`（工作台/微前端） | 仅验证 L1 无法证明的真实 DOM、布局、联动、导出与打包产物边界 |
| **L4 创作与跨端分发** | `metriccanvas-authoring`、`tools/mc-content`、`tools/authoring-governance`、`tools/package-build` | 契约物化、独立 Skill/MC/纯 JS Relay 双包归档与仓外消费校验 |

## 3. 失败定性与自动化门禁

测试失败先判因：**实现回归**锁定原测试只修源码；**Flaky 竞态**改用确定性断言；**已批准规格变更**确认后再同步更新测试与文档。

```sh
pnpm verify test-governance   # 已接入 pnpm verify:fast 与 CI architecture
pnpm verify coverage          # 分包 V8 未覆盖分支单向棘轮
node tools/scripts/audit-test-health.mjs              # 按需查看测试密度与热点
pnpm verify mutation -- --base origin/main  # 按需增量变异审计
```

- **单向测试治理门禁（`tools/scripts/check-test-governance.mjs`）**：
  - 阻断全仓 `skip`/`only`/`fixme`、新增 `waitForTimeout` 与浏览器裸 `setTimeout`；存量台账（`tools/scripts/test-health-ledger.json`）**单向只拦新增债务**，已清退项不再阻断 CI，可经 `pnpm sync` 自动收紧；
  - PR diff 审计（配合 `check-diff-floor.mjs`）阻断新增 `skip`/`waitForTimeout`、删空整文件断言及将精确断言弱化为 `toBeDefined`/`toBeTruthy`；**不再因 `it.each` 归并减少字面 `expect(`/`it(` 数量而误杀**，亦无 14 天台账催办阻断；
  - 确经确认的断言/边界豁免统一使用唯一行内标记 **`floor-allow: <原因>`**（兼容旧 `@test-governance-allow-assertion-change:`）。


## 4. 分包覆盖范围与台账

`pnpm verify coverage` 先准备页面试验场所需的 SvelteKit 配置，再运行 V8 覆盖测试并检查 [未覆盖分支上限](../../tools/scripts/coverage-ratchet.json)。若复用已有报告，须确认它来自相同源码、配置与完整测试范围。单独执行 `node tools/scripts/check-coverage-ratchet.mjs` 只核对当前目录中的报告，无法证明报告的生成时间或执行了哪些测试。

- [Vitest 配置](../../vitest.config.ts) 只纳入 `packages/*/src/**/*.ts`、`packages/engine/*/src/**/*.ts` 和 `apps/platform/src/**/*.ts`。引擎四层分别计数。页面试验场源码、组件 `.svelte`、`.svelte.ts`、声明文件和测试目录均在分母之外。架构的 12 层中只有 11 层计入这份台账。组件渲染及交互仍由对应测试验证。
- 检查器按当前配置枚举文件，先核对 `coverage/coverage-summary.json` 的逐文件分支数，再查分包未覆盖上限。缺失、无法解析、空报告、漏包、漏文件、规范化路径重复、额外文件、未知包及非法分支计数均失败。缺少报告时重跑完整命令，文件不一致时先核实生成环境及配置范围。
- 纯转出包须在台账解释零分支。其他包零分母失败。完整核对且未超限后，才可用 `--write-baseline` 收紧台账。变更覆盖分母须另做前后同口径对照并核实排除理由，不得据缺失的数据收紧上限。
