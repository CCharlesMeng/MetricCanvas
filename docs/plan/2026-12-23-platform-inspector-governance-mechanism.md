# Platform 侧边编辑器协议映射与体验治理机制实施方案

- **日期**：2026-12-23
- **状态**：**核心裁决已沉淀为 [ADR-0134](../adr/0134-platform-inspector-semantic-mapping-and-governance.md)；Phase 1、Phase 2 与 Phase 3 可选反证端口已在本仓落地并完成本地全量门禁与 20/20 组件浏览器验收**
- **适用范围**：`@metriccanvas/page`（创作期内部契约面）、`apps/platform`（页面搭建工作台侧边编辑器与自动化门禁）
- **领域术语**：遵循 [CONTEXT.md](../../CONTEXT.md) 规范（页面、页面搭建工作台、搭建画布、平台、页面文档、结果字段契约、工作副本等）

---

## 1. 背景与现状诊断

Platform 页面搭建工作台的侧边检查器（[Inspector.svelte](../../apps/platform/src/lib/workbench/editing/Inspector.svelte)）已具备三层自适应雏形（[schema-editor.ts](../../apps/platform/src/lib/workbench/editing/schema-editor.ts)）与 20 类组件注册表（[component-editor-registry.ts](../../apps/platform/src/lib/workbench/editing/component-editor-registry.ts)），但在回答以下三个核心工程问题时，尚缺少可机检、可证伪的闭环机制：

1. **覆盖完全与防漂移**：当组件协议修改或 Platform 编辑器重构时，如何确保 20 类组件无静默遗漏、无账实不符？
2. **最合适配置方式与跨组件一致性**：如何确保每个组件的各类属性自动采用最合适的交互控件，且同类操作在 20 类组件间操作习惯完全一致？
3. **交互设计最优性证明**：如何用客观约束、量化指标与反证信号证明当前侧边栏交互设计是最优的，而非主观偏好？

### 1.1 当前基线审计快照（2026-12-23 实测）

对 `pageSchema` 全部 20 类组件（共 **203 个** `props` 字段）与现行编辑器映射做自动扫描，暴露出四类结构性缺口：

| 维度 | 当前实测基线 | 结构性缺口 |
|---|---|---|
| **组件编辑等级** | `full` 7 类 / `partial` 12 类 / `summary` 1 类（`rankingCard`） | 缺少面向字段级的演进台账与覆盖率单向棘轮 |
| **203 个字段归属** | Tier 1 标量 65 / Tier 2 复合 46 / Tier 3 只读保留 60 / 隐藏与常量过滤 36 | 全局黑名单 `TIER2_COMPOSITE_KEYS` 跨组件误吞字段：`keyValuePanel.columns`、`categoryBreakdown.columns`、`rankingCard.valueField`、`rankingDetailCard.valueField` 既无编辑入口也未进只读提示 |
| **语义与控件匹配** | 编辑器直读编译后的 JSON Schema，按物理类型推控件 | 领域语义被擦除：`filterGroup.filterId`、`tabContainer.defaultTab` 退化为手敲 ID 文本框；可选单值特性 `barChart.variant: 'reportForecast'` 被 `isConst` 一刀切误过滤 |
| **操作一致性与验证深度** | 各集合子编辑器独立编写；20 类单测仅往返改 `title`；浏览器实测覆盖 6–7 类组件 | 表格列支持调序但图表系列/指标行不支持；其余 13+ 类组件无端到端 WYSIWYG 与可用性门禁 |

---

## 2. 核心架构裁决：协议语义中间层（Semantic IR）与边界划分

### 2.1 为什么不直读 JSON Schema，也不在协议里写 UI 配置

| 路线 | 做法 | 裁决与依据 |
|---|---|---|
| 路线 A：直读 `pageSchema`（现状放大） | 编辑器解析 JSON Schema 生成表单 | **否决**。JSON Schema 是结构校验视图，必然擦除“引用哪类上下文对象”“字段是维度还是度量”“是特性开关还是固定判别符”等关键领域语义。 |
| 路线 B：在 `@metriccanvas/page` 写 UI Hint | 在 Schema 字段里直接写控件名、分页、排序 | **否决**。破坏包架构边界（`@metriccanvas/page` 严禁耦合平台 UI 布局与 Svelte 控件），绑死未来嵌入式轻编辑与画布浮条形态。 |
| **路线 C：Semantic IR + 编译期穷尽映射（采纳）** | 协议侧用 `z.registry()` 保留纯领域语义并导出 `ComponentFieldManifest`；Platform 侧通过三层编译期穷尽表编译为规范控件与统一读写 Lens | **采纳**。既做到语义零丢失、单点真源、零跨包污染，又把“覆盖完全”与“控件一致”前置到 `pnpm check` 编译期。 |

