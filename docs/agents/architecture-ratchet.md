# 源码依赖门禁

设计与审查同时遵守[领域规则、状态写入与跨入口验收](architecture-ownership.md)。

`pnpm verify architecture` 对基准提交和候选源码使用同一套规则，**原有产品层保持零存量，创作核心单列存量私有路径**：只要候选源码存在任何循环依赖、跨层违规或违反下述入口约束的深路径导入（`current.size > 0`），检查即退出 1 并打印从导入者到被导入者的文件路径。CI 的 `architecture` 任务参与总门禁。PR 比较目标分支 SHA 与候选合并结果，推送 main 比较推送前的 SHA 与推送结果。本地默认比较 HEAD 与工作树，包括维护目录里的未跟踪源码。复验已提交的分支时可指定基准：

```sh
METRICCANVAS_ARCHITECTURE_BASE=origin/main pnpm verify architecture
node tools/architecture/check.mjs --list
```

## 检查范围

原有产品层已清零存量违规并锁定为 0 容忍：任何循环依赖、跨层违规、跨层深路径绕过或公开入口泄漏内部类型都会直接使检查失败，单写延期理由不会放行。

扫描范围覆盖全部核心源码层与应用入口：`page`、`data-execution`、`ui`、`embed`、`metric-canvas`、`application-runtime`、引擎四层（`runtime`、`data-gateway`、`runtime-ui`、`widgets`），以及第一方应用 `apps/platform/src` 与 `apps/playground/src`。页面校验 CLI 和 `prototype(s)` 目录在产品图之外。模块身份按实际源码文件归一化，包括相对路径、工作区包的源码 exports、TypeScript paths、SvelteKit `$lib`、重导出、字面量动态 import 和脚本中的字面量 require。Svelte 包含模块脚本、实例脚本和模板中的动态 import。无法解析的受检源码路径或动态表达式使扫描失败。

循环按**有向边**比较。显式 `import type`、`export type` 和类型位置的 `import()` 单独统计。仓库启用了 `verbatimModuleSyntax`，`import { type X } from './x'` 会保留空的运行时导入，因此仍作为依赖边。

跨层检查从下列各层的每个源码文件出发，沿值依赖和类型引用逐层检查：

- `page` 只可进入自身；`data-execution` 还可进入 `page`。
- `runtime` 可进入 `data-execution` 与 `page`；`data-gateway` 与 `application-runtime` 还可进入 `runtime`。
- `widgets` 可进入 `ui`、`data-execution` 与 `page`，视图编排归 `runtime-ui`。
- `metric-canvas` 与 `embed` 可消费 `runtime-ui` 及下层，不得反向依赖 `apps/*`。
- `platform` 与 `playground` 互相隔离，且只能通过声明入口消费各包。
- 对前五个纯逻辑层（`page`、`data-execution`、`runtime`、`data-gateway`、`application-runtime`），Svelte、图表和导出编码依赖形成禁止边。普通第三方包与 SvelteKit 虚拟模块（`$app/*`、`$env/*`）作为外部终点。

跨层违规按起点层、禁止目标和途经的有向边记录。该门禁检查静态模块依赖；构建产物隔离仍由打包与独立消费者检查负责。动态模块注册、CSS 和资源引用不在源码图内。

## 跨层深路径绕过（`deep import`）

除上述值依赖跨层方向约束外，门禁还对**值导入与类型导入（`import type` / `export type` / `import(...)`）**统一检查跨层入口边界：只要模块 `from` 导入了另一层 `targetLayer` 的源码文件，目标文件必须是 `targetLayer` 显式声明的入口模块之一，禁止跨层直连私有内部路径：

- `page`：`index.ts`、`internal.ts`
- `data-execution`：`index.ts`、`runtime.ts`、`dqe/index.ts`、`dqe.ts`、`node.ts`
- `ui`：`index.ts`
- `embed`：`index.ts`、`types.ts`
- `metric-canvas`：`index.ts`、`types.ts`
- `application-runtime`：`runtime-config.ts`
- `runtime`：`index.ts`、`internal.ts`
- `widgets`：`index.ts`、`internal.ts`、`internal-skeleton.ts`、`internal-summary.ts`
- `data-gateway`：`index.ts`
- `runtime-ui`：`index.ts`、`types.ts`、`composition.ts`、`inspector.ts`、`browser-drill-return.ts`、`ai-summary/adapters/yunbao-assistant.ts`

同层内部导入（如 `runtime-ui/src/a.ts -> runtime-ui/src/sub/b.ts`）不受此限制；跨层绕过入口记录为 `deep import: <from> -> <to>`，原有层同样锁定在 0 存量。

## 创作核心的迁移期约束

`metriccanvas-authoring/core/` 单列为 `authoring` 层，工作树和基准提交均须检出源码。仅可依赖本层与页面包声明入口，其他产品层不得反向引用。工具可使用 Node 内置模块，浏览器复用的页面包不得依赖这些模块。创作核心的相对 JSON 引用需能在同一快照的核心目录、创作契约目录或数据上下文契约中解析，契约内容继续由专门的契约检查验证。

创作核心可从页面包的仓内入口 `internal-edit.ts` 使用纯编辑操作，避免离线 CLI 启动时加载设计期 Schema 派生。其他层继续沿用原有入口。

仅对创作核心直连页面包私有文件的已有导入按基准提交逐对比较。初次盘点 92 对，以来源文件和解析后目标文件为键。禁止新增、同数换边、把纯类型引用改为运行时导入，已从目标分支移除的边不能重加。其他违规始终阻断，旧层不享有此迁移规则。私有路径清零后可删除独立差集检查。

## 首次盘点与清零收口

在 `e8ce59f70` 首次实测 531 个模块时存在 21 条存量违规边，现已全部清零，门禁永久锁定在 0 违规（`current.size > 0` 即失败）：

- 共享取数 `source-program/session` 与 `source-candidates` 之间的 2 条成环边已消除：核心执行下沉至 `source-program/core.ts` / `read.ts` / `read-ordinary.ts` / `read-combined.ts`，`source-candidates` 仅单向调用 `createCoreSourceProgram`。
- 页面领域层的查询、参数引用与表头参数之间的 7 条成环边已消除：筛选绑定纯函数抽离至叶模块 `packages/page/src/query/query-bindings.ts`，`query.ts` 保持兼容重导出。
- `component-dispatch/ComponentRenderer.svelte` 的 1 条自引用边已消除：改用 Svelte 5 递归 `{#snippet renderComponent(...)}` 渲染嵌套组件。
- 柱图、折线图和共享展示代码直连 `runtime/src/chart-series-state.ts` 产生的 11 条 `widgets -> runtime` 路径边已消除：移除 10 个 `runtime` 单行转发壳及 3 个 `data-gateway` 内部转发壳，统一改为直连 `@metriccanvas/data-execution/runtime` / `@metriccanvas/data-execution/dqe`。

分层依据见 [ADR-0076](../adr/0076-formal-architecture-contract-scope-and-enforcement.md) 和[当前包边界](../adr/topics/domain-modeling-and-package-boundaries.md)。
