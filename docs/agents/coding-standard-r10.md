# R10 编码规范（增量与全量检查）

规则集 `r10-v33` 适用于 JS、TS、JSX、TSX、Svelte 组件的实例脚本、模块脚本与模板表达式、工程脚本（`tools/`、根目录配置）及测试。本地 lint 比较工作树与 HEAD，常规 CI 比较候选与本次变更基线，两者只拦截新增的硬规则命中。CI full 的 types 作业使用固定提交执行全量硬规则检查，不抵扣基线。提示仅供检视。

## 命令

```sh
# 候选（工作区）相对目标分支合并基点的新增命中；0 通过 / 1 有新增 / 2 输入或解析失败
pnpm coding-standard:check
# 固定提交对比（基线与候选都取提交，可复现）
node tools/scripts/check-coding-standard.mjs --base <基线> --head <候选>
# 全量硬规则检查。无硬命中退出 0，有硬命中退出 1，输入或解析错误退出 2
node tools/scripts/check-coding-standard.mjs --full --head HEAD
# 存量报告（只统计，退出码 0）。--list 逐条列出
node tools/scripts/check-coding-standard.mjs [--head <提交>] [--list]
# 仅列三项静态清单（可用 --head 固定提交）
node tools/scripts/check-coding-standard.mjs --inventory --json
# 当前工作树的独立项目检视，一次一个配置，含未决时退出 2
pnpm --filter playground exec svelte-kit sync
node tools/scripts/check-coding-standard.mjs --projects
node tools/scripts/check-coding-standard.mjs --project packages/page/tsconfig.json --json
```

`--full` 与 `--inventory`、`--base`、`--project` 互斥。单树报告不带 `--full` 时保留原统计行为。无效提交、非法 UTF-8（G.PRJ.01）、无法解析的文件、空扫描范围一律退出码 `2`（失败即关闭，不会静默放行）。`--json` 输出机器可读结果。

## 与既有门禁的分工（同一判据只留一个执行入口）

| 判据 | 执行入口 | 说明 |
|---|---|---|
| `no-double-equals`、`no-debugger`、`no-prototype-builtins` | Biome（`pnpm lint`）；本检查补充产品组件、创作源码、JSX、TSX、CTS 等覆盖缺口 | Biome 对测试与脚本同样禁 `debugger`，比本规则更严，保持不变 |
| `style.useBlockStatements`（G.FMT.09）、`style.noNestedTernary`（G.EXP.03）、`style.useNamedCaptureGroup`（G.EXP.06） | Biome（`pnpm lint`）对 JS/TS 全量阻断；本检查保留 Svelte、创作源码等覆盖缺口 | 与远端 CodeArts 整文件扫描对齐，避免本地 `pnpm lint` 漏报 |
| `no-var`、`single-declarator`、`decimal-zero`、`no-with`、`enum-initializer` | 本检查 | 全部范围 |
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
| `no-debugger` | 移除断点 | 非产品 Svelte 组件仅提示 | `debugger;` | 删除 |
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

## v5 补充检视

下表的项目仅提示，命中后要核实例外。检查器不改写文件。格式化以 Biome 配置为准，操作符断行、尾逗号、引号和类型分隔符可能与格式化器行为冲突。批改前先实测连续两次格式化和 lint。

| 条款 | 检视内容与边界 |
|---|---|
| G.PRJ.02–03 | `directory-size` 按 Git 路径统计直属文件和不同子目录，超过 50 项提示，含未扫描后缀，工作树还含未忽略的新文件。目录使用尾随斜线及 1 行 1 列作定位。相同目录只有超限后继续增加才会重复提示，减少时仍保留存量计数。核实生成归属再决定是否拆分。`max-file-lines` 保留 2000 行边界，末尾换行不额外计一行。 |
| G.MET.01、06 | `function-lines` 从函数头到末尾，扣除内层实现单独占用的行，超过 100 行提示。`function-code-lines` 统计函数体中不同的执行语句起始行，排除空语句、块、接口、类型别名和内层实现，超过 50 行提示。这是业务有效行的估计，需人工复核多行表达式和框架代码。`default-parameter-order` 提示默认值之后仍有必传形参，不将剩余参数当必传。 |
| G.CMT.02–03、G.CMT.01–02-TS、G.OTH.03 | `comment-space`、`review-todo` 和 `review-code-comment` 检查普通注释正文间隔、待办标记、疑似声明与返回语句。示例、文档和交付范围另审。`directive-reason` 提示四类 TS 指令同一行无理由文本，`review-ts-ignore` 补 Biome 未覆盖文件。已有消音禁令继续生效。 |
| G.FMT.01–03、06–07 | `indentation` 提示代码行首制表符或奇数空格，不计算完整缩进层级。`line-width` 按原文件物理行的 Unicode 码点计数，超过 160 才提示，排版目标仍为 100。`operator-break` 只查二元操作符前换行。`joined-clause` 检查 else、catch 与前块同行，保留中间注释。`blank-lines` 及 `block-padding` 检查超过两行的连续留白、语句块和类型体首尾纯空白。 |
| G.FMT.08–12 | `keyword-space`、`operator-space`、`initializer-space`、`separator-space`、`parenthesis-space` 分查控制关键字、二元与三元运算、初始化、列表逗号和同行括号。其他间距与项目补充见 v23。单目、可选链、泛型和复杂对齐需另核。`control-braces`、`opening-brace` 检查条件及循环块和左括号换行，保留 else-if 链。`trailing-comma` 检查多行收尾的对象、数组、实参、形参、具名导入导出和元组，排除剩余形参、解构剩余项和元组尾部剩余类型。`explicit-semicolon` 检查可终止的语句，不能识别所有跨行调用意图。 |
| G.TYP.04、G.OBJ.02–03 | `single-quotes` 提示普通双引号字符串，保留内含单引号和 JSX 属性。`property-quotes`、`property-shorthand` 提示对象标识符键及同名简写，排除解构赋值、计算键与改变原型语义的简写。 |
| G.EXP.04–06 | `logical-grouping` 只查逻辑与、或直接混用。`regex-space`、`regex-capture` 检查正则字面量的连续空格和未命名捕获，后者附数字引用候选数。排除转义、字符类和 v 标志，构造器及外部替换引用需另审。 |
| G.TYP.02–03、05-TS | `member-order` 按签名、字段、构造、取值、设值、方法提示顺序变化，保留重载并检查初始化依赖。`type-separator` 检查接口和类型字面量成员分号，单行末项建议省略，多行补齐。`complex-array` 提示联合、交叉、函数及对象字面量元素的数组，保留只读语义。 |

`scan(tree, paths)` 和 CLI 默认含上表提示。直接调用 `analyze(file, text)` 保留既有单文件语法结果，传 `{ review: true }` 同时返回本表单文件提示。传入完整 Git 路径清单才能计算未扫描文件及子目录。新增检视项按所在行去首尾空白的摘要和细节逐次抵扣，移动行号不影响结果，改写同行内容可能触发复核。既有硬规则及提示继续用下列语法指纹。

## v6 项目检视

`--projects` 独立使用。CI full 在检出提交上先生成页面试验场声明，再逐份检视 Git 跟踪的项目配置。根目录的 tsconfig.base.json 只提供继承配置。涉及临时输入的项目复用实际打包步骤准备并清理输入，不发布产物。请与同一工作树中的打包操作错开。任一项目无法完成检视都会中止本次检查。