### 2.2 端到端映射架构

```mermaid
flowchart LR
  subgraph page["@metriccanvas/page（协议真源 · 零 UI 耦合）"]
    Z["Zod 具名语义原语<br/>(filterRef / fieldBinding / textValue ...)"]
    R["独立 z.registry() 语义标注<br/>(不进入 z.toJSONSchema)"]
    M["导出 ComponentFieldManifest<br/>(经 internal-design.ts)"]
    Z --> M
    R --> M
  end

  subgraph platform["apps/platform（编辑器编译器 · 编译期穷尽）"]
    L1["映射层 1：按组件字段穷尽账本<br/>Record&lt;keyof Props, FieldBinding&gt;"]
    L2["映射层 2：语义控件编译器<br/>Record&lt;SemanticKind, ControlAdapter&gt;"]
    L3["映射层 3：统一读写 Lens<br/>read / resolveOptions / write / validate"]
    UI["规范交互原语 + 声明式集合钻取骨架<br/>(@metriccanvas/ui)"]
    L1 --> L2 --> L3 --> UI
  end

  M --> L1
  UI -. "DOM 探针 + 全字段往返 + 覆盖棘轮" .-> M
```

### 2.3 包职责切分红线（What vs How）

| 归属层 | 负责回答 | 允许声明的内容 | 严禁出现的内容 |
|---|---|---|---|
| **`@metriccanvas/page`**<br/>（`packages/page/src/schema/` + [internal-design.ts](../../packages/page/src/internal-design.ts)） | **字段是什么（What）** | 具名领域语义原语、`SemanticKind`、领域分组（呈现 / 数据 / 交互 / 身份 / 内部）、协议约束（`optional` / `min` / `max` / `minItems` / 依赖的 `dataSlot` 与字段角色 `dimension \| measure`） | 任何 UI 控件名（`Switch` / `Select`）、分页名（样式/数据）、排列顺序、视觉密度或 DOM 概念 |
| **`apps/platform`**<br/>（经 [page-bridge.ts](../../apps/platform/src/lib/page-bridge.ts) 接入至 `editing/`） | **怎么操作（How）** | 按组件字段归类表、语义到 `@metriccanvas/ui` 的确定性映射、Tab 与小节排布、声明式集合钻取壳、统一中文标签词典、读写 Lens、覆盖率棘轮 | 绕过 Manifest 反向猜测 JSON Schema、跨组件全局黑名单（如全局 `TIER2_COMPOSITE_KEYS`） |

> **对外契约零污染保证**：沿用 [registry.ts](../../packages/page/src/schema/registry.ts) 的 `z.registry()` 隔离机制，所有语义标注**不进入 `z.toJSONSchema()`**，因此 `contracts/metriccanvas/page/schema.json`、`schema.authoring.json`、跨语言契约快照及 `@metriccanvas/page` 对外公开入口（[index.ts](../../packages/page/src/index.ts)）均保持零破坏。

---

## 3. 机制一：双向变更联动与覆盖完全保障

将“覆盖完全”从人工盘点升级为**编译期 + 静态测试 + 覆盖率棘轮**三道自动化防线，双向锁住 `@metriccanvas/page` 与 `apps/platform` 的同步演进。

### 3.1 按组件隔离的字段级归属账本（Field Ledger）

取消跨组件全局 `TIER2_COMPOSITE_KEYS`，在 `apps/platform` 为每个组件建立编译期穷尽的字段归属声明 `Record<keyof ComponentProps<T>, FieldBinding>`。每个字段**必须且只能**归入以下五态之一：

