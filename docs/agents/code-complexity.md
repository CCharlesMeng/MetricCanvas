# 代码逻辑复杂度规则

适用于所有可执行 TS/JS、Svelte（仅 `<script>`）与 Python 代码。目标是用自动门禁守住逻辑可读性，不为压低行数强行拆碎文件。

## 自动门禁与单向棘轮

- **硬阻断红线**：全仓维护代码与全扫描范围平均圈复杂度严格 `< 5`；新增函数及辅助函数 `selfCC ≤ 15`；TS/JS/Svelte 生产与工具代码嵌套闭包外层函数 `subtreeCC ≤ 45`。
- **单向棘轮（只拦恶化）**：[存量台账](../../tools/scripts/complexity-debt.json) 锁定既有超限函数的 `selfCC` 与 `subtreeCC` 上限，拒绝新增超限、存量涨分或调高台账额度；**代码重构变简单或消除存量时自动放行，不再阻断 CI**（仅提示可运行 `pnpm sync` 自动收紧台账；显式审计可用 `--strict-stale`）。
- **文件行数不阻断**：TS > 600 行、Svelte 剔除 `<style>` 后 > 400 行仅在 `pnpm complexity:audit` 输出非阻断 `fileSizeAdvisories`；**内聚优先于行数**，禁止拆出无独立业务语义的微碎文件或单行转发壳。

```sh
# 自动探测仓库或主工作树 .venv Python（无需手动传 METRICCANVAS_PYTHON）
pnpm complexity:check
# 按需测量单个改动文件
node tools/scripts/measure-ts-complexity.mjs path/to/changed.ts
# 一键单向收紧 complexity-debt.json（已包含在 pnpm sync 中）
pnpm sync
```

## 编码与拆分原则

1. **按职责收敛**：优先用提前返回、判别联合分派与命名纯函数降低嵌套，不通过套壳匿名闭包或透传层规避 `selfCC`。
2. **不留额外仪式**：日常交付无需手写“函数前后复杂度对比表”；跑过 `pnpm complexity:check`（以及减债时按需 `pnpm sync`）即可。
3. **固定测量口径**：TS/JS 使用 [AST 测量器](../../tools/scripts/measure-ts-complexity.mjs)（`metriccanvas-ts-ast/1`，`?.` 不计入 `selfCC`）；Python 使用 Radon 6.0.1（创作公共模块另由 `tools/scripts/check-authoring-complexity.py` 独立守门）。
