# MetricCanvas 系统性国际化架构与清零实施方案

状态：Wave 1–4 已在隔离工作树（`feat/systematic-i18n`）落地并通过本地校验，待评审合入
日期：2026-12-08
前置决策：[ADR-0133（页面顶层可选 `i18n` 与纯引擎格式化）](../adr/0133-page-i18n-and-engine-localization.md)
适用协议基线：`page-i18n` 引入于 `6.143`，当前页面协议版本 `6.147`（真源 `packages/page/src/version-bounds.ts`）

---

## 1. 背景与根因分析

首期国际化（`ADR-0133`）已打通页面 JSON 顶层 `i18n` 物化、常用 BI 词表、数值 K/M/B 缩放、部分组件文案与 `metriccanvas-local-authoring` 的 `i18n-page.mjs` 工具链。但在真实接入英文场景时，仍暴露出弹窗、头部下拉框、部分中文单位（如 `位`）、导出文件、错误态和后端候选值仍残留中文的问题。

这些缺口**不是「漏改了几个组件」的零星 Bug，而是 4 个结构性断层所致**：

1. **基础 UI 原语层与引擎 `locale` 上下文断开**：`@metriccanvas/ui` 作为无领域基础原语包（零依赖 `@metriccanvas/page`，受 `pnpm architecture:check` 强制约束），目前完全没有自己的 `locale` 上下文。`RuntimeSurface` 只在 `engine/widgets` 注入了 `RUNTIME_LOCALE_CONTEXT`，导致 `Selection`、`RangePicker`、`DatePicker`、`Empty`、`Alert`、`Pagination`、`Dropdown` 等基础控件全部退回硬编码中文；靠业务调用方逐个透传十几个文案 prop 不可持续。
2. **单位本地化采用静态笛卡尔积枚举**：`packages/page/src/i18n/units.ts` 目前手工穷举 `SCALED_DISPLAY_UNIT_EN`（`万个/万家/万人/万核/亿元/万美元/...`），且量词表缺少 `位` 等常见单位；每新增一个业务单位都要手写多条缩放组合，且个别组件（如 `TableHeaderFilter`、`workbook-numeric-cell`）绕过了统一单位解析入口。
3. **文案、错误态与导出缺乏统一收口层**：部分组件内联三元判断（`en ? '...' : '...'`），部分模块保留独立静态中文表（如 `metric-definition/messages.ts`），纯逻辑层（期间校验、导航输入、数据快照状态、Excel/PDF 导出编码）直接拼接中文字符串并透出到 UI 或导出文件，形成多点维护负担。
4. **缺少机器级防回退护栏**：目前没有静态扫描门禁拦截渲染组件新增硬编码中文，也没有测试校验「页面 Schema 新增展示字段必须同步接入 `traverse.ts`」。如果不先立护栏，后续新功能和新组件会持续引入新的未国际化文本。

---

## 2. 设计原则与边界

1. **Schema 零新增**：完全复用 `ADR-0133` 的页面顶层 `i18n` 结构，不扩展页面协议字段，不改变存量页面 JSON 兼容性。
2. **严守包依赖方向（`0` 跨层、`0` 循环、`0` 深路径）**：严格遵守 [ARCHITECTURE.md](../../ARCHITECTURE.md) 与 [architecture-ratchet.md](../agents/architecture-ratchet.md)，`@metriccanvas/ui` 保持零领域依赖；`@metriccanvas/page` 与 `@metriccanvas/data-execution` 保持纯逻辑层零 Svelte 依赖。
3. **一处注册、全树继承、编译期穷尽**：运行时只在 `RuntimeSurface` 单点桥接语种；各层消费强类型消息键，杜绝组件内散写 `en ? ... : ...` 与静默漏键。
4. **轻指令、重护栏（Harness-First）**：将「禁止散落硬编码中文」「Schema 字段遍历完整」「英文渲染与导出零残留中文」固化为自动化门禁与契约测试，而不是靠人工记忆。
5. **Embed 体积与 CORS 安全**：不引入第三方重型 i18n 运行时库，保持 Embed 单 JS `≤ 1,000,000` 字节；网关透传请求头采用显式可控策略，避免意外破坏既有集成应用的 CORS 预检配置。