| 归属状态 | 含义 | 强制约束 |
|---|---|---|
| `compiled` | 交由语义控件编译器自动渲染 | 必须命中已注册的 `SemanticKind` 且全部标签/枚举具备规范中文文案 |
| `collection` | 交由统一「声明式集合钻取骨架」渲染 | 必须声明项标题投影、项字段语义列表与受 Schema 约束的增删排序能力 |
| `custom` | 交由专职子编辑器渲染（如 `iocHeader`、`reportDate`） | **必须强引用真实 UI 模块标识与可执行 mutation 函数**，并接受 DOM 探针核验 |
| `protected` | 暂不进侧边栏编辑，只读无损保护 | 必须具备面向业务用户的中文名称与保留说明；存在值时须展示在「已保留配置」中 |
| `hidden` | 协议内部键、历史兼容键或由外层容器托管的键 | **必须附显式枚举原因**（`compat-legacy` / `protocol-internal` / `parent-managed`），禁止借隐藏逃避归类 |

### 3.2 正向防线：修改 `@metriccanvas/page` 组件 Schema 时

1. **编译期阻断（0 秒反馈）**：任意组件新增、重命名或删除字段，或改变字段类型，Platform 侧 `Record<keyof ComponentProps<T>, FieldBinding>` 在 `pnpm --filter platform check` 时立即报错。
2. **静态一致性门禁**：单测比对 `ComponentFieldManifest` 与字段归属账本严格 1:1 相等；所有 `compiled` / `collection` 暴露的字段标签与枚举项均不得出现裸英文键名或缺失中文翻译。

### 3.3 反向防线：修改 `apps/platform` 编辑器时

1. **全字段自动往返测试矩阵**：升级 [schema-editor.test.ts](../../apps/platform/tests/workbench/schema-editor.test.ts)，由 `ComponentFieldManifest` 自动驱动，对 20 类真实 `pages/` 样例（及补充夹具）的**每一个 `compiled` / `collection` / `custom` 字段**执行六步原子断言：
   - 合法写入 → 返回 `ok: true` 且 `validate(pageDocument)` 零错误；
   - 重开工作副本 → `read()` 读回值严格一致；
   - 隔离无损 → 兄弟组件、`dataSources` 及该组件全部 `protected` 字段字节级不变；
   - 非法边界输入 → 原子拒绝且原工作副本零污染；
   - 清空可选属性 → 干净删除键，不残留 `""` 或 `null`；
   - 串联 Undo / Redo → 与编辑前文档严格相等。
2. **渲染态 DOM 探针防“虚标”**：侧边栏每个编辑入口统一输出 `data-field-binding="<componentType>.<fieldKey>"`。浏览器测试按 Manifest 核验：
   - 所有处于可见条件的 `compiled` / `collection` / `custom` 字段在侧边栏真实渲染且可交互（防止重构时误藏或模板断连）；
   - 有值的 `protected` 字段真实出现在「已保留配置」清单中。

### 3.4 覆盖率单向棘轮（Coverage Ratchet）

借鉴仓库既有单向棘轮治理（[code-complexity.md](../agents/code-complexity.md)、[testing-governance.md](../agents/testing-governance.md)），新增检查器覆盖台账（如 `tools/scripts/inspector-coverage-ratchet.json`），按组件记录：
- `editableFieldCount`（`compiled + collection + custom` 数量）；
- `editLevel`（`summary` < `partial` < `full`）；
- `browserVerified`（是否已纳入 20 类 Kitchen-Sink 浏览器验收）。

**棘轮规则**：允许任意组件能力提升并自动收紧台账；**禁止任何 PR 使存量组件的可编辑字段数、编辑等级或浏览器覆盖回退**（确需规格收缩须经用户确认并走显式豁免）。

---

## 4. 机制二：语义控件选型协议与跨组件统一操作语法

通过 **“确定性语义控件选型表 + 跨组件 6 类统一操作语法 + 统一读写 Lens”**，保证每个配置项采用最合适的交互方式，且用户学会 2 个组件即可零学习成本迁移至其余 18 个组件。

### 4.1 `SemanticKind` 语义全集与确定性控件选型决策表

Platform 侧维护唯一编译期穷尽表 `Record<SemanticKind, ControlAdapter>`，按语义自动选型：

