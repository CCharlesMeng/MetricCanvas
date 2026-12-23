# IOC 页头筛选顺序治理、`currencyFilter` 沉淀与 `[titleTip]` 对齐方案

基线日期：2026-12-23  
基线参考：`origin/main` `f8f21d851`（独立分支 `feat/ioc-header-order-and-currency`）  
状态：本仓 Wave 0–4 实施与本地全套验收已完成，待合入 PR（浏览器视觉抽检按需在 Playground 复验）。

---

## 1. 背景与已确认裁决

对照真实生产项目 `<operation-map-header>` 的逆向清单，当前 MetricCanvas 的 `iocHeader` 在**顺序约束、内置控件沉淀、标题提示布局**三方面存在直接冲突与盲区：

1. **币种与时间顺序冲突**：真实项目顺序为「仅看开关 → 币种 → 时间 → 其他筛选」；当前 `packages/page/src/lint/component-diagnostics/filter-rules.ts` 与 `tools/authoring-governance/relay-eval/score.ts` 把币种归入“其余维度（时间之后）”，按真实顺序书写会直接触发 `IOC_HEADER_FILTER_ORDER_MISMATCH`。
2. **新写法 `props.components` 脱管**：现行 `lintIocHeaderFilterOrder` 与 `lintIocHeaderFilterRowsPrimary` 只检查 `props.filterIds`，使用 `props.components`（`keyOfficeFilter` / `periodFilter` / `regionFilter` / `filterControl`）时完全跳过。
3. **币种尚未沉淀为内置子控件**：`regionFilter` / `periodFilter` / `keyOfficeFilter` 均支持一行声明，唯独币种仍需在顶层 `filters[]` 手写 6–8 行样板后再用 `filterControl` 引用。
4. **`[titleTip]` 位置与生产不一致**：`IocHeader.svelte` 中 `identity.description`（`presentation: "tooltip"`）渲染在 `tags` 与 `code` 之后，且在 `inline` 模式下强制 `flex-basis: 100%` 换行，未紧跟标题后、标签前。
5. **缺少例外出口**：当前 `lintPage` 将所有 `warnings` 视为硬阻断（`ok: false`），后半段业务筛选出现合理例外时无法放行。

已与用户确认的 **5 项核心裁决**：

| # | 裁决项 | 最终结论 |
|---|---|---|
| 1 | 顺序约束落位 | **运行时不做筛选自动重排**（保持声明数组即展示顺序，不破坏存量页面）；顺序仅在**创作期**通过 `page.lint` + Skill + Relay Eval 约束，**不放进 `page.validate`**（防止线上老页报错打不开），**`page.normalize` 不静默重排**（不覆盖用户明确提出的例外）。 |
| 2 | 1B 分级约束机制（前紧后松，不污染 Schema） | **前半段硬阻断（`warnings`，`ok: false`）**：`仅看类全局布尔开关 → 币种 → 时间 → 其他筛选`；<br>**后半段软提醒（`advisories`，不阻断 `ok`）**：`组织/客户/行业 → 业务属性 → 数值区间 → 列表排序/打标 → 其他尾部控件` 及常见同组次序。Skill 要求默认必须按提醒改顺；用户明确提出例外时可保留并说明原因。不往页面元数据新增 lint 豁免字段。 |
| 3 | 币种能力沉淀 | 新增 `iocHeader.props.components[]` 标准内置子控件 `type: "currencyFilter"`（Schema `6.153`），自动注入标准币种分段切换筛选，兼容旧 `filters[] + filterControl` 写法。 |
| 4 | 数值区间与去术语化 | 数值区间默认统一连续放在「业务属性之后、排序/打标与尾部控件之前」，特殊页走后半段软提醒例外。所有对外 Skill 文档、治理卡、Lint 提示一律使用具体控件名的大白话，**禁用抽象分组术语**。 |
| 5 | 运行时 `[titleTip]` 对齐 | 调整 `IocHeader.svelte`：当 `identity.description.presentation === "tooltip"` 时，紧跟 `<h1>` 标题之后、`tags` 之前呈现，且 `inline` 模式下不强制换行；`presentation: "inline"` 整行说明与静态导出保持原位置。 |