---

## 3. 系统性架构方案（五大统一机制）

### 3.1 页面整体架构与国际化语料关联

```mermaid
flowchart LR
    Locale["集成应用传入 locale"] --> RS["RuntimeSurface 统一运行时"]

    subgraph PageCorpus["页面静态语料（标题 / 列名 / 指标名 / 单位）"]
        PJson["页面 JSON 顶层 i18n (overrides > messages)"]
        PBuiltin["@metriccanvas/page 内置通用词表 + 组合单位引擎"]
    end

    subgraph EngineCorpus["引擎内置语料（交互壳 / 弹窗 / 报错 / 导出）"]
        EUi["@metriccanvas/page EngineUiMessages"]
        UUi["@metriccanvas/ui UiMessages"]
    end

    subgraph DynamicCorpus["动态数据语料（业务行 / 候选值 / 口径）"]
        GW["dataGateway (DQE / 候选值 / 指标定义)"]
        Host["displayDictionaries + aiSummary"]
    end

    PJson --> Mat["localizePageDocument 物化副本"]
    PBuiltin --> Mat
    Mat -->|"已本地化的页面结构"| RS
    EUi -->|"RUNTIME_LOCALE_CONTEXT"| RS
    UUi -->|"UI_LOCALE_CONTEXT"| RS
    GW -->|"按 locale 返回业务数据"| RS
    Host -->|"按 locale 返回字典与摘要"| RS
    RS --> Out["页面渲染 + 导出 (XLSX / PDF / PNG)"]
```

### 3.2 组件与国际化语料关联

```mermaid
flowchart TB
    RS["RuntimeSurface（单点注入 locale）"]

    RS -->|"物化后的 props / declaration（组件不查页面 i18n）"| BizComp
    RS -->|"RUNTIME_LOCALE_CONTEXT"| EngHook["widgets: useUiMessages() + formatting/*"]
    RS -->|"UI_LOCALE_CONTEXT (setUiLocale)"| UiHook["ui: useUiMessages()"]

    subgraph BizComp["业务组件与运行时浮层（只消费，不维护词典）"]
        W["纯渲染组件 (MetricCard / Table / Chart / RankingDetail)"]
        F["筛选与浮层 (FilterBar / TableHeaderFilter / MetricDefinitionPopover)"]
    end

    subgraph UiComp["基础原语组件 (@metriccanvas/ui)"]
        U["Selection / RangePicker / DatePicker / Empty / Alert / Pagination"]
    end

    EngHook -->|"交互壳文案 + 数值/单位格式化 + 错误映射"| W
    EngHook -->|"筛选提示 + 气泡标签 + 错误映射"| F
    W -->|"直接组合（零文案 prop 透传）"| U
    F -->|"直接组合（零文案 prop 透传）"| U
    UiHook -->|"请选择 / 全选 / 单位 / 确定取消 / 日历年月"| U
```

> **核心边界**：前端框架语料仅维护在两处（`packages/ui/src/shared/messages.ts` 与 `packages/page/src/i18n/`），非组件树链路（导出编码器与数据网关）显式传入冻结或当前 `locale`。

### 机制一：`@metriccanvas/ui` 原语级 Locale Context（一次桥接，全原语自动切换）