| `SemanticKind` | 协议侧表达（`@metriccanvas/page`） | 强制映射控件（`apps/platform`） | 上下文候选 / 约束规则 | 禁止退化形态 |
|---|---|---|---|---|
| `textValue.short` | `textValueZ` / `nonEmptyTextValueZ`（默认短文案） | 单行 `<Input>` + 动态引用徽标 | 检测到引用对象时提示“输入将转为固定文字”，空值遵循 `nonEmpty` 约束 | 覆盖动态绑定无提示 |
| `textValue.multiline` | 标注 `multiline` 的 `textValueZ` / `string`（如 `body`、`promptTemplate`） | 多行 `<Textarea>` + 动态引用徽标 | 保留换行，自动适应内容高度 | 压扁进单行 `<Input>` |
| `string.plain` | 纯字面量短字符串（如 `tipCode`、`initialTabUrlParam`） | 单行 `<Input>`（带格式提示） | 写回前按 Schema 正则/长度校验 | 静默吞掉非法字符 |
| `toggle.boolean` | `z.boolean()` | `<Switch>` | 左右两端对齐行（左标签、右开关） | 下拉框选 `true/false` |
| `toggle.optionalLiteral` | `z.literal(x).optional()`（如 `barChart.variant: 'reportForecast'`、`keyValuePanel.titleIcon`） | `<Switch>`（开 = 写字面量，关 = 删键） | 中文标签直述开启效果 | 当成 `const` 误过滤或单选项下拉 |
| `enum.short` | 2–3 项短文案枚举（如 `align`、`density`、`layout`、`display`、`columns: 1\|2\|3`） | **分段切换（Segmented Control）** | 必选/可选明确标注「默认」态 | 藏进需要两次点击的下拉框 |
| `enum.long` | ≥ 4 项或长文案枚举（如 `variant`、`map`、`keyValuePanel.columns`） | `<Select>`（统一中文业务字典） | 支持恢复「默认」（删键） | 暴露英文枚举原始值 |
| `number.bounded` | `number` / `integer`（如 `height`、`maxWidth`、`min`、`max`） | 带单位后缀与 `min`/`max` 护栏的数值 `<Input>` | 越界输入即时提示中文边界，不写脏草稿 | 无单位无校验的自由文本 |
| `number.preset` | 有业务常用档位的度量（如 `layout.span`、`pieChart.ring`） | **常用预设分段 + 步进/数值微调** | 预设与精细调节双向同步 | 只给裸输入框让用户算比例 |
| `ref.pageFilter` | `filterIdRefZ`（如 `filterGroup.filterId`） | **页面筛选器 `<Select>`** | 自动读取当前页面 `filters[]`，展示中文 `label` | 裸文本框手敲 `filterId` |
| `ref.tab` | `tabIdRefZ`（如 `tabContainer.defaultTab`） | **页签 `<Select>`** | 自动读取当前组件 `props.tabs[]`，展示页签 `label` | 裸文本框手敲 `tabId` |
| `ref.dataField` | `fieldBindingZ` + 角色标注（`dimension` / `measure` / `any`） | **字段选择器 `<Select>`**（支持保留高级绑定） | 自动读取对应 `dataSlot` 的结果字段契约，按角色过滤并展示字段中文 `label` | 裸文本框手敲字段 id 或误混维度/度量 |
| `ref.pageAsset` | `pageHrefZ`（如表格列/按钮跳转目标） | **页面目录 `<Select>`**（目录不可用时降级可输入） | 读取平台页面资产目录，展示页面名与 ID | 强制手背路径 |
| `format.valuePreset` | `valueFormatPresetZ` | **数值格式 `<Select>`**（共用 `VALUE_FORMAT_LABELS`） | 按语义分组（数字/万亿/金额/百分比/日期） | 各组件各自维护残缺格式表 |
| `collection.ordered` | 有序结构数组（列、系列、指标行、页签、条目、子组件） | **声明式 `CollectionEditor` 钻取骨架** | 遵循 4.2 统一集合操作语法 | 各组件手写不同风格的列表与按钮 |
| `condition.visibility` | `visibleWhen` / `enabledWhen` / `rowVisibleWhen` | 底部「显示条件」单层钻取 + 规则编辑器 | 读取页面 `filters[]` 构建结构化条件 | 直接暴露大段 JSON 文本框 |
| `action.interaction` | `action` / `actions` / 列点击交互 | 结构化动作选择器（无动作 / 联动筛选 / 跳转页面 / 详情浮层） | 与 `ref.pageFilter`、`ref.pageAsset` 复用同一候选源 | 裸 JSON 编辑 |

