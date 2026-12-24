# 活文档与代码一致性规范

本规范防止“代码演进后文档漂移”和“跨文档重复抄录”，所有核心不变式由 `pnpm verify:fast`（`hygiene:check` + `docs:check`）机械守门。

## 1. 文档唯一真源（SSOT）与根目录白名单

根目录仅允许存在固定白名单内的顶层锚点与工程配置，新增专题、术语表或本机锁文件不得散落根目录（由 [check-repo-hygiene.mjs](../../tools/scripts/check-repo-hygiene.mjs) 机械拦截）：

| 根路径文档 | 唯一职责 | 禁止承载 |
|---|---|---|
| [README.md](../../README.md) | 项目总入口、快速启动与常用命令 | 长篇协议细节或重复规则正文 |
| [ARCHITECTURE.md](../../ARCHITECTURE.md) | 包拓扑、强制边界、改动落点决策树与按包验证矩阵 | 具体编码细则（指针到 `docs/agents/`） |
| [CONTEXT.md](../../CONTEXT.md) | 领域术语唯一真源 | 架构教程或开发流水账 |
| [AGENTS.md](../../AGENTS.md) | 六阶段研发治理路由表与核心硬红线 | 与 `docs/agents/` 重复的大段说明 |
| [PAGE-METADATA.md](../../PAGE-METADATA.md) | 页面协议总索引与专题入口 | 与 `docs/page-metadata/` 双轨维护的重复字段表 |

其余正式文档统一归位 `docs/`（如产品目标见 [docs/product-vision.md](../product-vision.md)，页面参数见 [docs/page-parameters.md](../page-parameters.md)）；业务页面多语言术语表归位 `contracts/i18n/glossary.json`。

## 2. `pnpm verify docs` 机械一致性门禁

[check-docs-consistency.mjs](../../tools/scripts/check-docs-consistency.mjs) 与 [check-docs-links.mjs](../../tools/scripts/check-docs-links.mjs) 在每次 `pnpm verify:fast` 与 CI 中自动扫描全部现行文档（含根锚点、`docs/`、`docs/agents/`、`docs/page-metadata/`、以及 `packages/` 与 `apps/` 内的 `README.md`）：

1. **术语漂移**：按 `CONTEXT.md` 的 `_Avoid_` 动态拦截旧称与旧应用名。
2. **协议版本漂移**：按 `packages/page/src/version-bounds.ts` 拦截过期的“当前作者版本”硬编码。
3. **相对链接存活**：拦截活跃文档中的断裂相对 Markdown 链接（自动识别物化镜像目录，支持未物化基线直接校验）。
4. **源码路径存活**：拦截活跃文档与包内 `src/**/README.md` 中指向已删除/改名文件的反引号路径（改名或删除源码未同步对应 README 即报红）。
5. **命令一致性**：拦截 `README.md`、`ARCHITECTURE.md`、`AGENTS.md`、`docs/onboarding.md` 与 `docs/agents/*.md` 中引用不存在的 `pnpm <script>` 命令。

## 3. 源码树过程件禁令（`pnpm verify hygiene`）

除 `docs/evidence/`（仅允许 `README.md`）与单文件 `≤ 1,000,000` 字节限制外，`hygiene:check` 同时拦截：

- **根路径白名单外条目**（`forbidden-root-entry`）：防止临时脚本、本机锁文件或业务配置污染仓库根路径。
- **源码树过程件**（`forbidden-src-artifact`）：禁止在 `apps/*/src/` 或 `packages/**/src/` 下跟踪 `evidence/` 目录及过程审查/复杂度/浏览器验证产物（如 `verification.md`、`complexity.json`、`*-complexity-before/after.json`、`*-browser.json`）。

## 4. 贴身模块 `README.md` 与目录内聚原则

- **什么时候必须同步活文档**：凡移动、重命名、拆分模块入口文件，或调整核心状态机/数据流时，必须在同一提交中更新同目录贴身 `README.md`（限 1 页以内，写清：入口文件、核心数据/状态流、关键不变量、测试与试验场入口）及受影响的架构文档。
- **目录内聚与反微碎**：新增可执行文件应放入对应语义子域目录，避免向已有大量文件的包根持续平铺裸文件；禁止为追求行数上限拆出无独立业务语义的 1–15 行微碎文件或单行转发壳。