---

## 2. `currencyFilter` 协议设计（Schema `6.153`）

遵循 [`docs/agents/page-metadata-changes.md`](../agents/page-metadata-changes.md) 最小化声明原则。

### 2.1 最小完整声明

```json
{
  "id": "header",
  "type": "iocHeader",
  "layout": { "span": 12 },
  "props": {
    "identity": { "title": "经营总览" },
    "components": [
      { "id": "header-key-office", "type": "keyOfficeFilter" },
      { "id": "header-currency", "type": "currencyFilter" },
      { "id": "header-period", "type": "periodFilter" },
      { "id": "header-region", "type": "regionFilter" }
    ]
  }
}
```

可选覆写属性：

```json
{
  "id": "header-currency",
  "type": "currencyFilter",
  "props": {
    "label": "币种",
    "default": "USD",
    "options": [
      { "value": "CNY", "label": "人民币" },
      { "value": "USD", "label": "美元" },
      { "value": "EUR", "label": "欧元" }
    ]
  }
}
```

### 2.2 协议核对表

| 核对项 | 规格定义 |
|---|---|
| 业务含义 | IOC 页头标准币种分段切换控件，一行声明，无需在顶层 `filters[]` 重复手写 `dimension` 样板。 |
| 路径与基数 | `iocHeader.props.components[]` 新联合分支 `{ id: idZ, type: "currencyFilter", props?: currencyFilterPropsZ }`；与同层 `regionFilter` / `periodFilter` / `keyOfficeFilter` 对称，每页最多 1 个（由 `controlIdentityErrors` 拦截重复认领 `currency`）。 |
| 引用与所有者 | 自动注入运行态标准筛选 `id: "currency"`：`type: "dimension"`、`dimension: "currency"`、`label: props?.label ?? "币种"`、`display: "tabs"`、`selection: { mode: "single", required: true }`、`options: props?.options ?? [{ value: "CNY", label: "人民币" }, { value: "USD", label: "美元" }]`、`default: [props?.default ?? "CNY"]`。数据源与金额区间照常通过 `filterBindings.currency`、`units.filterId: "currency"`、`clearOnChangeOf: ["currency"]` 引用。 |
| 省略与空值 | `props` 整体可省略；`label` 省略默认 `"币种"`；`options` 省略默认 `CNY`/`USD` 两项；`default` 省略默认取 `options[0].value`（默认即 `"CNY"`）。空 `label` 或空 `options` 拒绝。 |
| 组合规则 | ① 禁止在顶层 `filters[]` 重复声明 `id: "currency"`（报 `IOC_HEADER_BUILTIN_FILTER_DUPLICATE`）；② 仍受 `props.components` 与 `props.filterIds` 互斥约束；③ 若显式传 `props.options`，须满足币种选项集合（含人民币与美元，沿用 `isCurrencyTokenOptionSet`）且 `default` 必须命中 `options[].value`；④ 仅允许声明在首分区 `iocHeader` 组件中（拒绝旧根级 `/iocHeader`）。 |
| 运行行为 | 复用现有 `FilterBar` + `DimensionFilter` + `currency-tabs.ts` 分段渲染（`币种 [ ￥ | $ ]`）；`header-shared-state.ts` 同步支持 `currency` 跨页语义槽承接；`sourceIocRegionDocument` 往返解析保持源文档简写不膨胀。 |
| 错误与版本 | `CURRENT_MINOR` 升至 `153`（`6.153`），新增能力 `ioc-header-currency-filter`（`minor: 153`, `legacyReadable: false`）；旧版本声明 `currencyFilter` 报能力下限错误，老页面手写 `filters.currency + filterControl/filterIds` 100% 兼容。 |

---

## 3. 页头顺序单一真源与 1B 分级规则

### 3.1 唯一推荐顺序（对外与 Skill 统一口径，零抽象术语）

