# R10 编码规范（硬门禁与 Biome 分工）

规则集 `r10-v35` 以 **Biome 2.6.9**（Lint + 变更文件 Formatter）为主力静态门禁，[`tools/scripts/check-coding-standard.mjs`](../../tools/scripts/check-coding-standard.mjs) 负责 Biome 尚无原生规则的高频条款以及 Svelte 组件、JSX/TSX 覆盖缺口。全仓已将 `metriccanvas-authoring/core/**` 与 `metriccanvas-authoring/contracts/authored/**` 纳入 Biome 扫描。

## 命令

```sh
# 本地 30 秒快检（已包含 Biome Lint、变更文件 Format 校验与 R10 增量硬门禁）
pnpm verify:fast
# 仅跑 Biome 变更文件格式检查 / 自动格式化
pnpm verify format
pnpm lint:fix
# 本地与 PR 增量检查（0 通过 / 1 有新增硬命中 / 2 输入、UTF-8 或解析失败）
pnpm verify coding-standard
# 固定提交对比（可复现）
node tools/scripts/check-coding-standard.mjs --base <基线> --head <候选>
# CI full 全量硬规则检查（不抵扣基线；incrementalOnly 规则不阻断历史老测试存量）
node tools/scripts/check-coding-standard.mjs --full --head HEAD
# 存量统计（退出码 0，--list 逐条列出）
node tools/scripts/check-coding-standard.mjs [--head <提交>] [--list]
```

无效提交、非法 UTF-8（G.PRJ.01）、无法解析的文件、空扫描范围一律退出码 `2`（失败即关闭）。

## 与既有门禁的分工（同一判据只留一个执行入口）

| 判据 | 执行入口 | 说明 |
|---|---|---|
| `no-var`、`no-double-equals`、`no-nested-ternary`、`no-with`、`no-debugger`、`enum-initializer`、`control-braces`（G.FMT.09） | **Biome**（`biome.json`）覆盖全部 `.ts/.mts/.js/.mjs/.cjs`（含 `metriccanvas-authoring/{core,contracts/authored}`）；本检查仅补 `.svelte`、JSX/TSX 缺口 | 同一文件零重复报告；Biome 原生规则全部为 `error` |
| `single-declarator`、`no-prototype-builtins`（G.OBJ.05） | **Biome** 覆盖普通声明与直接调用；本检查补 `export` 多变量声明、TS 类型断言包装与 `.svelte` 缺口 | 覆盖 `export const a = 1, b = 2;` 与 `(obj.hasOwnProperty as Fn)(k)` 等 Biome 漏报形态 |
| `useTemplate`（G.TYP.05）、`noNonNullAssertion`、`useConsistentMethodSignatures`（G.FUN.02-TS）、`useConsistentTypeDefinitions`（G.TYP.04-TS）、`useNamedCaptureGroup`（G.EXP.06）、`noExcessiveNestedCallbacks`（G.MET.04，≤ 4）、非测试 `noExcessiveLinesPerFunction`（G.MET.01，≤ 100） | **Biome**（`biome.json` 全量 `error`） | 直接复用 Biome 原生规则，无需重复实现 |
| 显式分号（G.FMT.12）、逗号后空格（G.FMT.08）、二元操作符行尾断行（G.FMT.03） | **Biome Formatter**（`pnpm verify format`，已纳入 `pnpm verify:fast` 与 PR CI 增量校验） | 提交前执行 `pnpm exec biome format --write <变更文件>` 自动收敛 |
| `decimal-zero`、`no-chained-assignment`、`new-parentheses`、`no-string-continuation`、`enum-literal`、`if-condition-expressions`（G.EXP.07）、`else-if-require-else`、`no-undefined-optional`（G.TYP.06-TS）、`unnecessary-property-quote`（G.OBJ.02）、`detached-comment`（G.CMT.01） | **本检查**（全范围全量硬阻断） | Biome 2.6 尚无等价原生规则 |
| `max-function-lines`（G.MET.01，全范围含测试与多行函数签名，≤ 100 行） | **本检查**（`incrementalOnly: true`，`--base` 增量硬阻断） | 精准覆盖测试 `it`/`describe` 与含多行签名的超长函数，拦截一切新增或恶化，不误伤无关历史测试 |
| 圈复杂度、新增 `any`、依赖边界、测试治理、全量类型检查 | `complexity`、`floor`、`architecture`、`test-governance`、`pnpm check` | 不重复实现 |

## 20 条硬规则（新增 / 全量即失败）