- **落点**：在 `packages/ui/src/shared/` 新增 `locale.ts`（归一化 `zh-CN` / `en-US`、`UI_LOCALE_CONTEXT`、`setUiLocale(reader)`、`useUiLocale(explicit?)`）与 `messages.ts`（强类型 `UiMessages` 字典，含 `zh-CN` 与 `en-US` 全量键），并从 `packages/ui/src/index.ts` 显式导出 `setUiLocale`、`useUiLocale`、`type UiLocaleReader`。
- **单点桥接**：`packages/engine/runtime-ui/src/surface/runtime-contexts.ts` 在 `registerSurfaceContexts` 中调用一次 `setUiLocale(wiring.getLocale)`，与现有 `RUNTIME_LOCALE_CONTEXT` 保持同一响应式真源。
- **原语全面去硬编码**：
  - `Selection.svelte`（搜索占位符、全选、清空、重试、加载中/加载更多、无候选项、无障碍标签）
  - `RangePicker.svelte`（全部、不限、范围连接符、下限/至/上限、`单位：` / `Unit:`、取消/确定、数字校验提示）
  - `DatePicker.svelte` 与 `calendar.ts`（输入占位符、年月标题与季度格式化、星期表头 `Sun..Sat` / `日..六`、月份格 `Jan..Dec` / `1月..12月`、年季/边界校验提示）
  - `Empty.svelte`、`Alert.svelte`、`Pagination.svelte`、`Dropdown.svelte`、`MultiSelect.svelte`、`TreeSelect.svelte`、`Dialog.svelte`、`Drawer.svelte`、`Tabs.svelte`
- **独立使用兼容**：所有原语支持可选 `locale?: string` prop；省略时读取 `UI_LOCALE_CONTEXT`，脱离运行时上下文时安全回退 `zh-CN`，保证单包测试与独立复用零破坏。

### 机制二：组合式单位解析引擎（根治「个 / 位 / 天 / 万X」手工穷举）

升级 `packages/page/src/i18n/units.ts`，把手工枚举表改为**规则驱动的组合解析器**：

1. **三张正交基表（单源维护）**：
   - **缩放前缀表** `CHINESE_SCALE_PREFIX_EN`：`千 → K`、`万 → 10K`、`百万 → M`、`亿 → 100M`、`十亿 → B`（按前缀长度降序匹配）。
   - **英文隐藏量词闭集** `ENGLISH_HIDDEN_QUANTIFIERS`：保留 `个`、`家`、`户`、`条`、`人`、`次`，补充 `位`、`台`、`名`、`笔`、`单`、`件`、`项`、`座`、`套`（具体业务量词闭集在开工前一次审定，后续只需往这一张集合加 1 个字）。
   - **标准计量单位表** `ENGLISH_UNIT_MAP`：保留 `天 → d`、`分钟 → min`、`小时 → h`、`核 → cores`、`卡 → cards`、`元 → CNY`、`美元 → USD`、`P → p`、`%`，补充 `秒 → s`、`周 → wk`、`月 → mo`、`年 → yr`；同时透传标准字节/速率正则 `Bytes/KB/MB/GB/bps/B/s`。
2. **组合解析规则 `localizeDisplayUnit(unit, locale, fallbackMessages)`**：
   - 精确命中隐藏量词 → 返回 `""`；精确命中标准单位或字节速率 → 返回映射值；
   - 拆分 `[scalePrefix][baseUnit]`（例如 `万位` → `万` + `位`，`万核` → `万` + `核`，`亿元` → `亿` + `元`）：
     - 若 `baseUnit` 为空或在隐藏量词闭集中 → 仅返回缩放英文（`万位 → 10K`、`万个 → 10K`）；
     - 若 `baseUnit` 命中标准单位或页面 `fallbackMessages` → 返回 `${scaleEn} ${baseEn}`（`万核 → 10K cores`、`亿元 → 100M CNY`、`千分钟 → K min`）；
   - 未命中内置规则 → 查页面 `fallbackMessages[trimmed]`，仍缺失则原样回退（且由 `i18n-page.mjs check` 静态检出）。
3. **统一所有单位消费点**：
   - 修复 `packages/engine/widgets/src/components/metric-card/metric-card-model.ts` 中 `change.unit` 未返回 `fieldUnitText` 本地化结果的问题；
   - 修复 `packages/engine/widgets/src/components/table/filter/TableHeaderFilter.svelte` 的 `rangeUnit()` 硬编码 `'元'` / `'数值'`，统一改为走 `localizeDisplayUnit` + `EngineUiMessages`；
   - 同步 `packages/engine/runtime-ui/src/table/export/workbook-numeric-cell.ts` 的 `rawScaleUnit` 与 `numericScale` 全部走同一套 `locale` 单位规则。

### 机制三：强类型分域引擎词典 + 结构化错误本地化层

