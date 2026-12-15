# R10 编码规范（增量检查）

规则集 `r10-v4` 适用于JS、TS、JSX、TSX、Svelte 组件的实例脚本、模块脚本与模板表达式、工程脚本（`tools/`、根目录配置）及测试。门禁只拦截相对基线新增的硬规则命中，存量不批量改写。本地 lint 比较工作树与 HEAD，常规 CI 比较候选与本次变更基线。

## 命令

```sh
# 候选（工作区）相对目标分支合并基点的新增命中；0 通过 / 1 有新增 / 2 输入或解析失败
pnpm coding-standard:check
# 固定提交对比（基线与候选都取提交，可复现）
node tools/scripts/check-coding-standard.mjs --base <基线> --head <候选>
# 存量报告（只统计，退出码 0）；--list 逐条列出
node tools/scripts/check-coding-standard.mjs [--head <提交>] [--list]
```

无效提交、非法 UTF-8（G.PRJ.01）、无法解析的文件、空扫描范围一律退出码 `2`（失败即关闭，不会静默放行）。`--json` 输出机器可读结果。

## 与既有门禁的分工（同一判据只留一个执行入口）

| 判据 | 执行入口 | 说明 |
|---|---|---|
| `no-double-equals`、`no-debugger`、`no-prototype-builtins` | Biome（`pnpm lint`）；本检查补充产品组件、创作源码、JSX、TSX、CTS 等覆盖缺口 | Biome 对测试与脚本同样禁 `debugger`，比本规则更严，保持不变 |
| `no-var`、`single-declarator`、`decimal-zero`、`no-nested-ternary`、`no-with`、`enum-initializer` | 本检查 | 全部范围 |
| 函数复杂度、新增 `any`、依赖边界、样式、测试治理 | 既有 `complexity:check`、`architecture:check` 等 | 不重复实现 |

## 硬规则（新增即失败）

| 规则 | 判据 | 例外 | 反例 | 正例 |
|---|---|---|---|---|
| `no-var` | 禁用 `var` | `declare var` | `var n = 0;` | `let n = 0;` |
| `single-declarator` | 一条声明语句一个变量 | 解构、`for` 初始化 | `const a = 1, b = 2;` | 分成两条 `const` |
| `decimal-zero` | 小数点两侧不省 0 | — | `.5`、`5.` | `0.5`、`5.0` |
| `no-double-equals` | 用 `===` / `!==` | 与 `null` 比较 | `a == b` | `a === b`、`a == null` |
| `no-nested-ternary` | 三元的条件/两个分支不得直接再是三元（穿透括号） | 回调函数体内的独立三元不算嵌套 | `a ? b : c ? d : e` | 提前返回或 `if`、查表 |
| `no-with` | 禁 `with` | — | `with (o) { run(); }` | `o.run();` |
| `no-debugger` | 移除断点 | 非产品 Svelte 组件除外 | `debugger;` | 删除 |
| `enum-initializer` | 枚举成员显式初值 | — | `enum M { A, B }` | `enum M { A = 'a', B = 'b' }` |
| `no-prototype-builtins` | G.OBJ.05 不通过对象直接调用原型判断方法 | 安全借用 | `obj.hasOwnProperty(k)` | `Object.hasOwn(obj, k)` |
| `no-chained-assignment` | G.DCL.04 同一赋值链只报最外层，含变量初始化和复合赋值 | 独立赋值、解构默认值 | `let a = b = 1;` | `b = 1; let a = b;` |
| `new-parentheses` | G.OBJ.01 无参数也写括号 | 无 | `new Date` | `new Date()` |
| `no-string-continuation` | G.TYP.06 普通字符串不使用反斜线跨行 | 模板字面量、转义换行符 | 引号内以反斜线接物理换行 | 拆成两个字面量相加 |
| `enum-literal` | G.ENU.03-TS 显式字符串或数值，允许正负号 | 常量位表达式单列检视 | `enum E { A = obj.id }` | `enum E { A = -1 }` |

## 提示级（列入检视，不改变退出码）

`review-for-in`（G.OBJ.06 核实继承属性过滤及提前退出路径）、`non-null-assertion`（`x!`）、`max-params`（形参 > 5）、`exported-return-type`（直接导出的函数声明缺返回类型）、`max-file-lines`（物理行 > 2000）。新增提示在门禁输出中以计数呈现，`--list` 展开。

