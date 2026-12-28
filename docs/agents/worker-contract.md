# 子代理铁律短契约（Worker Contract）

派发任何写代码或审查子代理时，Kickoff 首行须要求先读本文并严格执行以下 6 条硬红线：

1. **隔离 worktree 与基线**：仅在分配的 `.worktrees/<任务名>` 读写，严禁触碰主工作区或其他并行 worktree；改码前确认最新 `origin/main` 为当前 `HEAD` 祖先（`git merge-base --is-ancestor <main-sha> HEAD`），新 worktree 跑契约测试前先执行 `pnpm authoring:materialize`。
2. **术语禁词零漂移**：所有文档、注释、报错与答复严格采用 [CONTEXT.md](../../CONTEXT.md) 规范术语（如 `页面`、`页面元数据`、`页面试验场`、`平台`、`集成应用`、`统一运行时`、`数据网关`、`DQE 仿真`），零 `_Avoid_` 词条。
3. **源码依赖边界**：严守 0 循环依赖、0 跨层违规、0 深路径导入（覆盖 `packages/` 与 `apps/`），纯逻辑层禁止引入 Svelte/ECharts。
4. **函数复杂度、R10 编码与防降标底线**：新增/修改函数 `selfCC ≤ 15`、生产/工具嵌套闭包 `subtreeCC ≤ 45`、全仓均值 `< 5`；严格遵守 [R10 编码规范](coding-standard-r10.md) 与 `eslint.config.mjs` / `.prettierrc.json` 硬门禁（可空回退用 `??`、拆 `if` 布尔变量用 `Boolean(a) || Boolean(b)` 避免触发 `G.AST.02-TS`、禁用 `!` 非空断言、拼串改模板字符串、接口方法用函数属性 `fn: () => T`、对象类型优先 `interface`、可选参数/成员用 `?` 或选项对象不用 `T | undefined`、`if` 条件 ≤ 3 个逻辑子表达式、`else if` 优先提前返回或补 `else`、单函数/测试块 ≤ 100 行、注释与代码间不留空行且避免 `// fn(arg)` 伪代码写法）；禁止靠消音注释、跳过测试、删断言、空 `catch` 或新增裸 `any` 骗绿，交付前必过 `pnpm verify:fast`。
5. **Embed Shadow DOM 样式**：所有纯渲染子组件首行声明 `<svelte:options css="injected" />`，共用样式落正式组件或统一运行时，不向全局泄漏样式。
6. **过程件与截图隔离**：脚本、日志、截图与过程报告只写 `.scratch/`、`artifacts/` 或 `test-results/`，严禁写入 `src/`、`docs/evidence/` 或纳入 Git 暂存与提交。