### 4.2 跨组件 6 类统一操作语法（Canonical Interaction Grammar）

20 类组件中跨组件复用的高频交互，强制收口为 6 套唯一交互范式，所有组件只能插槽式接入：

1. **标题与身份**：有标题组件统一在检查器顶部「组件标题」区域编辑（Enter / 失焦提交、动态引用显式提醒）；无标题组件（`button`、`filterGroup`）统一不渲染标题框。
2. **布局与宽度**：可调宽组件统一在「样式 → 布局宽度」提供常用比例预设与列宽步进器，并与搭建画布快捷浮条共用同一套比例语义；锁定全宽组件（`iocHeader`）统一隐藏宽度控件。
3. **有序集合项管理（统一 `CollectionEditor` 骨架）**：以下 8 类有序集合统一使用同一套交互原语，消除风格割裂：
   - `table.columns`、`barChart.series`、`lineChart.series`、`metricCard.rows/secondaryRows`、`tabContainer.tabs`、`iocHeader.components`、`compositeCard.components`、`keyValuePanel.items` / `categoryBreakdown.columns`。
   - **统一交互约定**：
     - 扁平项列表（左主标题 + 右状态摘要与 `›`）；
     - 排序统一放在行内右侧 `↑ / ↓`（首末项自动禁用；受 `filterLayout: "toolbar"` 等分组边界约束时自动按组锁边界）；
     - 点击项单层钻入详情页，顶部统一 `‹ 返回<集合名>` 或层级面包屑；
     - 增/删动作受 Schema 约束驱动（自动识别 `.min(1)`，仅剩最后一项时禁用删除并给提示）。
4. **取值来源与格式化**：所有支持「数据列 / 固定值」的数值位（柱/折/饼/地图/仪表盘）统一使用「数据列 / 固定值」分段切换 + `ref.dataField` 字段选择器 + 同一套格式/单位/币种器；纯字段绑定组件（指标卡、排行卡、分类明细、键值对）共用同一套字段选择器。
5. **条件与高级交互**：显隐/执行条件、置顶汇总行等低频结构统一收口到「样式」底部钻取入口，并以状态摘要计数提示（如 `已设 2 项 ›`）。
6. **只读保留配置（Tier 3）**：任意组件存在已配置的 `protected` 字段时，统一汇总在底部「已保留配置（N 项）›」，钻入后用中文名称 + 一句话业务说明明确告知“修改常规属性时将原样无损保留”。

### 4.3 统一读写 Lens 管道

收敛目前分散在 `property-edit.ts`、`schema-editor.ts`、`document-edit.ts`、`chart-value-edit.ts` 中的多套读写实现，为所有映射单元建立统一接口：

- `read(draft, locator)`：从工作副本读取规范态值与动态引用标记；
- `resolveOptions(draft, locator)`：基于当前工作副本动态派生候选集（筛选器、页签、数据槽字段、目标页）；
- `write(draft, locator, nextValue)`：在深克隆副本上原子改写，必要时提升 `schemaVersion` 至 `versionPolicy.current`，统一经 `projectCanvasDraft` + `@metriccanvas/page` 的 `validate()` 校验，失败原样返回中文错误且不污染当前工作副本。

---

## 5. 机制三：交互设计最优性证明体系

在产品工程中，“交互设计最优”指**在明确产品约束下的帕累托最优，并持续接受量化预算与真实行为反证**。

### 5.1 锚定 MetricCanvas 的 4 项核心约束

1. **AI 生成初稿 + 人工精细微调**：侧边栏服务于“快速微调与确认”，而非从零拼装底层 ECharts JSON；
2. **画布视觉优先**：侧边栏位于右侧窄栏，必须保证所见即所得，不得遮挡画布主体；
3. **20 类异构组件**：跨组件操作必须低认知负荷、高迁移率；
4. **面向业务/分析用户**：禁止暴露协议术语、内部 ID 或裸 JSON 文本框作为主路径。

### 5.2 先验结构证明：设计决策对照淘汰矩阵

任何侧边栏顶层交互结构变更，都须按本矩阵与主流备选方案对照，证明其满足帕累托最优：