`--project` 使用当前工作树的 TypeScript、配置继承、路径映射、模块解析和依赖声明。为发现只执行副作用的缺失导入，额外开启 `noUncheckedSideEffectImports`。只读预检，不写构建结果。该模式与 Git 参数互斥，独立于默认增量门禁。要跨提交比对，需在各版本对应的工作树准备依赖及生成声明，用同版规则逐个项目执行。不能用候选依赖替代基线。保留项目名和版本，按路径、行列、规则、细节和片段摘要核实前后集合，移动位置须另行复核。

| 状态 | 输出与处理 |
|---|---|
| `checked-ts`，退出 0 | 已对该配置的 TS、启用类型检查的 JS 和可编译的 Svelte 根文件执行下表检视。只计入 `roots`，声明文件、JSON 根及已核验的生成声明仅列入 `context`。间接依赖参与解析，不单独列出提示。 |
| `partial-ts`，退出 2 | 未开启 JS 检查的 JS 组件或下述可隔离来源逐个记为 `unresolved`。只检视剩余可证独立的根文件。组件仍需专用类型检查。 |
| `unresolved`，退出 2 | 配置、依赖、编译诊断、关闭检查的源文件、项目引用或空项目等阻断本次分析。保留原因代码和可用位置，空结果无合规含义。 |

`--list` 逐条输出位置与检视说明，`--json` 提供完整结果。以下只报告观察到的绑定、类型和语法事实，均为 `hint`。既有语法检视仍执行，返回类型提示与项目分类有重叠，不能相加。项目继承的 `skipLibCheck`、环境声明、局部诊断抑制与动态调用仍可能隐藏问题。

| 条款 | 可验证事实与复核边界 |
|---|---|
| G.DCL.01、07、G.MET.09 | `prefer-const` 仅检查语句中单项且有初值的 let，按符号汇总各根文件中的静态写入，计入闭包、解构赋值及自增减，排除循环头。属性写入不算重绑。解构任一项有写入时保留整组。动态写入、导出语义和类型收窄另审。`binding-shadow` 查变量和形参遮蔽外层源码值，排除纯类型与声明文件。`parameter-write` 定位形参绑定的写入。 |
| G.DCL.05–06 | `undefined-initializer` 定位直接以全局 undefined 初始化的声明，注明显式类型或推断。局部同名值排除。`builtin-construction` 依据标准库构造器类型查包装构造和空数组、空对象，保留指定长度的数组。装箱、构造器替换与必要初值仍需检视。 |
| G.TYP.01、04、06-TS | `wrapper-type`、`broad-type` 解析标准库包装类型、Function、Object 和空对象类型及其别名。排除直接交叉和泛型约束中的空对象。`interface-candidate` 标出非空对象字面量类型别名，需核实索引和声明合并。`optional-undefined` 在严格空值检查下识别含 undefined 联合的可选声明，区分直接写法、类型引用和派生结果。开启 `exactOptionalPropertyTypes` 时保留成员的显式 undefined。 |
| G.FUN.01–02-TS | `returns` 只对 TS 实现统计，排除构造器、setter 和无实现签名。`explicit` 指实现自身带返回注解。`overload` 是无注解的重载实现。`contextual` 表示箭头、函数表达式或对象方法有可调用的上下文类型，未必约束实际返回值。其余归 `inferred`。后三类沿用两种返回类型提示，并保留分类。异步、生成器、继承、上下文约束是否足够需单独复核。`method-signature` 仅定位方法签名，改为函数属性前核对变型和重载。 |
| G.CLS.01-TS | `return-this` 只标出类实例方法体内唯一语句直接返回自身，且未显式标注 this 的位置。继承、混合返回路径、别名与异步包装仍需复核。 |

## v7 命名、注释和模块检视

这批检视沿用既有 Git 和项目入口，全部为提示。只在原有源码范围内取样。绑定名能提示拼写形态，不能证明语义好坏。不自动改名、调整初始化顺序或删除运行时导入。

| 入口与条款 | 位置与例外 |
|---|---|
| Git · G.NAM.01–03 | `class-name`、`function-name`、`binding-name` 检视类、函数声明、类方法、函数变量、形参和变量绑定。按 ASCII 驼峰形态筛选，前导下划线、框架绑定、原样解构键、大写常量和可能的构造器别名保留。JSX 与 TSX 大写组件保留。同一脚本中直接 new 的同名函数按构造器检视，跨作用域同名或间接构造需人工核实。 |
| Git · G.NAM.05–06 | `reserved-key` 只检查未标注变量直接初始化对象的普通键，依 TypeScript 的保留字区间判断。嵌套数据、显式类型及计算键保留，外部契约不应机械改写。`number-name` 只标明英文 ZERO 到 NINE 与单个数字初值相同的 const，其他常量含义需复核。 |
| Git · G.NAM.07 | `file-name` 检视短横线小写的普通文件名和大驼峰组件，保留以加号、下划线或点开头的框架及特殊文件。`path-case` 列出仅大小写不同的源码路径。`import-case` 只在同次扫描的源码树内比较相对静态导入、转出和字符串动态导入，含常规扩展名、目录 index、.js 指向 TS 和 v23 的同模块种类扩展名映射。仅大小写无关匹配唯一时提示。别名、外部依赖、组件虚拟路径和自定义解析器未覆盖。 |
| Git · G.CMT.01 | `trailing-comment` 定位有正文的行尾双斜线注释，排除部分常见指令。`detached-doc` 提示文档注释与后续顶层语句间的空行，保留首个语句之前的文件头。字符串、模板正文和正则不作注释。说明对象、分区及必要性仍需检视。 |
| Git · P.10、G.MDL.02-TS | `import-group` 对相邻导入按内置、外部、内部的顺序检视。相对路径、@metriccanvas 与 $lib 归内部，纯类型和副作用导入分隔各组。其他别名手检。`namespace-declaration` 标出顶层命名空间，保留显式环境声明及字符串模块扩展。 |
| 项目 · G.NAM.04、G.MOD.01 | `negative-boolean-name` 只在布尔绑定带常见英文否定前缀时提示，否定是否必要需阅读条件。`mutable-export` 查顶层直接可变声明、具名转出以及可追溯到原声明的星号转出。星号位置附带可变项数。默认导出快照、类型转出、对象内容变化不等同于导出绑定重写。 |
| 项目 · G.MDL.01-TS | `type-only-import` 按真实绑定跟踪类型引用与运行时引用，排除本已声明为类型、未使用、混合用途及启用装饰器元数据的项目。调整前核实模块副作用、重新导出及打包行为。 |
| 项目 · P.09 | `undeclared-dependency` 检视工作树内最近的 package.json，核对静态导入、转出、字符串动态导入和环境 require 的首个字符串实参与四类依赖声明。保留内置模块、显式路径映射和自身包。测试文件沿用根清单的开发依赖，其余代码仍核所属包。自定义别名、动态计算和依赖类别是否正确需另查。 |

## v8 表达式和类型检视

这批提示描述直接语法或编译器可定位的类型事实。业务精度、输入合法性、遍历快照、空值和假值语义仍需验证。源码清单、增量阻断面和未决状态保持原口径。