| 规则 | 判据 | 例外 | 反例 | 正例 |
|---|---|---|---|---|
| `no-var` | 禁用 `var` | `declare var` | `var n = 0;` | `let n = 0;` |
| `single-declarator` | 一条声明语句一个变量 | 解构、`for` 初始化 | `const a = 1, b = 2;` | 分成两条 `const` |
| `decimal-zero` | 小数点两侧不省 0 | — | `.5`、`5.` | `0.5`、`5.0` |
| `no-double-equals` | 用 `===` / `!==` | 与 `null` 比较 | `a == b` | `a === b`、`a == null` |
| `no-nested-ternary` | 三元条件/分支不得直接再是三元（穿透括号） | 回调函数体内的独立三元 | `a ? b : c ? d : e` | 提前返回、`if` 或查表 |
| `no-with` | 禁 `with` | — | `with (o) { run(); }` | `o.run();` |
| `no-debugger` | 移除断点 | 非产品 Svelte 组件豁免 | `debugger;` | 删除 |
| `enum-initializer` | 枚举成员显式初值 | — | `enum M { A, B }` | `enum M { A = 'a', B = 'b' }` |
| `no-prototype-builtins` | G.OBJ.05 不直接通过对象调用原型判断方法 | `Object.hasOwn` / 安全借用 | `obj.hasOwnProperty(k)` | `Object.hasOwn(obj, k)` |
| `no-chained-assignment` | G.DCL.04 拆开连续赋值（含变量初始化与复合赋值） | 独立赋值、解构默认值 | `let a = b = 1;` | `b = 1; let a = b;` |
| `new-parentheses` | G.OBJ.01 无参构造调用须带括号 | 无 | `new Date` | `new Date()` |
| `no-string-continuation` | G.TYP.06 普通字符串不用反斜线跨行 | 模板字面量、转义换行 | 引号内反斜线接换行 | 拆成字面量拼接 |
| `enum-literal` | G.ENU.03-TS 枚举初值须为显式字面量（允许正负号） | 常量位掩码表达式 | `enum E { A = obj.id }` | `enum E { A = -1 }` |
| `control-braces` | G.FMT.09 `if`/`for`/`while`/`do` 语句体须加 `{}` | `else if` 链 | `if (ok) run();` | `if (ok) { run(); }` |
| `if-condition-expressions` | G.EXP.07 `if` 条件中由 `&&`/`\|\|` 连接的子表达式 ≤ 3 个 | — | `if (a && b && c && d)` | 提取具名布尔变量或拆分支 |
| `else-if-require-else` | `else if` 分支链末尾须包含 `else` 分支 | 优先提前返回消除链 | `if (a) {} else if (b) {}` | 改早返回或末尾补 `else {}` |
| `no-undefined-optional` | G.TYP.06-TS 参数/成员不直接写 `T \| undefined` | — | `fn(a: string \| undefined)` | `fn(a?: string)` 或选项对象 |
| `unnecessary-property-quote` | G.OBJ.02 对象数字属性键不加多余引号 | 前导零键（`'01'`）与非数字键 | `{ '1': '1 列' }` | `{ 1: '1 列' }` |
| `detached-comment` | G.CMT.01 注释块与紧随代码之间不留空行 | 文件头、指令注释、`// ----` 分区线 | `// 说明\n\nconst b = 2;` | `// 说明\nconst b = 2;` |
| `max-function-lines` | G.MET.01 函数/测试块（含签名）≤ 100 行 | 增量硬阻断，不拦历史测试存量 | 130 行单 `it` 或大函数 | 拆独立 `it` 或提取辅助函数 |

## Git 增量比较与 Svelte 范围

- 命中按（规则、token 序列指纹、细节）在**同一文件内**与基线抵消：行号偏移、重排、空白/换行/注释变化、格式化器改写不计新增；替换、复制、新增文件计新增；仅当旧路径消失、新路径原不存在且全文唯一匹配时继承抵扣。
- Svelte 使用编译器提取 `<script module>`、`<script>` 与模板表达式（条件、循环、键、动态属性、指令、回调、`@const`、解构默认值），保留原文件 1-based 行列与 BOM 偏移；静态文本、注释和 `<style>` 不作为 JS 解析。

## 手检清单（评审与跨仓同步时核实）

- [ ] 命名表达意图；布尔变量/参数语义清晰，无取反叠加。
- [ ] 可空回退优先使用 `??`；确需对空串 `""` 或 `0` 回退时改显式判空，避免触发 `prefer-nullish-coalescing`。
- [ ] 说明注释使用自然语言，避免写成 `// fnName(arg)` 伪代码形态，以免被外部扫描误判为无效代码注释。
- [ ] 异常语义明确：不吞异常，不向界面或日志泄漏敏感信息。
- [ ] 边界检视：外部输入、协议键、时间与数值边界、空值与空集合。
- [ ] 原生 `confirm` / `alert` 等阻塞交互改用平台统一交互。
- [ ] 内网/私有叠加分支合入前同样执行本仓 `pnpm verify:fast`（复用同一 `biome.json` 与 `check-coding-standard.mjs`）。

## 维护

- 增删硬规则时同步更新 [`tools/scripts/check-coding-standard.mjs`](../../tools/scripts/check-coding-standard.mjs)（`RULES` 与 `RULESET_VERSION`）、[`tools/scripts/check-coding-standard.test.mjs`](../../tools/scripts/check-coding-standard.test.mjs)、[`biome.json`](../../biome.json)（若 Biome 原生支持）及本文。