> **仅看开关 → 币种 → 时间 → 组织/客户/行业（产业、区域、客户分类、行业、拓展部、父子客户）→ 业务属性（活动类型、业务类型、跨BG、项目级别、超期状态、机会点阶段）→ 数值区间（预签金额、无接触天数、框架执行率、销毛率偏差等）→ 列表排序/打标（客户排序、是否突破、是否上量）→ 其他尾部控件（模型类型、激励策略、月份多选、模式切换）**
>
> *只排列页面实际用到的控件，缺项依次前移，不留空位。*

### 3.2 共享纯模块设计

新增 `packages/page/src/ioc/ioc-header-order.ts` 作为全仓唯一顺序真源，供以下消费者共同调用（消除 `filter-rules.ts` 与 `relay-eval/score.ts` 的双份漂移）：

- `packages/page/src/lint/component-diagnostics/filter-rules.ts`
- `tools/authoring-governance/relay-eval/score.ts`

核心能力：

1. **双口径提取主行筛选序列**：统一解析 `iocHeader.props.components[]`（支持 `keyOfficeFilter` / `currencyFilter` / `periodFilter` / `regionFilter` / `filterControl`）和兼容 `iocHeader.props.filterIds[]`，并扣除已放入 `props.filterRows[]` 的筛选，确保新旧两种写法均受检。同步修复 `lintIocHeaderFilterRowsPrimary` 支持 `props.components`。
2. **第一级：硬阻断顺序（`warnings`，code: `IOC_HEADER_FILTER_ORDER_MISMATCH`，阻断 `ok: false`）**

   | 顺序槽 | 识别规则（结构特征确定，零误报） |
   |---|---|
   | `0` 仅看开关 | `type === "keyOfficeFilter"`；或顶层 `type === "boolean"` 且属于全局范围开关（命中 `key-office`/`key-national-only`/`key-rep-only`/Top100/含YW/中资出海/父客户视角/`仅看` 特征，或被查询绑定且**不属于**打标词表如「是否突破 / 是否上量」） |
   | `1` 币种 | `type === "currencyFilter"`；或 `isCurrencySwitcherFilter`（命中 `isCurrencyTokenOptionSet` 或被 `numberRange.units.filterId` 引用） |
   | `2` 时间 | `type === "periodFilter"`；或 `type === "timeRange"` / `type === "timePoint"` |
   | `3` 其他筛选 | 其余维度、数值区间、排序/打标、尾部控件 |

   - 任意相邻或跨项出现 `tier < maxTier` 即报 `IOC_HEADER_FILTER_ORDER_MISMATCH`。
   - 报错 `message` 与 `fixOptions` 直接指明具体控件名称及推荐排列数组（例如：“`币种` 应排在 `仅看重点国代` 之后、`统计期间` 之前”）。

3. **第二级：软提醒顺序（`advisories`，code: `IOC_HEADER_FILTER_ORDER_ADVISORY`，不阻断 `ok`）**

   - 仅检查「第 `0` 组多个仅看开关内部」及「第 `3` 组内部」的推荐相对次序：
     - **第 `0` 组内部**（命中已知词表时）：`Top100 → 重点国代 → 含YW客户 → 中资出海 → 父客户视角`；
     - **第 `3` 组内部**：
       1. 组织/客户/行业：`产业 → 区域/代表处（含 regionFilter） → 客户分类/NA类型 → 行业 → 拓展部 → 父子客户`
       2. 业务属性：`活动类型 → 业务类型 → 跨BG → 项目级别 → 超期状态 → 机会点阶段`
       3. 数值区间：全部 `type: "numberRange"`（连续放在一起）
       4. 列表排序/打标：`客户排序 → 是否突破 → 是否上量`
       5. 尾部控件：`模型类型 → 激励策略 → 月份多选（含 candidateWindow） → 模式切换`
   - **宽容原则**：未命中已知结构特征或关键词的自定义业务维度，不参与后半段倒置判定，避免误杀。