| 入口与条款 | 位置与例外 |
|---|---|
| Git · G.EXP.01、G.TYP.02–03 | `literal-first` 定位左侧为字面量、右侧为其他表达式的直接比较。`self-comparison` 限同名标识符，排除属性和函数调用。`nan-comparison` 检查直接 NaN 和 Number.NaN，片段中有相应局部绑定时保守略过。跨组件区块、全局替换和别名另查。`float-equality` 仅标出非整数数字字面量和直接除法参与相等比较，未跟踪中间结果。 |
| Git · G.TYP.05、11–12、G.AST.03-TS | `string-concat` 定位直接拼接字符串字面量与动态值的首个加法。`array-copy-loop` 仅定位同步 for-of 中唯一一条原绑定 push 语句，`spread-iteration` 提示只展开一次即遍历的临时数组。遍历者可能有意使用快照。`optional-access` 只提示相同标识符判真后直接读取属性，保留 getter 和假值差异。 |
| 项目 · G.TYP.07、14–15、G.OBJ.04 | `array-extra-key` 检查直接继承数组的类型声明中的额外属性访问。`mixed-addition` 检视字符串与数字直接相加。`numeric-conversion` 仅定位标准库的 Number、parseInt、parseFloat 转换入口，未证明后续路径缺少 NaN 判断。`static-property-key` 检查可作为标识符且有真实成员声明的字符串下标，不建议修改仅由索引签名提供的键。 |
| 项目 · G.OTH.01-TS、G.AST.02-TS、P.23 | `truthiness` 只检查 if、条件表达式及循环的直接判断，未知类型和未约束参数不判。`nullable-or` 标出逻辑或左边含空值的联合，先核实 0、空串与 false。`derived-utility-type` 仅定位直接以标准 Pick、Omit、Exclude、Extract 派生的别名，结构责任人工复核。 |

## v9 项目未决分流

保留原有未决代码和退出码 2。五个构建配置会引用打包期间创建、结束后清理的 `.svelte-kit/package-input`，此类 TS18003 附加 `temporary-build-input`。它们没有可用输入，不能当作编译通过，也不为检查器另造副本。

仅在既有生成清单中的文件禁用检查时标记 `generated-source`。TS2307 必须指向已列入配置、实际存在且静态相对导入或转出的组件，才标记 `component-import`。记录该来源及依赖它的根文件到 `excludedRoots`。依赖按 TypeScript 已解析模块反向追溯，包含类型导入、动态导入与循环。其余根需用同一配置重新构建 Program，确认不再载入排除项且无错误，才能报告 `partial-ts`。遇其他错误、全局脚本、模块增强、引用重新引入排除文件或没有剩余根时保持 `unresolved`，不生成提示。

`--list` 列出排除根，`--json` 同时保留逐项原因。组件应在对应包内使用 `svelte-check --tsconfig ./tsconfig.json` 复验。通过该命令只说明对应组件环境可通过其类型检查，不能据此将 R10 未决改为已检。

## v10 异常处理与函数检视

这些候选仅提示。控制跳转、显式返回和拒绝原因有具体位置，恢复策略、异常契约、可达性与有意的副作用需要结合调用方复核。

| 入口与条款 | 位置与例外 |
|---|---|
| Git · G.ERR.01、03 | `empty-catch` 只查空白捕获块，块内有注释时保留。`literal-throw` 检查直接抛出的基础类型字面量。`finally-exit` 定位离开 finally 的 return、throw、break 和 continue，保留内层函数、局部循环、switch、标签与内部可捕获的 throw。动态抛出和被调用方另查。 |
| Git · G.MET.07、12 | `mixed-return` 在同一函数首次出现显式有值与无值返回并存时提示。隐式结束、不可达路径和生成器另查。`this-alias` 定位直接保存 this 的命名变量，改写前核实回调与动态接收者。 |
| 项目 · G.ERR.02、G.MET.08 | `primitive-rejection` 限标准 Promise 构造类型的直接 reject 调用，首参类型及每个联合成员均为基础类型。未知类型、跨环境错误、异步抛出与间接拒绝另审。`function-constructor` 识别标准 Function 构造类型的调用和 new，含保留该类型的别名，来源与特殊用途需核实。 |
| 项目 · G.MET.10–11 | `implicit-arguments` 按编译器的隐式 arguments 符号定位。`parameter-reads` 只提示同一块内相邻的两个单常量声明直接读取同一形参的不同成员，保留可选链、计算键和中间有语句的情况，核实取值器和读取顺序。 |

## v11 全局调用、对象和装饰器检视

此批仅在项目入口提示。标准库调用检查声明和接收者来源，追溯直接 const 别名，保留仅有相同签名的形参、局部同名函数和模拟对象。解构、可变别名、计算方法名和运行时替换需另查。

| 条款 | 位置与例外 |
|---|---|
| G.AOD.01–02、04 | `global-eval` 标出标准 eval，`timer-string` 限标准 setTimeout、setInterval 的确定字符串参数，`native-dialog` 标出标准 alert、confirm 和 prompt。动态参数、回调、授权及替代交互另审。 |
| G.AOD.03 | `product-console` 查分为产品的来源中的标准控制台调用，保留独立工具和测试。目录分类不等同于实际分发范围，尤其需核实包内脚本、开发分支、诊断必要性和输出边界。 |
| G.OBJ.07、P.07 | `builtin-prototype-write` 定位标准构造器原型上的直接成员写入、删除和作为首参的 Object.assign、defineProperty、defineProperties、setPrototypeOf。`prototype-inheritance` 限用 Object.create 接收原型并赋给另一 prototype 的写法。兼容层、动态属性定义和其他继承方式另查。 |
| G.SCO.01、G.DEC.01-TS | `script-binding` 只查非模块脚本的顶层值声明，略过显式环境声明。全局对象属性写入与公开桥接另审。`decorator-use` 定位装饰器并记录编译器模式。来源、框架必要性和元数据依赖另审。 |

## v12 数组遍历与对象键检视

仅在项目入口提示。数组按编译器确认的数组类型和绑定符号检查，直接 const 到 const 的别名可追溯。不同符号仍可能共享同一数组，保留稀疏数组、求值顺序和跨函数行为的复核。

| 条款 | 位置与例外 |
|---|---|
| G.TYP.08、09 | `array-map-loop` 限同步 for-of 中单条 push，操作数为循环变量与数字字面量的非赋值二元表达式，直接原值复制沿用 Git 规则。`iteration-resize` 检查 for-of 及部分同步数组回调内对同一数组的 length 写入与 push、pop、shift、unshift、splice 调用。嵌套函数、异步回调、跨函数改写和可重绑别名另查。 |
| G.TYP.10 | `array-index-pair` 检查相邻单常量声明中同一数组的连续固定下标读取。可选链、动态下标和有其他语句间隔的读取不提示。数组可能有自定义迭代器。 |
| G.TYP.13、P.08 | `dictionary-index` 限初值为普通对象且有字符串索引签名的 const，标出不确定具体值的字符串标识符下标读写。`incremental-property` 标出对象初值之后紧邻赋值语句写入的新成员。只看空对象或键均为标识符的普通属性赋值，保留展开、显式原型和动态初值。核实自有键约束、赋值顺序与序列化边界。 |

## v13 类型传播与引用检视

本批仅在项目入口提示。显式宽泛类型仍遵循既有防降标检查。这里按项目上下文补充库存位置，不作豁免，也不改变项目未决状态。