1. **分域强类型词典（`packages/page/src/i18n/builtin-glossary.ts` 拆分内聚）**：
   - 将 `EngineUiMessages` 按域组织为强类型键表（覆盖 `common` / `filter` / `table` / `metric` / `ranking` / `aiSummary` / `export` / `status` / `period` / `a11y` / `authoring`），并增加带参数的模板工具 `formatUiMessage(template, ...args)`（或命名槽位 `{count}` / `{total}`）。
   - 编译期以 `Record<EngineUiMessageKey, string>` 强制 `ZH_CN` 与 `EN_US` 键集完全一致，未来扩充新语种只需新增一份映射对象。
   - **消除组件内散落的 `en ? ... : ...`**：收口 `IocHeader`、`TablePagination`、`TableToolbar`、`ReportHeaderView`、`SurfacePageContent`、`SurfaceStatusView` 中零散的英文三元字面量，全部改为消费 `useUiMessages()`。
   - **收口业务组件与浮层**：
     - `MetricDefinitionPopover.svelte` 全面接入 `useUiMessages()`，移除硬编码中文的 `packages/engine/runtime-ui/src/metric-definition/messages.ts`；
     - `FilterBar.svelte`（`请选择${enumName}` / `全部${enumName}` / `appliedAmountRange(..., locale)` / `等待合法币种选择`）、`FilterConfirmation.svelte`、`NumberRangeFilter.svelte`、`TimeRangeFilter.svelte`、`PeriodFilter.svelte`、`ModeTimeRangeFilter.svelte`、`HierarchyFilter.svelte`、`HierarchyTreeFilter.svelte`、`DimensionFilter.svelte`、`FilterGroup.svelte`；
     - `RankingDetailCard.svelte`（`：`/`（环比：...）`/`归因明细（N）`）、`ProgressRing.svelte`（默认 `'完成率'`）、`Table.svelte` / `TableExpandButton.svelte` / `TableHeader.svelte` / `TableBody.svelte` / `TableHeaderFilter.svelte` / `ColumnCandidateOptions.svelte`、`AiSummaryView.svelte`、`SemanticHtml.svelte`、`SurfaceDetailModal.svelte`、`report-date-header.ts`、`period-filter.ts`（`periodRangeLabel(range, locale)`）。
2. **结构化错误码与边界提示本地化**：
   - 在 `packages/page/src/i18n/errors.ts` 提供统一错误本地化映射 `localizeRuntimeMessage(code, params, locale)`：
     - 覆盖 `widget-host-state.ts`（查询暂不可用、登录失效、查询失败、部分数据条数提示）、`table/controller-context.ts`（比较期/关联/多来源加载失败）、`table/controller-candidates.ts`（父级定位失败）；
     - 覆盖期间与时间边界校验（`period-comparison.ts`、`period-facts.ts`、`time-filter-boundary.ts`、`time-controls.ts`、`finalization-default.ts`、`amount-filter.ts`）与导航/输入校验（`navigate.ts`、`navigation-inputs.ts`、`ioc-region-default.ts`、`version-error.ts`）。
   - 纯逻辑函数可保留默认中文 `message` 以兼容日志与历史单测，同时附带稳定 `code`（与可选 `params`），UI 展示边界按 `activeLocale` 渲染对应语种提示。

### 机制四：导出全链路冻结上下文 + 数据网关 `locale` 透传与缓存隔离

1. **统一导出语种上下文（`ExportLocaleContext`）**：
   - 在 `packages/engine/runtime-ui/src/surface/export-controller.ts` 触发导出瞬间冻结 `locale`，并将 `locale` 显式传入：
     - **Excel 导出**：`table/export/task.ts` → `workbook.ts` → `workbook-sheet.ts` → `workbook-numeric-cell.ts` → `workbook-hierarchy.ts` → `hierarchy.ts`，全面覆盖数字缩放档位（`K/M/B`、`¥/$`、`p`）、列标题单位括号（英文 `Title (unit)` / `Title (Raw)`，中文 `标题（单位）` / `标题（原值）`）、默认序号列、默认文件名/Sheet 名、空子表占位、以及异常说明 Sheet 表头与正文。
     - **Report PDF / PNG 导出**：`report-export-context.ts`、`report-pdf-client.ts`、`export-controller.ts` 的默认按钮文案、默认文件名、实时进度提示（`Generating PDF (1/3 pages)...` / `Generating image (50%)...`）与失败提示。