| 规则 | 触发条件与复核边界 |
|---|---|
| `implementation-return-type` | G.FUN.01-TS 缺少显式返回类型的内部函数、方法、getter、函数表达式和箭头，含回调。直接导出的函数声明由原规则负责。排除无实现签名、构造器、setter。只定位语法，需核对重载、异步、生成器与上下文类型。 |
| `object-property-lines` | G.FMT.04 超过四个成员的对象字面量存在同一行的相邻项，含展开项。与格式化结果可能冲突，先保留注释并复查二次排版。 |
| `method-chain-line` | G.FMT.05 同一行同一接收链连续第五个方法，含可选链、下标调用。工厂函数和回调内独立调用另计。 |
| `block-depth`、`callback-depth` | G.MET.03–04 在第五层报告。控制语句按条件、循环、switch、try 统计，else-if 同层，跨函数重计。回调按直接传入调用或构造器的实现统计，别名及跨函数传递需复核。 |
| `enum-name`、`review-enum-bits` | G.ENU.01/03-TS 核对枚举成员大写下划线、反向映射、公开取值。仅数值组成的位运算需检视掩码，含引用的计算值由硬规则处理。 |

## 比较口径

- 命中按（规则、语法片段指纹、细节）计数，**同一文件内**与基线抵消：行号偏移、重排、空白/换行/注释变化、格式化器改写（数字与字符串按值归一，decimal-zero 单独保留原始字面量）都不算新增。
- 同数量的**替换**（指纹不同）、**复制出的重复片段**、新增文件中的命中都算新增；修复（命中消失）自动放行。
- 用完整路径清单核实迁移。旧路径消失、新路径此前不存在且全文唯一匹配时，才按次数继承原文件命中。复制、歧义迁移、改名同时编辑均不自动抵扣。未提供原始树时只比较同路径。
- 触碰存量违规所在的整条语句（如改动嵌套三元内部）会使其指纹变化而被计为新增，请顺手改写为合规形式。
- 两棵树用同一版本、同一范围比较。解码直接读取原始字节，保留 BOM，注释内非法字节同样报错。文件按 Git 路径计数，软链接不重复扫描。
- `metriccanvas-authoring/` 下只纳入 `core/`、`contracts/authored/` 与 `test-harness/`。这三处被 Biome 整体排除，R10 直接检查三条共享规则。静态检查不执行评测脚本。
- 声明文件、`pages/`、根 `contracts/`、`tools/fixtures/`、`docs/`、`.agents/`、生成的发布包及内联脚本不在此入口内。它们仍需按来源核对，尤其要查生成源和分发结果。仅凭本命令不能宣称全仓合规。

## Svelte 扫描范围

- 用 Svelte 编译器定位实例脚本、模块脚本和模板中的代码。模板覆盖条件、循环与键、动态属性、指令、回调、局部声明和解构默认值等表达式。任一脚本指定 `lang="ts"` 时，模板也启用 TS 专属规则。
- 每个表达式按原文区间提取一次，交给与脚本相同的 TS 语法树规则。诊断行列从 1 起算，指向原组件。重复书写的相同表达式分别计数。例如 `{#if row == 1}` 命中 `no-double-equals`，`{#if row == null}` 放行。
- 静态文本、普通属性字符串、注释和样式不作为 JS 解析。检查只判断片段语法，模板变量的类型、作用域与运行行为仍需对应的类型检查和行为测试。

## 手检清单（评审时逐项过，不机检）

- [ ] 命名表达意图；布尔变量/参数语义清晰，无取反叠加。
- [ ] 变量声明靠近首次使用，没有无意义的提前声明。
- [ ] 异常语义明确：不吞异常，不向用户界面或日志泄漏敏感信息。
- [ ] 原生 `confirm` / `alert` 等阻塞交互改用平台统一交互（随对应改造验证）。
- [ ] 边界检视：外部输入、协议键、时间与数值边界、空值与空集合。
- [ ] 提示级命中被新增时说明理由（尤其新增非空断言与超长形参）。
- [ ] 版权/署名声明不批量植入。

## 维护

- 改规则：同步 `tools/scripts/check-coding-standard.mjs` 的 `RULES` 及其引用的 `coding-standard-syntax.mjs`（含正反例）与本文，并递增规则集版本；`tools/scripts/check-coding-standard.test.mjs` 会校验每条硬规则的正反例，并用同版本规则复验检查器自身。
- 撤回单条规则：在 `RULES` 中移除或把 `level` 改为 `hint`，无需改动其余门禁。