| 条款 | 位置与例外 |
|---|---|
| P.21 | `any-keyword` 定位显式 any 关键字。`any-binding` 查变量和形参标识符处的实际 any 类型，直接标注关键字时保留一处，其他标注记为 annotated，未标注记为 inferred。后者含上下文推断，未逐级追溯第三方来源。未知类型、泛型、属性与解构另查。 |
| P.22 | `utility-equivalent` 检视单参数映射类型是否直接复现 Partial、Required 或 Readonly。按真实参数与索引符号比对，键重映射、值转换和混合修饰符保留。替换前核实领域别名与公开约定。 |
| P.06 | `detached-method` 标出直接用方法引用初始化变量且方法体使用 this 的位置，包含箭头捕获，保留内部独立函数、类和显式 bind。需核实实际调用、装饰器和框架自动绑定。 |
| G.DCL.02 | `first-read-gap` 仅对块内字面量初值的局部单常量报告首次同块读取前的间隔语句数，略过类型声明、空语句和类型查询。遇首次引用位于内部函数、其他块或直接 if、循环时保留。位置不代表可安全移动，仍需核对执行顺序、作用域和依赖。 |

## v14 生命周期与脚本来源检视

项目模式按源码文件记录直接配对线索。存在配对不代表清理可达。没有找到配对时，需要沿真实挂载、卸载、异常与重复挂载路径核实。项目未决、组件与生成物仍单列。

| 条款 | 位置与例外 |
|---|---|
| G.MEM.01 | `listener-review` 在标准库声明的监听方法上按接收者符号、事件字面量、回调符号和捕获标志对照同文件注销。内联函数另标。遇明确一次性订阅、取消信号或不确定的监听配置时保留。实例身份、引用变化、分支和外部销毁回调另查。 |
| G.MEM.02 | `interval-review` 标出直接丢弃的标准重复计时器句柄，以及直接声明的变量在同文件未见按符号清除的情况。直接返回、成员保存、别名、一次性计时器和非标准签名另审。 |
| P.18、G.OTH.02 | `loop-dom-replace` 标出循环中有标准库声明的节点替换方法，遇嵌套函数停止。需测量真实替换范围、节点身份和开销。`script-source` 标出 HTMLScriptElement 的 src 成员赋值，实际地址、第三方归属、版本与许可清单另查。 |

## v15 文档、模块与工程检视

以下提示沿用 Git 增量入口。检查器不写回，不改变硬规则及项目模式。除路径规则外，位置均指向原始片段。

| 编号 | 可定位的事实与边界 |
|---|---|
| P.02 | `doc-parameter` 比较顶层具名函数的简单形参与紧邻 JSDoc 中的参数名。排除重载、解构、嵌套属性、继承、示例及回调文档。注释的意图、外部引用和其他声明形式另审。 |
| P.05 | `export-function-style` 将同模块直接具名导出按同步、异步分组。每组首次遇到另一种写法时，列出起始和当前类别。只比较小写字母开头的函数声明、无变量类型标注的箭头常量和函数表达式。保留生成器、同名重载、当前片段内直接构造及接收者依赖。提升、跨模块调用与职责需另核。 |
| P.12 | `source-test-entry` 定位 `apps/*/src/` 和 `packages/*/src/` 下的 `.test`、`.spec` 文件，跳过测试及夹具目录。仅提示核实测试发现范围。路径不能证明归属或 CI 实际执行。 |
| G.PRJ.04 | `dynamic-config` 在文件名以 `.config` 加 JS 或 TS 扩展名结尾的脚本中标出 if、条件表达式、对象计算键及对 process.env、import.meta.env 的直接访问。保留静态字符串和数值键，片段中有 process 同名绑定时保守跳过。仅报告类别和位置，需确认工具支持、环境探测及业务逻辑分工。 |

## v16 函数职责检视

仅在 `--project` 能完成解析的根文件中列出下列提示。每个函数实现单独统计。嵌套函数、参数初始化表达式和类初始化不能给外层函数补齐条件。提示不代表同一执行路径，也不能用于自动拆函数。

| 编号 | 可定位的事实与边界 |
|---|---|
| P.03 | `nonlocal-writes` 按符号统计同一函数对同文件外层变量和形参的直接写入。写入两个及以上不同绑定时定位首次写入，附不同绑定数。排除局部变量、同名遮蔽、环境声明和对象属性赋值。批量初始化、同一状态的联动与其他副作用需另核。 |
| P.04 | `fetch-dom-branch` 在同一实现中查找标准库 fetch、if 或 switch 或条件表达式，以及带标准 DOM 声明的节点增删调用。定位首个请求调用。保留可解析的常量别名，排除同名自定义方法。封装调用、其他传输接口、分支可达性与适配器职责另查。 |

## v17 领域词、标准库与窗口消息检视

以下规则只在 `--project` 可独立检视的根文件中提示。

| 编号 | 可定位的事实与边界 |
|---|---|
| P.01 | `related-data-name` 将非测试文件里函数内的直接局部变量与 [CONTEXT 的关联数据条目](../../CONTEXT.md) 中两个明确旧词 `dataQuestions`、`contentSources` 作完整匹配。排除协议键、解构与直接属性取值。同形异义和必须保留的兼容接口另审，词汇表变化时同步维护。 |
| P.19 | `library-target` 比较显式 ES5 或带年份的编译目标与直接点调用成员的标准库声明。仅当全部声明均能确认版本且最早版本晚于目标时提示。ESNext、自定义方法和未决来源不参与。编译目标仅作复核依据，需另核实际运行环境、兼容层和能力探测。 |
| G.CORS.01 | `window-target` 定位解析为标准 Window.postMessage 的直接通配目标字面量，包括选项对象里可确认的最后一次目标设置。后续展开或计算键使结果不确定时跳过。保留 Worker、端口、自定义同名方法和动态值。接收身份、来源核验顺序与特殊通信契约另审。 |

## v18 Node 入口与边界检视

项目检视使用 TypeScript 解析出的 `@types/node` 声明，兼容具名导入别名。P.13 的输入清单限于类型可识别的进程参数项、环境项和请求头项。沿同文件先声明的简单常量、字符串加法、模板插值和标准路径函数追踪，每个实参最多访问 32 个表达式节点。仅报告首个可见来源类别及最外层转换。可变变量、其他函数及跨文件别名处停止。遇到未解析声明或自定义包装时不认定已验证。

| 编号 | 自动检视的事实 | 语义检视需要的证据 |
|---|---|---|
| G.NOD.01 | `node-command-input` 检查进程执行函数的第一个实参。固定程序的独立参数数组不计入。 | 对照调用封装和允许值，确认参数分界、校验失败后的返回路径以及调用权限。 |
| G.NOD.02 | `node-file-input` 检查文件读写、打开和流入口的路径。区分普通实参和 normalize、join、resolve。排除文件句柄上的同名数据方法。 | 逐平台核对真实归属目录、访问范围和判定时序。路径转换本身不能证明得到授权。 |
| G.NOD.03 | `node-sql-input` 检查标准 DatabaseSync 的 prepare 和 exec 语句文本，独立绑定参数不计入。 | 复核数据访问层及参数绑定契约，动态标识符须核实允许值。其他数据库包装另审。 |
| G.NOD.04 | `node-inflate-budget` 检视同步解压。default 表示未见输出上限，options 表示不能确认它是直接的正安全整数字面量。 | 查真实输入、输出及总资源预算。另查流式路径、归档提取的文件范围和失败清理，已有正整数也需确认预算合理。 |
| G.NOD.07 | `node-header-input` 限标准 OutgoingMessage 的 setHeader 值位置。 | 核实请求或响应身份、允许的头和值、最终接收者与平台封装。客户端导航和服务端重定向另查。 |