2. **数据网关 `locale` 透传与语种缓存隔离**：
   - **调用链透传**：`PageLifecycleController`、`DataOrchestrator`、`DimensionValuesLoader`、`filter-candidates.ts`、`MetricDefinitionLayer` 统一读取当前 `activeLocale`，透传至：
     - `DataGateway.fetchData(query, { ...diagnosticContext, locale }, signal)`
     - `DimensionValuesGateway.fetchDimensionValues(dimension, { ...options, locale })`
     - `FilterCandidatesGateway.fetchFilterCandidates({ ...request, locale }, { signal })`
     - `MetricDefinitionsGateway.fetchMetricDefinitions(codes, { signal, locale })`
   - **DQE 网关头透传策略（CORS 安全）**：在 `DqeGatewayConfig` 中提供可选 `localeHeader?: string | ((locale: string) => Record<string, string>)`（缺省不强塞未声明的自定义头，避免破坏既有跨域集成应用预检；集成应用传 `localeHeader: 'lang'` 或自定义映射函数即可由引擎自动随每次请求附带，无需每次切语言重建 `dataGateway`）。
   - **按 `locale` 缓存隔离与热切换重取**：
     - 编排器数据缓存、维度候选值缓存、`MetricDefinitionLayer` 缓存键并入归一化后的 `locale`；
     - 当集成应用调用 `update({ locale })` 发生实质语种切换时，保持当前筛选值、Tab 与弹窗会话不重置，同时取消旧语种在途请求并按新语种重新刷新后端依赖的数据/候选/指标定义（仅对 `query` / 外部端口触发，`inline` 纯静态页零额外请求）。
   - **AI 总结英文指令**：`packages/engine/runtime-ui/src/ai-summary/runtime/input.ts` 在 `isEnglishLocale(locale)` 时追加目标语种输出约束，确保模型输出与界面语种一致。

### 机制五：Schema 驱动遍历完整性 + 机器级防回退护栏

彻底避免以后「改一个新组件漏一个中文」或「加一个新 Schema 字段忘了翻译」：

1. **补齐并锁死页面文档遍历（`packages/page/src/i18n/traverse.ts`）**：
   - 补齐已确认遗漏的 `iocHeader.filterRows[].title` 与 `filters[].hierarchy[].label`；
   - 全面对照 `contracts/metriccanvas/page/schema.authoring.json` 审计所有展示型字符串节点（如 `detailViews`、各组件扩展文案、tooltip/legend/header 等）。
   - **新增契约测试（`packages/page/tests/i18n-traverse-coverage.test.ts`）**：自动递归读取 `schema.authoring.json` 中全部 `type: "string"` 字段路径，断言每一条路径都必须显式出现在「`walkLocalizableTexts` 已遍历集合」或「显式审定的非本地化机器键白名单（`id`/`queryField`/`field`/`dimension`/`format`/`href`/`color` 等）」中。未来任何 Schema 演进新增展示字段，未更新 `traverse.ts` 时 `pnpm test:page` 直接报错。
2. **硬编码 CJK 单向棘轮门禁（`tools/scripts/check-i18n-literals.mjs`，注册为 `pnpm i18n:check` 并接入 `pnpm verify:fast`）**：
   - 扫描范围：`packages/ui/src`、`packages/engine/widgets/src`、`packages/engine/runtime-ui/src`、`packages/metric-canvas/src`。
   - 排除规则：源码注释、`font-family` CSS 声明、唯一词典真源白名单文件（`packages/ui/src/shared/messages.ts`、`packages/page/src/i18n/*`）、以及调试日志（`debugWarn` / `console.error`）。
   - 机制同 `pnpm complexity:check`：以台账记录当前存量（每完成一个 Wave 自动收紧台账），**严禁任何新增硬编码中文进入模板或用户可见提示**，Wave 2–4 完成后存量棘轮永久锁定为 `0`。