4. **`TableLintReport` 向后兼容扩展**：
   - 保持 `ok: warnings.length === 0` 语义不变；
   - 新增 `advisories: TableLintFinding[]`（与 `warnings`、`runtimePreconditions` 同级，`severity: 'advisory'`），`advisories` 非空时 `ok` 仍为 `true`；
   - 创作工具链（`dry-run.ts`、`authoring-tolerance.ts`、`governance-operations.ts`、`profile-tool-cli.ts`）透传 `advisories`，供 Skill / AI 消费，但不触发阻断态。

---

## 4. 运行时 `[titleTip]` 布局对齐

改动范围限定在 `packages/engine/runtime-ui/src/ioc-header/IocHeader.svelte`（纯展示模板与样式，零 Schema 变更）：

1. 当 `model.description && !staticView && model.description.presentation === 'tooltip'` 时，将 `<details class="description title-tip" data-mc-view-control>` 移入 `.heading` 内部，位于 `<h1>` 与 `{#each model.tags}` 之间，实现与生产一致的 `返回 → 标题 → [titleTip] → [labelTags]` 顺序。
2. 调整 `inline` 模式样式：`.inline .code, .inline .description:not(.title-tip), .inline dl { flex-basis: 100%; }`，确保 `tooltip` 图标在 `inline` 模式下紧跟标题不换行；`h1` 与 `.title-tip` 间距收紧合理，避免标题后 `margin-right: 40px` 把提示图标推太远。
3. 当 `presentation === 'inline'`（默认）或 `staticView === true`（静态导出）时，说明文案继续保持在 `.identity` 独立整行位置，既有导出与视觉快照零回归。

---

## 5. 分阶段执行规划（Wave 0 → Wave 4）

严格遵守仓规红线（`AGENTS.md`：Skill/Relay 评测基线前置、Schema 最小化与契约单源、30 秒快检与复杂度棘轮）。

### Wave 0：分支准备与评测基线前置（必选红线）

- **工作树基线**：先与用户确认在独立新分支（基于最新 `origin/main` `f8f21d851`）实施，避免与当前 `feat/parent-child-authoring-wave1` 的父子组件开发改动混杂。
- **补齐改前评测用例**：
  - 在 `tools/authoring-e2e/ab_cases.json` 新增正向与负向用例（`仅看开关 → 币种 → 时间 → 组织 → 数值区间`、`currencyFilter` 一行写法、`props.components` 乱序硬阻断、后半段软提醒不阻断）；
  - 在 `metriccanvas-authoring/test-harness/model-evals/edd-smoke.cases.json` 补齐多币种页头顺序检查断言。
- **采集改前基线**（产物仅留本地 `.scratch/`，不提交）：
  - `pnpm edd:eval -- --update-baseline`
  - `pnpm relay:handoff --output .scratch/relay-baseline` 并运行 `tools/authoring-e2e/layer1_replay.py` 记录改前基线指标。

### Wave 1：Schema `6.153` `currencyFilter` + 顺序单一真源 + 1B 分级 Lint

- **Schema 与解析归一化（`packages/page`）**：
  - `packages/page/src/schema/ioc-header.ts`：新增 `currencyFilterPropsZ` 与 `type: 'currencyFilter'` 分支；
  - `packages/page/src/version-bounds.ts`、`version/header-and-layout-capabilities.ts`、`version.ts`：`CURRENT_MINOR = 153`，注册 `ioc-header-currency-filter`；
  - `packages/page/src/ioc/ioc-header-controls.ts`、`ioc-header-normalization.ts`、`validate/semantic-diagnostic-enrichment.ts`：补齐 `standardIocCurrencyFilter`、展开/往返剥离、防重声明冲突（`IOC_HEADER_BUILTIN_FILTER_DUPLICATE`）；
  - 新增 `packages/page/src/ioc/ioc-header-order.ts`：实现双口径提取与 1B 两级顺序判定。