检视记录应保留来源类别、代码位置、控制流分支与防护证据。校验早退、已批准的受控映射及统一封装可能已满足要求。没有追踪到的路径保持未决，不能仅凭命中断言缺少防护。自动回执只留类别、位置与摘要，不复制原始参数或内容。

## v19 脱敏、异常与序列化检视

沿用 v18 的项目来源和追踪边界。凭据头仅指标准请求头对象上的认证、代理认证及 Cookie 相关四种静态键。也检视标准库 Headers.get 的对应字面量参数。整份 Node 请求头与进程环境单独分类，不根据变量名猜测内容。单实参 JSON.stringify 保留可见来源；其他转换器及未知函数停止追踪。停止处须另核真实转换目的和输出字段。

| 编号 | 自动检视的事实 | 语义检视需要的证据 |
|---|---|---|
| G.NOD.05、G.OTH.06 | `log-sensitive-source` 检查上述来源到标准控制台的日志方法及 Node 标准输出、错误流的 write 首参。 | 查字段分类、日志落点、读取权限、保留周期与遥测转发。仅使用合成值验证脱敏效果。 |
| G.NOD.06 | `log-external-input` 提示其他直接外部输入进入同类日志。已报凭据或集合来源的同一参数不重复列出。 | 结合日志框架核对结构化字段、控制字符处理及最终编码。输入类别与是否敏感分别判断。 |
| G.ERR.04、G.OTH.06 | `error-sensitive-source` 检查标准 Error 与常用子类的首个消息参数，不检查内部原因参数。 | 逐一核错误返回、堆栈及界面展示对象的可见范围，确认对外信息足够且没有多余字段。 |
| G.EDV.01 | `serialized-headers` 检视完整 Node 请求头集合直接进入单实参 JSON.stringify。 | 复核接收方真正需要的字段、结构约束、前置校验与失败路径。指定转换器、自定义序列化和其他外部对象另查。 |

标准库身份依赖当前配置及声明。单纯同名的输出方法、构造器或字段不触发。静态检查未覆盖所有日志、网络包装与用户界面，命中只用于定位待复核点。

## v20 浏览器存储与 HTML 输出检视

在项目模式下核对标准库声明。网页存储还需核实接收者能追溯到标准全局对象，仅有 Storage 类型的参数不足以区分存储位置。值的追踪范围沿用 v18 和 v19。

| 编号 | 自动检视的事实 | 语义检视需要的证据 |
|---|---|---|
| G.WST.01 | `storage-sensitive-source` 复核进入 localStorage 或 sessionStorage 的 setItem 值参数，沿用 v19 的来源类别。 | 对照字段授权、存储期限、实际读取者和注销后的清理。另查键本身及包装内对象。 |
| G.WST.02 | `session-persistence` 检视从 sessionStorage.getItem 到 localStorage.setItem 的值传递，含常量和空值合并的左项。 | 确认是否允许跨会话保留，核实离线需求、恢复和清除策略。 |
| G.WSQ.01 | `database-sensitive-source` 仅检查标准 IDBObjectStore 的 put 和 add 值参数，不把单独的键当作值。 | 核实数据库封装、离线缓存授权及结构化对象字段，其他数据库接口另查。 |
| G.EDV.03 | `control-html-output` 检视标准输入框、多行文本框的 value 进入 innerHTML、outerHTML 的直接赋值或 insertAdjacentHTML 的第二个参数。 | 确认内容来源、实际接收上下文和批准的转换过程。纯文本写入、静态模板和未知函数调用不在此子项内，属性、脚本、样式及框架模板须分别核验。 |

## v21 分发构建与模板编译检视

### P.11 分发范围

Git 提示 `distribution-options` 只定位下表两个构建入口的显式选项。识别直接 defineConfig 对象的 build 属性，以及平台 resolveBuildConfig 的直接返回对象。检视关闭压缩和开启源码映射的字面量，区分直接设置与条件表达式展开。复核时以实际生效模式、打包命令和交付制品为准。插件选项、变量及后续合并可能改变最终设置。

| 构建入口 | 应核对的分发边界 |
|---|---|
| [平台](../../apps/platform/package.json) 的 [Vite 配置](../../apps/platform/vite.config.ts) | 分开核对平台默认构建、微前端和工作台集成的正式与调试模式。确认各自的输出目录、打包参数、发布范围和诊断资料读取权限。 |
| [Embed](../../packages/embed/package.json) 的 [Vite 配置](../../packages/embed/vite.config.ts) | 按 [Embed 分发基线](embed-distribution.md) 核实公开入口及分块，并核对 check:dist 和实际打包清单。 |
| [库包发布流程](../../tools/package-build/README.md) | 独立核实 publishConfig、打包后的公开导出、类型声明和文件列表。不将其他库包、测试配置及页面试验场当作上述 Vite 入口。 |

压缩、源码映射和混淆是三个不同的问题。当前检查没有可据以裁决混淆要求的批准清单。调试分支本身不构成违规。交付时须对照各产物已批准的要求并保留调试用途、许可及例外证据，不从源码选项推定制品状态。

### G.EDV.05 模板源码

项目提示 `template-input` 仅在编译签名来自已安装 Svelte 的 `svelte/compiler` 模块时检视 compile 首个参数。沿用 v18 的外部输入范围及 v20 的控件值。选项数据、同名业务方法、模块编译及未知转换函数不触发。手检须核实动态输入是否作为模板源码使用、实际来源是否受控，以及包装内是否已转换为静态模板的数据。其他编译器和跨文件传播另查。

## v22 文件声明、署名与随机来源检视

| 编号 | 可机械定位的范围 | 语义核查 |
|---|---|---|
| G.CMT.04 | Git 提示 `late-file-notice` 定位首个语句之后、以 SPDX-License-Identifier 或 SPDX-FileCopyrightText 标记开头的注释。组件按脚本片段计算。 | 先确定适用目录、权属和许可依据，再核对年份、位置与模板。保留局部或第三方许可。未找到声明不代表必须补写。 |
| G.OTH.04 | Git 提示 `author-metadata` 定位顶层语句所附的非空 JSDoc 作者标签，跳过带示例的文档块。只报告标签位置及摘要。 | 标签可能是合法的团队或许可声明。核对交付范围与允许披露的内容，不将原文复制到证据中。其他身份信息须另行复核。 |
| G.OTH.01 | 项目提示 `nonce-random-source` 限标准脚本、样式元素的 nonce 直接赋值，查标准 Math.random 来源，含简单常量及常见数字转文本。 | 核验实际用途、生成方和平台要求。普通展示和模拟数据不在该子项内。传入值、框架封装及其他需要安全随机性的用途另查。 |

## v23 模块引用与格式检视

以下都是 Git 检视提示。检查器不执行格式化，项目约定与原条款分开核实。