| 评估维度 | **现行架构：画布直选 + 双分页（样式/数据）+ 单层钻取** | 备选 A：全量平铺长表单 | 备选 B：多层嵌套折叠手风琴 | 备选 C：大弹窗全量配置 |
|---|---|---|---|---|
| **画布遮挡率** | **0%**（不遮挡，改完即看画布） | 0% | 0% | 高（遮挡 50%+ 画布，破坏实时反馈） |
| **首屏认知负荷** | **低**（高频主控 ≤ 8 项，低频钻取/收口） | 极高（滚动 3–5 屏，高频项被淹没） | 中高（展开后失控，窄栏缩进挤压） | 中（脱离画布上下文） |
| **最大导航深度** | **严格 ≤ 2 层**（主面板 → 单层钻取 + 面包屑返回） | 1 层（但纵向迷失） | ≥ 3 层（嵌套展开难以回溯） | 2–3 层（弹窗内再嵌套 Tab） |
| **复杂集合编辑可读性** | **高**（列表概览 + 聚焦单项完整编辑） | 极差（列表项内嵌大表单） | 差（窄栏内多级边框拥挤） | 较高（但牺牲实时预览） |
| **综合结论** | **四项约束下帕累托最优** | 淘汰 | 淘汰 | 仅用于独立跨组件数据工作室（DataSource Studio） |

### 5.3 工程硬预算：20 类组件 Kitchen-Sink 浏览器自动化体检

在 `apps/platform/tests/workbench/` 维护一份覆盖全部 20 类组件的 **Kitchen-Sink 验收页**，在 Playwright 中对 20 类组件逐一执行 5 项硬门槛断言：

1. **路径步数预算（KLM 原则）**：高频修改（改标题、调宽度、换形态、调列/系列/页签/控件顺序、改取值来源、开关页头控件）必须满足 **点击步数 ≤ 3 步**。
2. **零打断实时热更新**：修改纯展示属性走引擎原地热更新（[document-hot-patch.ts](../../packages/engine/runtime-ui/src/surface/document-hot-patch.ts)），断言 **0 次冗余 DQE 请求、0 整页重载闪烁、当前筛选/分页/激活页签 0 丢失**。
3. **所见即所得（WYSIWYG）闭环**：每类组件至少执行 1 项外观修改 + 1 项核心结构/数据修改，**同时断言画布 DOM 渲染态即时变化 + 保存后页面文档一致 + Undo 后画布立刻还原**。
4. **窄栏空间与可读性红线**：侧边栏 **0 横向滚动溢出**（`scrollWidth <= clientWidth + 1`）、首屏主控数量克制、**0 裸英文键名/枚举**、**0 Console/PageError**、所有交互控件具备可访问 `label` 与键盘可达性。
5. **容错与防误操作**：非法输入 100% 给出可读中文反馈且不丢失用户输入；动态标题覆写前明确警示；任何修改均支持多步 Undo / Redo。

### 5.4 高频业务任务可用性基准（Task-Based Benchmark）

每当侧边栏做大版本改版或新增核心编辑能力时，围绕真实业务页（IOC 驾驶舱、经营分析报表、明细下钻页）执行 **15 个代表性微调任务**（覆盖页头与筛选、表格列与跳转、图表系列与参考线、指标卡与口径、容器父子结构、显隐条件、字段重绑），度量 4 项实证指标：

| 指标 | 定义 | 目标阈值 |
|---|---|---|
| **无引导首次完成率** | 不查文档、不切 JSON 抽屉、不重新发 AI 对话直接完成的比例 | **≥ 90%** |
| **JSON / AI 逃逸率** | 任务过程中被迫打开 JSON 抽屉或改用 AI 对话代改的比例 | **≤ 5%** |
| **单任务主观难度分（SEQ）** | 每项任务完成后 1–7 分即时评分（7 分最轻松） | **均值 ≥ 5.5 / 7** |
| **跨组件迁移率** | 学会 2 个组件（如表格 + 柱图）后，零指导完成其余组件同类操作的成功率 | **≥ 90%**（直接验证操作习惯一致性） |

### 5.5 生产态“逃逸与反悔”反证闭环（持续逼近最优）

在工作台采集极轻量、完全脱敏的结构级交互信号（不含任何业务数据与文本内容），用真实用户行为持续反证设计假设：

