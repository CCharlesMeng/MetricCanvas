# R10 编码规范（硬门禁与 Biome 分工）

规则集 `r10-v34` 以 **Biome 2.6.9** 为主力静态门禁，[`tools/scripts/check-coding-standard.mjs`](../../tools/scripts/check-coding-standard.mjs) 仅保留单文件轻量级硬门禁，覆盖 Biome 尚无原生规则的 5 条硬条款以及 Svelte 组件、JSX/TSX、创作源码等覆盖缺口。历史 `v5–v33` 退出码恒为 0 的纯提示模块与独立 `--projects` 检视已收口退役（全量 TypeScript / Svelte 类型检查由 `pnpm check` 承接）。

## 命令

```sh
# 本地与 PR 增量检查（0 通过 / 1 有新增硬命中 / 2 输入、UTF-8 或解析失败）
pnpm verify coding-standard
# 固定提交对比（可复现）
node tools/scripts/check-coding-standard.mjs --base <基线> --head <候选>
# CI full 全量硬规则检查（不抵扣基线）
node tools/scripts/check-coding-standard.mjs --full --head HEAD
# 存量统计（退出码 0，--list 逐条列出）
node tools/scripts/check-coding-standard.mjs [--head <提交>] [--list]
```

无效提交、非法 UTF-8（G.PRJ.01）、无法解析的文件、空扫描范围一律退出码 `2`（失败即关闭）。

## 与既有门禁的分工（同一判据只留一个执行入口）

| 判据 | 执行入口 | 说明 |
|---|---|---|
| `no-var`、`no-double-equals`、`no-nested-ternary`、`no-with`、`no-debugger`、`enum-initializer` | **Biome**（`biome.json`）覆盖 `.ts/.mts/.js/.mjs/.cjs`；本检查仅补 `.svelte`、JSX/TSX、`metriccanvas-authoring/{core,contracts/authored}` | 同一文件零重复报告；Biome 原生规则全部为 `error` |
| `single-declarator`、`no-prototype-builtins`（G.OBJ.05） | **Biome** 覆盖普通声明与直接调用；本检查补 `export` 多变量声明、TS 类型断言包装与 `.svelte` 等缺口 | 覆盖 `export const a = 1, b = 2;` 与 `(obj.hasOwnProperty as Fn)(k)` 等 Biome 漏报形态 |
| `decimal-zero`、`no-chained-assignment`、`new-parentheses`、`no-string-continuation`、`enum-literal` | **本检查**（全范围） | Biome 尚无对应原生规则 |
| 圈复杂度、新增 `any`、依赖边界、测试治理、全量类型检查 | `complexity:check`、`floor:check`、`architecture:check`、`test:governance:check`、`pnpm check` | 不重复实现 |

## 13 条硬规则（新增 / 全量即失败）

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

## Git 增量比较与 Svelte 范围

- 命中按（规则、token 序列指纹、细节）在**同一文件内**与基线抵消：行号偏移、重排、空白/换行/注释变化、格式化器改写不计新增；替换、复制、新增文件计新增；仅当旧路径消失、新路径原不存在且全文唯一匹配时继承抵扣。
- Svelte 使用编译器提取 `<script module>`、`<script>` 与模板表达式（条件、循环、键、动态属性、指令、回调、`@const`、解构默认值），保留原文件 1-based 行列与 BOM 偏移；静态文本、注释和 `<style>` 不作为 JS 解析。

## 手检清单（评审时逐项核实）

- [ ] 命名表达意图；布尔变量/参数语义清晰，无取反叠加。
- [ ] 变量声明靠近首次使用，无冗余提前声明。
- [ ] 异常语义明确：不吞异常，不向界面或日志泄漏敏感信息。
- [ ] 边界检视：外部输入、协议键、时间与数值边界、空值与空集合。
- [ ] 原生 `confirm` / `alert` 等阻塞交互改用平台统一交互。

## 维护

- 增删硬规则时同步更新 [`tools/scripts/check-coding-standard.mjs`](../../tools/scripts/check-coding-standard.mjs)（`RULES` 与 `RULESET_VERSION`）、[`tools/scripts/check-coding-standard.test.mjs`](../../tools/scripts/check-coding-standard.test.mjs)、[`biome.json`](../../biome.json)（若 Biome 原生支持）及本文。