| 编号 | 可机械定位的范围 | 复核要点 |
|---|---|---|
| G.NAM.07 | `import-case` 在运行时相对路径没有直接匹配时，补查 `.mjs` 对应的 `.mts`、`.cjs` 对应的 `.cts`。 | 直接路径比较忽略大小写，存在时优先沿用原判定。冲突项由 `path-case` 单列。工具不模拟打包器的解析顺序。 |
| G.FMT.08 | `operator-space` 按表达式中的 `?` 和 `:` 分别定位。另按项目排版约定检视箭头函数的 `=>`，细节标为 `arrow`。 | 仅两侧与相邻语法单元直接相接时检视对应一侧。换行及注释保留。可选标记、可选链、类型条件、类型签名箭头均不作为对应表达式符号处理。 |
| G.FMT.08 | `call-name-space` 检视具名函数或调用与左括号之间的同行空白，`keyword-space` 补查紧贴块尾的 else、catch。`brace-space` 检视语句与函数块、return 或 throw 后紧跟的对象。 | 泛型和可选调用另审。首个实参、首个数组元素、模板插值中的对象不触发块提示。箭头后紧跟函数体由箭头间距提示。 |
| G.FMT.08 | `separator-before-space` 检视所列列表项与逗号之间、可终止语句与分号之间的同行空白。`array-inner-space` 对数组字面量括号内侧空白每组至多提示一次。 | 保留换行、注释，列表内的空位与类型、结构化数据对齐仍需单独核实。 |
| G.FMT.11 | `trailing-comma` 扩至具名导入导出及元组。只有最后一项结束位置与闭合符号分行且缺逗号时才提示。 | 跳过空列表、尾部空位和剩余形参等情形。需结合编译目标和格式化器验证。 |

## v24 动态正则参数检视

G.EDV.04 项目提示 `dynamic-regexp` 仅定位标准库 `RegExp` 调用或构造的首个参数。检查器核实标准库声明、接收者与已解析签名，跟随简单常量别名。仅检视推断为普通 `string` 的参数，跳过字符串字面量、简单常量字符串拼接、有限字面量联合、已有正则实例和单独的标志参数。同名业务函数、仅由参数类型推测的接收者、可变别名及未解析的项目不作判定。

回执只标出位置、摘要和调用形式。检查器不编译或执行被检视的模式。需另行核实来源、允许的构造范围和调用前的约束。静态模式结构、跨函数处理、运行时、匹配文本的长度限制与调用频率仍需单独复核。受控性能验证需限定资源预算，提示数量无法证明运行成本。

## v25 引擎临时构建输入的来源核实

在真实构建的输入目录已就绪、清理尚未发生时，从仓库根目录执行 `node tools/scripts/check-coding-standard.mjs --project packages/engine/tsconfig.build.json --json`。普通工作树缺少临时输入时仍报告 TS18003 并退出 2。不要用手工复制的目录替代打包步骤。

仅这份配置下的 `packages/engine/.svelte-kit/package-input/` 保留引擎内原目录结构。若其中关闭检查的文件与登记的生成源码路径逐段对应，两份文件均存在、真实路径一致且内容逐字节相同，则沿用 v9 的依赖隔离和二次编译。任一条件不满足，继续拒绝分析该项目。除 v32 单独核实的 PDF 声明上下文外，已识别的生成副本仍记录为 `disabled-file` 与 `generated-source`，文件本身及受影响的根列入 `excludedRoots`，状态至多为 `partial-ts`，退出码仍为 2。

构建目录和原始源码是两个检查范围，结果分开记账。同一文件跨配置重复出现、原组件和转换后的组件、打包副本与原文件均不能相加作为已通过的源码数量。打包声明或组件专用工具提供的补充检查不改变原项目结论。

## v26 表达式中的分支和运算顺序

沿用原增量硬规则。下列四项仅提示，不能用自动加括号、移动自增或重复求值替代检视。

| 条款 | 定位依据 | 例外与需查范围 |
|---|---|---|
| G.DCL.04 | `selected-assignment` 定位作为条件分支结果或短路运算右值，最终进入变量初值或第二次赋值的内层赋值运算符。 | 直接赋值链仍由 `no-chained-assignment` 处理。条件判断、短路左值、函数边界和普通解构默认值不在这项提示内。 |
| G.EXP.03 | `indirect-ternary` 在同一表达式中沿外层运算、调用和下标等定位被间接嵌套的内层问号。 | 直接父子和只隔括号的情形沿用 `no-nested-ternary`。遇函数、类停止，独立实参不相互嵌套。模板与对象的检查边界见 v31。 |
| G.EXP.04 | `arithmetic-grouping` 将加减、乘除取余、幂分为三组，提示直接父子跨组且未加括号的内层运算符。 | 同组及已分组不提示，逻辑与或仍由 `logical-grouping` 检查。比较和逻辑表达式组合不能一概视为违规。 |
| G.EXP.04 | `mixed-update` 定位直接参与算术、比较或短路二元运算的前后缀自增和自减，穿透括号。 | 单独的语句和保存更新结果的普通赋值不提示。跨函数调用和位运算另查，移出更新表达式前先复核分支与求值次序。 |

## v27 换行、调用间距和字符串词法

- G.FMT.01 的 `statement-indent` 以单独起行的右花括号缩进为准，检查单独起行的直接语句是否多两格。两格为项目约定。行内语句、注释开头的同行代码和表达式续行不参与。已有奇数空格和制表符单列。
- G.FMT.03 的二元运算断行与 G.FMT.05 的方法链分开。新增 `method-break` 定位方法名移到下一行但点号留在上一行的调用，含可选链。普通字段读取、注释隔开的成员和前缀一元运算不套用这项检视。
- G.FMT.08 的 `call-name-space` 补齐具名泛型函数、带类型实参的调用和可选调用。同一行参数表之前有水平空白才提示，保留匿名箭头和注释边界。数据对齐与连续空格仍需人工判断。
- G.FMT.11 的 `trailing-comma` 补充对象和数组解构以及类型形参列表。解构列表沿用原有分隔符间距检视。保留剩余绑定和省略项。TypeScript 类型实参列表不允许这样的逗号，不提供该建议。格式器存在不同选择时保留人工判断。
- G.TYP.04 的 `single-quotes` 依据原始词法区分已转义的单引号和需要额外转义的内容。直接 JSX 属性值保留，表达式仍按普通字符串检查。该提示不进行自动改写。

## v28 类型项目中的声明、比较和对象方法

以下仍仅在可完成解析的项目根中提示。语法入口的直接比较、原型方法和增量阻断范围不变。

- G.DCL.07 的 `binding-shadow` 新增具名函数实现和类声明。外层值按所在声明的作用域及别名解析，保留纯类型导入，重载签名不重复报告。命名表达式和声明合并另查。
- G.TYP.02 的 `nan-alias` 识别关系或相等比较中由常量别名指向的标准库 NaN，保留同名用户声明。`property-self-comparison` 对直接、非可选的属性访问核实接收者与属性符号相同，仅覆盖声明的数据属性、属性签名或对象字段。显式访问器、不同接收者和动态下标不在此项提示内。代理和接口背后的运行时读值仍需验证。
- G.OBJ.05 的 `indirect-prototype-call` 针对计算键或常量别名调用，要求实际签名与接收者对应的属性声明都指向标准库 Object 的三个既有方法。仅把自定义方法标成同一类型不满足条件。显式借用、独立静态方法以及直接调用保留原检查边界。解构别名和动态分发另查。