1. **逃逸信号（Escape Signal）**：用户选中组件打开侧边栏，**未提交任何修改即转去打开 JSON 抽屉或发起 AI 改图指令** → 按 `(componentType, 后续 diff 改动的 fieldKey)` 聚合，直接定位最高优先级的覆盖缺口或体验卡点。
2. **瞬时反悔信号（Immediate Undo Signal）**：修改某字段后 **5 秒内立刻触发 Undo** → 高发字段直接触发文案清晰度、预览预期偏差或控件防误触复核。
3. **`protected` → `compiled/collection` 客观晋升机制**：某只读保留字段连续周期命中高逃逸率，即可作为客观数据依据排期晋升为侧边栏一等编辑能力，杜绝拍脑袋堆砌低频表单。

---

## 6. 分阶段实施路线（评审通过后执行）

| 阶段 | 核心交付 | 退出门禁 |
|---|---|---|
| **Phase 1：建契约底座、锁基线、清静默缺口** | 1. `packages/page` 新增字段语义 `z.registry()` 与纯领域 `ComponentFieldManifest`（经 `internal-design.ts` 导出）；<br/>2. `apps/platform` 取消全局 `TIER2_COMPOSITE_KEYS`，落地 `Record<keyof Props, FieldBinding>` 穷尽账本、语义控件编译器与覆盖率单向棘轮（存量高阶字段先显式记为 `protected`）；<br/>3. 顺手修复已审计出的 4 处缺口：`keyValuePanel.columns`、`rankingCard/rankingDetailCard.valueField`、`filterGroup.filterId` / `tabContainer.defaultTab` 上下文下拉、`barChart.variant` 可选特性开关；<br/>4. 升级 `schema-editor.test.ts` 为 20 类全可编辑字段往返矩阵 | `pnpm verify:fast`、`pnpm test:page`、`pnpm test:platform`、`pnpm --filter platform check`、`pnpm authoring:contracts:check` |
| **Phase 2：统一集合钻取骨架与 20 类浏览器体检** | 1. 抽出统一 `CollectionEditor` 骨架与读写 Lens，拉齐表格列、图表系列、指标行、页签、页头控件、复合卡子组件、键值对条目、分类明细列的列表/排序/钻取/边界增删体验；<br/>2. 补齐控件 `data-field-binding` DOM 探针；<br/>3. 新增 20 类组件 Kitchen-Sink Playwright 验收（步数预算、零重查热更新、WYSIWYG、0 溢出、0 裸英文） | 同上 + Platform 全量浏览器 suite + `pnpm complexity:check` |
| **Phase 3：按任务基准与逃逸信号持续晋升** | 1. 落地 15 项高频业务任务基准清单；<br/>2. 接入轻量脱敏逃逸/瞬时撤回统计（可选由集成门户开关）；<br/>3. 按逃逸热力逐批将高价值 `protected` 字段晋升为 `compiled` / `collection` 并自动收紧棘轮 | 每次晋升同步收紧覆盖率棘轮台账并补充往返与浏览器回归 |

---

## 7. 已确认拍板结论（2026-12-23）

以下 4 项裁决已由用户确认并正式写入 [ADR-0134](../adr/0134-platform-inspector-semantic-mapping-and-governance.md)：

1. **边界裁决**：`packages/page` 经 `z.registry()` + `internal-design.ts` 输出纯领域 `ComponentFieldManifest`，`apps/platform` 承担全部 UI 控件映射与覆盖棘轮。
2. **存量策略**：Phase 1 先以按组件字段级账本 + 覆盖率单向棘轮锁住全量 203 个字段（存量高阶复杂配置先显式归 `protected` 并展示保留提示），同步修复已查出的 4 处缺口。
3. **语义控件表与集合骨架**：全面采纳第 4.1 节的 `SemanticKind` → 控件确定性选型规则（引用下拉、2–3 项短枚举分段切换、可选单值 `literal` 开关），并在 Phase 2 抽出统一 `CollectionEditor` 骨架。
4. **ADR 与脱敏反证信号**：已先行沉淀为正式 ADR-0134；Phase 3 的逃逸/瞬时 Undo 脱敏信号保留为**默认关闭的可选端口**（平台零强依赖外部埋点服务）。