- **Page Lint 与工具链透传**：
  - `packages/page/src/lint/page-lint-index.ts`、`page-diagnostics.ts`、`component-diagnostics/filter-rules.ts`、`lint/README.md`：接入 `ioc-header-order.ts`、输出 `advisories`、修复 `props.components` 主行与顺序检查；
  - `metriccanvas-authoring/core/page/{dry-run,authoring-tolerance,governance-operations}.ts` 与 `tools/authoring-governance/profile-tool-cli.ts`：透传 `advisories` 且不阻断 `ok`。
- **单测与契约向量**：
  - `packages/page/tests/ioc-header-and-region.test.ts`、`diagnostics-and-errors.test.ts`、`tools/scripts/conformance-vectors/filters-and-headers.ts`：覆盖正式声明、错误声明、旧版本能力下限、双口径 1B 硬阻断与软提醒边界。

### Wave 2：运行时 `[titleTip]` 对齐与跨页币种共享

- `packages/engine/runtime-ui/src/ioc-header/IocHeader.svelte`：完成 `[titleTip]` 紧跟标题后、`tags` 前且 `inline` 不换行调整；
- `packages/engine/runtime-ui/src/header-shared-state.ts`：补齐 `currencyFilter` 跨页槽位映射与单测；
- `packages/engine/runtime-ui/tests/layout/page-header.test.ts` & `header-shared-state.test.ts`：覆盖 `[titleTip]` 位置、`inline`/`stacked`/`staticView` 及跨页币种状态；
- 按需运行 `verify-metriccanvas` 在 Playground 真实浏览器截图验收宽/窄屏 `[titleTip]` 与 `currencyFilter` 渲染（截图仅留 `.scratch/verify/`）。

### Wave 3：Skill 文档、治理卡、L1 示例、Relay Eval 统一与 `pnpm sync`

- **去术语化统一更新文档与治理卡**：
  - `.agents/skills/metriccanvas-local-authoring/references/ioc-header-migration.md`（更新完整默认控件顺序 + 明确「前段强制、后段默认遵循、用户明确指定例外可放行」规则）
  - `tools/authoring-governance/dashboard/components/iocHeader.md`（补充 `currencyFilter` 与顺序规则）
  - `tools/authoring-governance/dashboard/specs/filters-and-params.md` & `patterns/page-assembly.md`（修正 `[仅看开关, 币种, 时间, ...]` 与 L2 多币种示例描述）
  - `tools/authoring-governance/invariants.json`（同步 `currencyFilter` 防重声明）
  - `docs/page-metadata/components/iocHeader.md`、`docs/changelog/page-metadata.md`、`docs/integrations/relay-dashboard-prompt-dictionary.md`
- **Eval 评分器单源化**：
  - `tools/authoring-governance/relay-eval/score.ts`：删除重复 `headerSlotRank`，直接复用 `packages/page/src/ioc/ioc-header-order.ts`。
- **示例更新与一键同步**：
  - 更新 L1 多币种黄金示例与 Playground `ioc-header` 对应示例（采用 `currencyFilter` 且置于时间之前）；
  - 执行 `pnpm sync` 刷新派生 Schema 切片、Skill 产物与锁文件。

### Wave 4：存量安全实证、回归对照与快检收口

- **存量页面零意外漂移实证**：在 `.scratch/` 编写一次性对比脚本，对全量 `pages/` 实跑改前 vs 改后 `parsePage` 与 `lintPageTables`，核验所有存量页面 `parsePage` 100% 兼容、逐项确认 `warnings`/`advisories` 差异在预期内（并视情况决定是否顺带整理存量 IOC 业务页顺序）。
- **评测基线回归对照**：
  - 重跑 `pnpm edd:eval -- --compare`；
  - `pnpm relay:handoff --output .scratch/relay-candidate` 并对照 `.scratch/relay-baseline`，留存改前/改后通过率与分差。
- **快检与交付门禁**：
  - `pnpm verify:fast` + 定向单测（`@metriccanvas/page`、`@metriccanvas/runtime-ui`、`tools/authoring-governance`）+ `pnpm complexity:check`；
  - 暂存后执行 `node tools/scripts/check-repo-hygiene.mjs --staged && node tools/scripts/check-diff-floor.mjs --staged`。