## v29 检查清单与缺失输入

- G.EXP.02、G.OBJ.05、G.AOD.05、G.CMT.02-TS 由仓内锁定的 Biome 与 R10 共同覆盖。定向测试复制仓内 Biome 配置及忽略规则，分别运行常用脚本与类型扩展名的样例。当前 Biome 在 `.cjs` 可以定位宽松比较、断点和三个原型方法，但同份样例的忽略类型指令未被定位。R10 对此扩展名补 `review-ts-ignore` 提示。原有的非产品 Svelte 组件断点例外保留，新增 `component-debugger` 提示，实际分发范围另核。
- G.CMT.03 的 `review-todo` 保留类型指令注释中的待办词。源码定位不证明内容已经发布，交付检视需核对打包清单、转换结果及实际对外文件。过期类型预期错误指令的 TS2578 在项目检视中增加 `unused-expect-error` 来源说明，仍按诊断拒绝分析。
- G.PRJ.01 除 Git 入口原字节解码外，项目入口在创建 Program 前核实实际项目根文件的 UTF-8 字节。含非法字节时记录 `invalid-utf8` 并退出 2，即使字节位于注释，也不接受编译器替换后的文本。合法的替换字符、UTF-8 BOM 仍有效。此处不延伸到未纳入的独立配置、HTML 或间接依赖。
- G.PRJ.02 的直属名称按 Git 路径原样去重，目录与非源码文件均计入，同一子目录内多个文件不增加其父目录计数。G.PRJ.03 的物理行覆盖 CR、LF、CRLF、Unicode 行分隔和段分隔。最后一行没有换行符也计数，结尾换行不额外添加空行。
- G.FUN.01-TS 的项目统计仍只覆盖 `roots`。统计项目并集时先按仓库相对路径去重，并保留每份配置各自的签名分类。间接依赖、未纳入项目、组件转换补查、构建副本和排除根分列，不能用其他项目成功代替本项目的未决结果。

## 独立静态清单（v30）

`--inventory` 复用同一入口的 Git 取树和 JS、TS、Svelte 解析，单独列出下列三项。它不执行被检代码、不发起网络请求。与增量扫描、项目检视分开运行，不能与 `--base`、`--merge-base` 或 `--project` 组合。只读一棵树，默认工作树，指定 `--head` 时采用该提交。清单中的提示不触发阻断。输入无效或源码解析失败仍退出 2。

- `sources` 为本轮实际读取的 JS、TS 和 Svelte 文件数，`components`、`distributedFiles` 分别是其中的组件和分发候选源码文件数，二者可能重叠。`html` 另列 HTML 来源与角色。`counts` 按条款汇总记录数，含引用、数据和例外候选。`hints` 只含文件、行列、类别与必要的行数，不输出原文、地址值、目标参数或内容指纹。行列从 1 起算。位置和数量均不能证明是否合规。
- **P.20** 检视 `apps/`、`packages/`、`tools/prototypes/` 下的 HTML，入口、测试页、示例与原型分列。夹具和外部目录按路径标为 `fixture`，包括 `tools/package-build/fixtures/`，不读取其内容。原型中以 `vendor-` 标识的脚本另记 `vendor-block`，归属仍需复核。Svelte 组件不并入 HTML。普通脚本与模块分别标为 `script-` 和 `module-`，有 `src` 时标为 `reference`。JSON、其他非执行类型、惰性模板单列。事件属性按仓内 TypeScript 的 DOM 事件声明匹配。`inline` 分别统计内联脚本块、事件属性和各自行数。首尾空白去除后按源码物理行统计，空内容为 0，内部空白行保留。仅对普通源码进行词法登记，未闭合的原始文本或模板记为 `html-unresolved`，不模拟浏览器容错、模板展开或条件执行。脚本归属、是否应拆分和性能例外仍需核对。
- **G.OTH.05** 仅在 `apps/*/src/`、`packages/*/src/` 和引擎四个实现目录的 `src/` 内检视产品源码。沿用主入口的测试分类和生成文件排除。定位完整 HTTP、HTTPS、WS、WSS、FTP、协议相对地址及独立 IP 字符串，支持纯字符串相加和 Svelte 静态属性。已列入检查器的技术标准命名空间按完整值匹配，单列 `standard-namespace` 供复核。动态插值、跨变量还原、裸主机名、CSS 及实际制品均未据此判定。源码路径不能代替发布清单，需另核实际交付范围、归属和标准适用性。
- **G.EDV.02** 从常规 JS、TS 和 Svelte 范围排除夹具及外部目录，记录常见的浏览器打开窗口、位置赋值、位置与历史调用，以及显式浏览器对象的 Navigation API 调用。包含组件模板中的表达式。按静态成员名定位，支持字符串键与可选访问。局部同名对象、别名、动态键、适配器转发、运行时目标和失败分支需人工复核。这里不跟踪目标值或推断可信性。

## v31 表达式与类型包装

- G.EXP.03 的 `indirect-ternary` 继续沿模板插值、对象属性值、展开和计算键查找同一表达式中的外层条件。只报告内层问号。两个并列属性或插值互不嵌套，遇函数体或类即停止。直接父子与只隔括号的条件仍由 `no-nested-ternary` 处理。改写时要保留短路行为，例如只在编辑存量资源且没有资源标识时查找目录。
- G.DCL.04 的直接连续赋值检查穿透括号、类型断言、非空断言与 `satisfies`，同一条链只定位最外层。经条件分支或短路运算右侧传递的赋值仍只提示，条件本身和独立调用参数不算选中的值。
- G.OBJ.05 的 `no-prototype-builtins` 检查方法和静态键上的类型包装。普通 TS、MTS 等已由 Biome 覆盖的直接调用仍交给 Biome，当前配置中该告警本身不会使命令失败。对 Biome 漏掉的类型包装及未覆盖文件，R10 按新增硬命中处理。动态键与别名仍需结合项目检查，显式借用和静态方法单独区分。

## v32 项目中的组件与生成声明

`--project` 仍只读当前工作树，一次指定一份已准备好输入的配置。先物化页面试验场的 SvelteKit 声明。五份临时构建配置须在对应打包步骤已经完成输入准备且尚未清理时执行。缺目录时保留 TS18003。用 `--json` 核对下列范围。

- `components` 列出配置中成功转换的组件及其模块脚本、实例脚本、模板和语言。Svelte 编译器先校验组件，再由仓内打包工具使用的 `svelte2tsx` 生成内存文件，连同配套声明、依赖和消费端交给同一个 TypeScript Program。JS 组件要求开启 `checkJs`，仅含注释的空组件单列。解析失败、禁用检查、虚拟路径冲突和编译诊断均保留未决。既有增量语法扫描独立执行。
- `hints` 中的组件提示按源映射定位到原文件，从 1 开始计行列。`part` 区分 `module`、`instance`、`template`。只统计有精确映射且首个词法单元一致的位置，转换器合成的渲染函数不计入返回类型统计。无法回指的编译错误仍以 `generated-location` 阻断。对转换器在 `bind:contentRect` 合成的空值断言，内存中用等宽的原生矩形构造表达式保留赋值检查，手写类型断言保持原样。
- `componentImports` 为实际解析到转换文件的导入边，含间接依赖。已转换组件的项目不能靠环境通配声明放行缺失组件。仅通过声明或未进入组件转换的引用另列 `declarationImports`，不能据此认定组件实现已检。临时构建输入覆盖了源配置的 include 时，仅补入源配置显式列出的外部 `assets.d.ts`，在 `assetDeclarations` 登记。含组件的项目同时核对相对路径的 SVG 和 SVG 内联资源是否存在。
- `generatedContext` 只接受本工作树登记的 PDF 捕获包或逐字节一致的正式打包副本。检查器执行 `build-report-pdf.mjs --check`，解析原文件，核实声明及绑定，再把真实导出类型作为启用检查的声明与消费者一起编译。校验失败、未登记文件和其他禁用检查的实现不能按此处理。`unchecked: "bundled-js"` 表示第三方打包实现未做 TypeScript 语义检视，保留生成同步与真实导出行为复核的责任。
- 成功转换的输入、导入边和被检根是不同分母。按每份配置的 `roots` 统计完成检视的文件，核实 `excludedRoots` 与 `unresolved`。跨配置先剔除打包副本，再按原路径去重。单个项目通过不证明运行行为、每个模板节点都有独立提示或未声明的源文件已受检。