3. **英文全链路零中文残留冒烟回归**：
   - 在 `packages/engine/runtime-ui/tests/` 与 `packages/embed/tests/` 增加英文模式冒烟用例，对包含头部下拉框、金额区间弹框、日期日历、表格筛选、指标定义气泡、排名明细卡、AI 总结与 Excel 导出的综合页面传入 `locale: 'en-US'`，断言渲染 DOM 与导出工作簿零残留 CJK 字符。

---

## 4. 集成应用接入契约（变更前后对照）

集成应用始终遵循「**单入口传 `locale`，不在业务代码维护翻译词典**」原则：

| 接入项 | 当前现状 | 本方案落地后 |
|---|---|---|
| **挂载与热切换** | `mount(el, { document, dataGateway, locale: 'en-US' })` / `handle.update({ ...input, locale })` | **保持不变**，且切换 `locale` 时自动连动 `@metriccanvas/ui` 弹窗、下拉框、日历与导出 |
| **页面 JSON 资产** | 顶层可选 `i18n.locales['en-US']`（`i18n-page.mjs` 生成） | **保持不变**；补齐 `filterRows[].title` / `hierarchy[].label` 提取与单位 `位` 等内置处理后，页面需手译词条更少 |
| **DQE 数据网关** | 集成应用须自行在切换语言时重建网关或手写闭包附带语言头 | 配置一次 `createDqeGateway({ endpoint, localeHeader: 'lang' })`（或自定义映射函数），引擎自动按当前 `locale` 透传并隔离缓存 |
| **自定义网关端口**（候选值 / 指标定义） | 引擎未透传 `locale`，须集成应用读全局状态 | 引擎自动在 `options.locale` / `request.locale` 传入当前归一化语种，并随热切换自动取消旧请求、重取新语种 |
| **展示字典 `displayDictionaries`** | 切语言时集成应用通过 `update({ locale, displayDictionaries })` 替换 | **保持不变**（热更新不重置会话） |
| **AI 总结 `aiSummary.generate`** | `contextInfo.locale` 已传入，但内置提示词为中文 | 内置指令同步适配目标语种，集成应用按 `contextInfo.locale` 转发即可 |
| **宿主自传文案**（`navigation.returnContext.label`、`filterEditing.reason`） | 集成应用按当前语种传入 | **保持不变** |

---

## 5. 分批实施路线与验收判据

> 每一批均遵守 [scoped-main-delivery](../../.agents/skills/scoped-main-delivery/SKILL.md)，提交前通过 `pnpm verify:fast` + 受影响定向单测。

### Wave 1：系统底座与护栏先行（架构奠基）
- **范围**：
  1. `packages/ui/src/shared/locale.ts` + `messages.ts`，根入口导出 `setUiLocale` / `useUiLocale`，在 `runtime-contexts.ts` 单点接入；
  2. `packages/page/src/i18n/units.ts` 升级为组合式单位解析器并补齐 `位` 等常见量词/单位，同步 `pnpm authoring:contracts`（含 `metriccanvas-local-authoring`）；
  3. 扩充 `packages/page/src/i18n/builtin-glossary.ts` 强类型 `EngineUiMessages` 与 `errors.ts` 结构化错误映射；
  4. 补齐 `packages/page/src/i18n/traverse.ts` 遗漏字段并落地 `i18n-traverse-coverage.test.ts`；
  5. 落地 `tools/scripts/check-i18n-literals.mjs`（`pnpm i18n:check`），建立存量台账并锁定只降不升。
- **验收**：`pnpm test:page`、`pnpm test:ui`、`pnpm test:engine`、`pnpm verify:fast`、`pnpm authoring:contracts:check` 全绿；组合单位（含 `位`/`万位`/`天`/`万元` 等）与 Schema 遍历覆盖单测 100% 通过。

