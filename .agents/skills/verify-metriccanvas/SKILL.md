---
name: verify-metriccanvas
description: 按需启动、诊断、真实浏览器试驾并清理 MetricCanvas 本地验证环境（页面试验场、DQE 仿真及平台/嵌入表面），在 .scratch/verify/<run-id>/ 输出截图与 Console 证据。仅用于视觉组件、布局、交互联动、渲染缺陷复现或人工预览交接。
---

# MetricCanvas 本地浏览器验证驱动（按需启用）

**按需触发**：仅在「新增/调整视觉组件样式、复杂布局对齐、跨组件交互联动、复现渲染期缺陷或用户要求本地预览交接」时运行；纯逻辑、数据执行、Schema 校验与协议小演进以 Vitest 为准，无需拉起本地服务。

脚本入口：`.agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs`（零外部依赖，动态探测 `127.0.0.1:0` 空闲端口，不占用硬编码默认端口）。

## 五步闭环

```bash
SCRIPT=.agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs
# 1. 启动（--surface 支持 playground[默认] | platform | embed；embed 需先 build）
node "$SCRIPT" launch --surface playground [--run-id <run-id>]
# 2. 体检（确认端口进程存活、cwd 归属当前工作树且 /__health 返回 200）
node "$SCRIPT" doctor --run-id <run-id>
# 3. 试驾采证（输出截图与 evidence.json 到 .scratch/verify/<run-id>/；出现错误页/console.error 返回非 0）
node "$SCRIPT" drive --run-id <run-id> --page <page-id-or-path> [--wait-ms 500] [--allow-errors]
# 4. 精准清理（按 session.json 记录 PID 回收，严禁 pkill）
node "$SCRIPT" cleanup --run-id <run-id>
```

## 生命周期与证据规则

- **自动清理（默认）**：Agent 自检采证完成后，**同轮立即执行 `cleanup`**，证据保留在已忽略的 `.scratch/verify/<run-id>/`（严禁提交进 Git）。
- **人工验收交接（Handoff）**：用户要求“启动让我看效果”时，先完成 `launch → doctor → drive` 确认 0 错误后**跳过 `cleanup`**，返回完整 URL（含分区锚点）、`run-id` 与验收项；待用户确认收口后再按 `run-id` 精准 `cleanup`。
- **测试目录红线**：禁止向 `apps/` 或 `tests/` 新增一次性 `*-browser.mjs` 脚本；长期回归按 `docs/agents/testing-governance.md` 写成标准 `*.browser.ts` 或 `*.spec.ts`。

## 常用稳定定位器

- 页面入口 `/pages/<page-id>`；无错误页断言 `.page-frame > .error-page` 为 0。
- 筛选与页头：`[data-filter-id="<id>"]`、`[data-ioc-header]`、`button[aria-haspopup]`、`getByRole('option', { name, exact: true })`。
- 组件与子表格：`[data-component="<section>/<comp>"]`、`getByRole('region', { name: '子表格', exact: true })`。
- 报告导出：`getByRole('button', { name: '导出 PDF' | '导出 PNG', exact: true })` 配合 `waitForEvent('download')`。