## v33 条件复杂度、悬空注释与可选/返回类型补齐

本轮补齐日常编码规范与外部静态扫描之间的 6 项规则盲区，均作为提示纳入既有 Git 增量与 `--project` 检视：

- **Git · G.EXP.07 `if-condition-expressions`**：`if` 条件由 `&&` / `||` 连接的顶层逻辑子表达式超过 3 个时提示，建议提取具名布尔变量或拆分支，提升可读性。
- **Git · G.CMT.01 `detached-comment`**：在已有 `detached-doc`（仅查 `/** ... */`）之外，补查首个语句之后的独立 `//` 注释块与紧随代码之间的空行；保留文件头注释、指令注释（`biome-ignore` / `@ts-` / `SPDX-` 等）及 `// ----` 分区线。
- **Git · G.CMT.02 `comment-space`**：块注释 `/*...*/` 除 `/**`、`/*!`、`/*/` 外，`/*` 后紧跟任意非空白字符（如 `/*#__PURE__*/`）均提示补空格（纯函数标记优先写作 `/* @__PURE__ */`）。
- **Git · G.AST.03-TS `optional-access`**：在原有 `a && a.b` 之外，补查 `obj !== undefined && obj[key]`、`obj !== null && obj.prop` 等显式判空后读取同一对象成员（含与 `undefined`/`null` 比较）的写法，提示优先使用可选链 `?.`。
- **项目 · G.TYP.06-TS `optional-undefined`**：除已带 `?` 且含 `undefined` 的声明外，补查不带 `?` 却在类型标注中直接写 `T | undefined` 的形参与成员（detail 记为 `missing-question`），提示改用可选符号 `?`（必要时调整形参顺序）。
- **项目 · G.CLS.01-TS `return-this`**：除单语句 `return this;` 外，补查多分支类实例方法中返回 `this` 且显式返回类型直接写所属类名（如 `ClassName | null`）的场景，提示改用 `this` 类型（如 `this | null`）。

## Git 比较口径

- 命中按（规则、语法片段指纹、细节）计数，**同一文件内**与基线抵消：行号偏移、重排、空白/换行/注释变化、格式化器改写（数字与字符串按值归一，decimal-zero 单独保留原始字面量）都不算新增。
- 同数量的**替换**（指纹不同）、**复制出的重复片段**、新增文件中的命中都算新增；修复（命中消失）自动放行。
- 用完整路径清单核实迁移。旧路径消失、新路径此前不存在且全文唯一匹配时，才按次数继承原文件命中。复制、歧义迁移、改名同时编辑均不自动抵扣。未提供原始树时只比较同路径。
- 触碰存量违规所在的整条语句（如改动嵌套三元内部）会使其指纹变化而被计为新增，请顺手改写为合规形式。
- 两棵树用同一版本、同一范围比较。解码直接读取原始字节，保留 BOM，注释内非法字节同样报错。文件按 Git 路径计数，软链接不重复扫描。
- `metriccanvas-authoring/` 下只纳入 `core/`、`contracts/authored/` 与 `test-harness/`。这三处被 Biome 整体排除，R10 直接检查三条共享规则。静态检查不执行评测脚本。
- 声明文件、`pages/`、根 `contracts/`、`tools/fixtures/`、`docs/`、`.agents/`、生成的发布包及 HTML 内联脚本不纳入 Git 增量。它们仍需按来源核对，尤其要查生成源和分发结果。仅凭本命令不能宣称全仓合规。

## Svelte 扫描范围

- 用 Svelte 编译器定位实例脚本、模块脚本和模板中的代码。模板覆盖条件、循环与键、动态属性、指令、回调、局部声明和解构默认值等表达式。任一脚本指定 `lang="ts"` 时，模板也启用 TS 专属规则。
- 每个表达式按原文区间提取一次，交给与脚本相同的 TS 语法树规则。诊断行列从 1 起算，指向原组件。重复书写的相同表达式分别计数。例如 `{#if row == 1}` 命中 `no-double-equals`，`{#if row == null}` 放行。
- 静态文本、普通属性字符串、注释和样式不作为 JS 解析。检查只判断片段语法，模板变量的类型、作用域与运行行为仍需对应的类型检查和行为测试。

## 手检清单（评审时逐项核实）

- [ ] 命名表达意图；布尔变量/参数语义清晰，无取反叠加。
- [ ] 变量声明靠近首次使用，没有无意义的提前声明。
- [ ] 异常语义明确：不吞异常，不向用户界面或日志泄漏敏感信息。
- [ ] 原生 `confirm` / `alert` 等阻塞交互改用平台统一交互（随对应改造验证）。
- [ ] 边界检视：外部输入、协议键、时间与数值边界、空值与空集合。
- [ ] 提示级命中被新增时说明理由（尤其新增非空断言与超长形参）。
- [ ] 版权/署名声明不批量植入。

## 维护

- 改规则：同步 `tools/scripts/check-coding-standard.mjs` 的 `RULES` 及其引用的 `coding-standard/syntax.mjs`（含正反例）、`coding-standard/layout.mjs`、`coding-standard/expressions.mjs`、`coding-standard/errors.mjs`、`coding-standard/globals.mjs`、`coding-standard/collections.mjs`、`coding-standard/bindings.mjs`、`coding-standard/lifecycle.mjs`、`coding-standard/effects.mjs`、`coding-standard/compatibility.mjs`、`coding-standard/node-boundaries.mjs`、`coding-standard/disclosure.mjs`、`coding-standard/browser-boundaries.mjs`、`coding-standard/conventions.mjs`、`coding-standard/module-review.mjs`、`coding-standard/project.mjs`、`coding-standard/project-modules.mjs`、`coding-standard/project-scope.mjs`、`coding-standard/project-components.mjs`、`coding-standard/project-generated.mjs`、`coding-standard/inventory.mjs` 与本文，并递增规则集版本；`tools/scripts/check-coding-standard.test.mjs` 及其引用的 `coding-standard/project-cases.mjs`、`coding-standard/module-cases.mjs`、`coding-standard/effect-cases.mjs`、`coding-standard/boundary-cases.mjs` 会校验每条硬规则的正反例，并用同版本规则复验检查器自身。
- 撤回单条规则：在 `RULES` 中移除或把 `level` 改为 `hint`，无需改动其余门禁。