### Wave 2：全量弹窗、下拉框、筛选栏与业务组件中文清零（核心可见面）
- **范围**：
  1. `@metriccanvas/ui` 全量原语（`Selection`、`RangePicker`、`DatePicker` + `calendar.ts`、`Empty`、`Alert`、`Pagination`、`Dropdown`、`MultiSelect`、`TreeSelect`、`Dialog`、`Drawer`、`Tabs`）接入 `useUiMessages()`；
  2. `runtime-ui` 筛选与浮层（`FilterBar`、`NumberRangeFilter`、`TimeRangeFilter`、`PeriodFilter`、`ModeTimeRangeFilter`、`DimensionFilter`、`HierarchyFilter`、`HierarchyTreeFilter`、`FilterConfirmation`、`FilterGroup`、`MetricDefinitionPopover`、`SurfaceDetailModal`、`report-date-header`、`widget-host-state`、`table/controller-*`）与期间/边界校验提示全面收口；
  3. `widgets` 业务组件（`RankingDetailCard`、`ProgressRing`、`metric-card-model`、`Table` / `TableHeader` / `TableBody` / `TableExpandButton` / `TableHeaderFilter` / `ColumnCandidateOptions`、`SemanticHtml`、`RankingCard` / `ReportHeader` 无障碍标签）与 `AiSummaryView` 全面收口，清理组件内零散 `en ? ... : ...` 三元写法；
  4. 收紧 `i18n:check` 存量台账（UI 渲染层清零）。
- **验收**：`pnpm test:ui`、`pnpm test:engine`、`pnpm check`、`pnpm i18n:check` 全绿；按 [verify-metriccanvas](../../.agents/skills/verify-metriccanvas/SKILL.md) 对 `locale: 'en-US'` 做关键交互（头部下拉、金额区间、日期日历、表头筛选、指标定义气泡）视觉与 DOM 零中文残留抽检。

### Wave 3：导出全链路国际化收口（Excel / PDF / PNG）
- **范围**：
  1. `table/export/workbook*.ts` 与 `hierarchy.ts` 全面接入冻结 `locale`（数字缩放、列单位括号与 `Raw`、默认 Sheet/文件名、空子表、异常说明 Sheet）；
  2. `report-export/*` 与 `surface/export-controller.ts` 默认按钮、文件名、导出进度与报错文案接入冻结 `locale`。
- **验收**：ExcelJS 读取验证英文模式导出 `.xlsx` 的 Sheet 名、列头、单元格格式与异常说明页零中文残留；Report PDF/PNG 导出单测与 `pnpm --filter @metriccanvas/embed build` 体积门禁通过。

### Wave 4：数据网关 `locale` 透传、缓存隔离与创作态收口
- **范围**：
  1. `PageLifecycleController` / `DataOrchestrator` / `DimensionValuesLoader` / `MetricDefinitionLayer` 全链路透传 `locale` 并按 `locale` 隔离缓存、热切换取消过期请求；
  2. `DqeGatewayConfig` 支持显式 `localeHeader` 配置透传；`aiSummary` 英文输出指令适配；
  3. （按需）`packages/metric-canvas` 搭建画布选框/操作条接入 `EngineUiMessages`；
  4. `i18n:check` 台账归零永久锁定并接入 `pnpm verify:fast`；更新 `packages/embed/README.md` 与 `docs/host-contract.md` 集成参数说明。
- **验收**：热切换 `locale` 重取与竞态取消单测通过；全仓 `pnpm i18n:check` 0 违规；`pnpm verify:fast` + `pnpm build:packages` + `pnpm packages:check` 全绿。

---

## 6. 已确认口径

1. **量词闭集口径**：`ENGLISH_HIDDEN_QUANTIFIERS` 在现有 `个/家/户/条/人/次` 基础上，补充 `位`、`台`、`名`、`笔`、`单`、`件`、`项`、`座`、`套`，英文下默认隐藏（个别需要保留的卡片可通过页面 `i18n.locales['en-US'].overrides` 局部覆盖）。
2. **推进顺序**：按 **Wave 1 → Wave 2 → Wave 3 → Wave 4** 依次在隔离工作树 `.worktrees/systematic-i18n` 内分批推进，每波独立 checkpoint 提交并运行本地门禁与定向单测。
