# 维护者黄金模板（Golden Templates）

本文面向仓库维护者与工程 Agent，提供三类高频维护任务的最小落点清单与代码骨架。所有路径与符号均对应当前代码库现行结构；架构边界与按包快速验证见 [ARCHITECTURE.md](../../ARCHITECTURE.md)，协议演进审批规则见 [page-metadata-changes.md](page-metadata-changes.md)，复杂度红线见 [code-complexity.md](code-complexity.md)。

> **单一版本真源**：`PAGE_SCHEMA_MAJOR` 与 `CURRENT_MINOR` 仅在 [`packages/page/src/version-bounds.ts`](../../packages/page/src/version-bounds.ts) 定义，文档中不硬编码“当前版本”数字。

---

## 模板一：新增页面组件（New Component）

### 1. 改动清单（按依赖方向自底向上）

| 步骤 | 目标文件 / 符号 | 职责 |
|---|---|---|
| 0. 协议确认 | [AGENTS.md](../../AGENTS.md#schema-演进必选)、[page-metadata-changes.md](page-metadata-changes.md) | 评估 Schema 最小化并给出最小完整 JSON 声明，等待明确确认后再编码 |
| 1. Schema 与目录 | `packages/page/src/schema/components/<kebab-name>.ts`<br/>`componentCatalogRegistry.add(...)` | 定义 `<name>ComponentZ`（`.strict().meta({ id: '<name>Component' })`）并在同文件向 `componentCatalogRegistry`（`packages/page/src/schema/registry.ts`）登记目录元数据（由 `packages/page/src/components/component-catalog.ts` 机械派生 `componentCatalog`） |
| 2. 判别联合与叶子类型 | `packages/page/src/schema/component.ts`（`componentSchemas` / `componentZ`）<br/>`packages/page/src/page-types.ts`、`packages/page/src/page.ts` | 将新 Schema 加入 `componentSchemas` 元组并导出；在 `page-types.ts` 派生 `<Name>Props` / `<Name>Component` 并并入 `Component` 联合，经 `page.ts` 统一再导出 |
| 3. 语义校验 | `packages/page/src/validate/components/<group>.ts`<br/>`packages/page/src/validate/components/registry.ts`（`componentValidatorRegistry`） | 实现 `validate<Name>`（字段绑定、角色、槽位或容器约束）并登记到 `componentValidatorRegistry` |
| 4. 版本与能力下限 | `packages/page/src/version-bounds.ts`（`CURRENT_MINOR`）<br/>`packages/page/src/version/component-capabilities.ts`（`componentCapabilities`）<br/>`packages/page/src/version.ts`（`CANONICAL_CAPABILITY_ORDER`） | 推进 `CURRENT_MINOR`，声明组件能力检测器并在 `CANONICAL_CAPABILITY_ORDER` 固定输出顺序 |
| 5. 纯渲染组件 | `packages/engine/widgets/src/components/<kebab-name>/<Name>.svelte`<br/>`packages/engine/widgets/src/index.ts` | **首行必须声明 `<svelte:options css="injected" />`**（保障 `@metriccanvas/embed` Shadow DOM 样式注入）；只消费 `NamedDataSlots` 与 props，禁止发起查询或导入 `runtime` |
| 6. 三层穷尽分发 | 1. `packages/engine/runtime-ui/src/component-dispatch/widget-host-state.ts`（`COMPONENT_HOST_POLICIES`）<br/>2. `packages/engine/runtime-ui/src/component-dispatch/plan.ts`（`COMPONENT_DISPATCH`）<br/>3. `packages/engine/runtime-ui/src/component-dispatch/registry.ts`（`resolveComponentRenderer`）及（如为组合渲染）`component-dispatch/ComponentRenderer.svelte`（`composedRenderers`） | 三层均受 `Component['type']` 编译期穷尽约束，漏任一层 `pnpm check` 直接失败 |
| 7. 一致性向量 | `tools/scripts/conformance-vectors/<group>.ts`<br/>`tools/scripts/page-conformance-vectors.ts`（`CANONICAL_INVARIANT_ORDER`） | 登记正例与单点破坏反例，保证跨实现校验一致 |
| 8. 参考文档与样例 | `docs/page-metadata/components/<camelName>.md`<br/>`docs/page-metadata/README.md`<br/>`docs/page-metadata/reference-map.json`<br/>`pages/capabilities/.../*.json` | 补齐组件语义正文、模块导航、指针映射与 `layout: "dashboard"` 的页面试验场样例 |
| 9. 契约同步 | `pnpm authoring:materialize` | 从产品真源重新导出 `contracts/` 与 `metriccanvas-authoring/` 派生契约和 Skill 知识，禁止手改生成副本 |

### 2. 最小代码骨架

```ts
// packages/page/src/schema/components/spark-badge.ts
import { z } from 'zod';
import { visibilityShape } from '../condition';
import { componentIdZ, componentLayoutZ, fieldBindingZ, mainDataZ, textValueZ } from '../primitives';
import { componentCatalogRegistry } from '../registry';

export const sparkBadgeComponentZ = z
  .object({
    id: componentIdZ,
    ...visibilityShape,
    type: z.literal('sparkBadge'),
    layout: componentLayoutZ,
    data: mainDataZ,
    props: z
      .object({
        title: textValueZ.optional(),
        valueField: fieldBindingZ,
      })
      .strict(),
  })
  .strict()
  .meta({ id: 'sparkBadgeComponent' });

componentCatalogRegistry.add(sparkBadgeComponentZ, {
  label: '微型指标徽章',
  purpose: '紧凑呈现单个核心度量值',
  chooseWhen: ['需要以极简徽章展示单个关键指标'],
  dataShape: '单行记录；一个 measure 数值字段',
  authoringShape: { bindsData: true, dimensions: { min: 0, max: 0 }, measures: { min: 1, max: 1 }, maxRows: 1 },
  title: 'optional',
  defaultSpan: 3,
});
```

```svelte
<!-- packages/engine/widgets/src/components/spark-badge/SparkBadge.svelte -->
<svelte:options css="injected" />
<script lang="ts">
  import type { SparkBadgeProps } from '@metriccanvas/page/internal';
  import type { NamedDataSlots } from '../../shared/component-data';

  interface Props {
    data: NamedDataSlots;
    props: SparkBadgeProps;
  }

  let { data, props }: Props = $props();
</script>
```

### 3. 必跑验证

```sh
pnpm validate pages/capabilities/<path-to-example>.json --json
pnpm authoring:materialize && pnpm verify authoring-contracts
pnpm test packages/page && pnpm test packages/engine
pnpm exec vitest run tests/page-reference.test.ts
pnpm check
pnpm --filter @metriccanvas/embed build   # 内含 check:dist（单 JS 文件 ≤ 1 MB）
pnpm test:embed
pnpm verify:fast && pnpm verify complexity
```

---

## 模板二：新增或演进页面协议属性（Page Protocol Property）

### 1. 改动清单

| 步骤 | 目标文件 / 符号 | 职责 |
|---|---|---|
| 0. 方案审批（必选） | [AGENTS.md](../../AGENTS.md#schema-演进必选)、[page-metadata-changes.md](page-metadata-changes.md) | 先评估能否由引擎承接而不扩 Schema；确需变更时给出最小完整声明、兼容策略与净字段增减，待用户确认后再实现 |
| 1. Schema 与类型对齐 | `packages/page/src/schema/`（`page.ts`、`data-source.ts`、`filter.ts`、`primitives.ts` 或 `components/*.ts`）<br/>对应领域类型（`page-types.ts`、`filter-types.ts`、`data-source.ts` 等） | 修改 Zod Schema 并同步领域类型；若涉及 `filter.ts` 或 `data-source.ts`，必须保持 `packages/page/src/schema/type-parity.ts` 双向类型等价通过 `tsc --noEmit` |
| 2. 版本边界与能力表 | `packages/page/src/version-bounds.ts`（`CURRENT_MINOR`）<br/>`packages/page/src/version/<domain>-capabilities.ts`<br/>`packages/page/src/version.ts`（`CANONICAL_CAPABILITY_ORDER`） | 按 ADR-0051 推进次版本号；在对应能力分文件（`table-` / `chart-` / `component-` / `header-and-layout-` / `filter-and-format-` / `query-and-compute-capabilities.ts`）登记能力下限，拒绝旧版本文档偷渡新字段 |
| 3. 兼容防腐层（按需） | `packages/page/src/normalize/compatibility.ts`（`resolvePageCompatibility` / `PageRuntimeCompatibility`）<br/>`packages/page/src/upgrade/upgrade-document.ts` | 若涉及历史字段读取兼容或版本行为分叉，统一收敛到入口 ACL 边界，禁止在 `runtime` / `runtime-ui` / `widgets` 中直接判断 `schemaVersion` |
| 4. 语义校验 | `packages/page/src/validate/`（`sections.ts`、`data-sources.ts`、`filters.ts`、`bindings.ts`、`compute.ts`、`invariants.ts`、`components/*.ts`） | 补齐引用存在性、互斥冲突、空值/边界与精确 JSON Pointer 错误路径 |
| 5. 一致性向量 | `tools/scripts/conformance-vectors/*.ts`<br/>`tools/scripts/page-conformance-vectors.ts` | 覆盖正式声明、错误声明与旧版本能力下限拒绝三类输入 |
| 6. 协议正文与引用索引 | `docs/page-metadata/*.md`、`docs/page-metadata/reference-map.json`（及必要时的 `PAGE-METADATA.md` / `docs/page-parameters.md`） | 更新权威语义正文与指针注释（新增 H2 标题须同步登记 `authoringSemanticHeadings`） |
| 7. L1 黄金示例与 Skill 治理卡（`6.146+` 必选） | `tools/authoring-governance/capabilities/*.json`<br/>`tools/authoring-governance/{dashboard,report}/examples/golden-*.json`<br/>`tools/authoring-governance/{dashboard,report}/{components,specs}/*.md` | 登记新能力并声明 `governedDoc` + `docKeywords`；在对应 L1 黄金示例加入真实用法（非仅改版本号；非 L1 例外须写明 `reason`）并同步更新 Skill 治理卡，随后运行 `pnpm sync && pnpm verify governance` 刷齐全部派生副本 |

### 2. ACL 兼容开关骨架

```ts
// packages/page/src/normalize/compatibility.ts
// 将版本语义差异收敛为布尔/枚举能力位，供下游统一消费：
export interface PageRuntimeCompatibility {
  // ...现有字段
  readonly myFeatureFlag: boolean;
}
```

### 3. 必跑验证

```sh
pnpm authoring:materialize && pnpm verify authoring-contracts
pnpm test packages/page
pnpm exec vitest run tests/page-reference.test.ts
pnpm check
pnpm verify:fast && pnpm verify complexity
```

---

## 模板三：新增筛选器能力（Filter Capability）

### 1. 改动清单

| 步骤 | 目标文件 / 符号 | 职责 |
|---|---|---|
| 0. 协议确认 | [AGENTS.md](../../AGENTS.md#schema-演进必选)、[page-metadata-changes.md](page-metadata-changes.md) | 确认最小声明与默认值/清空/URL 同步语义 |
| 1. Schema 与双向类型等价 | `packages/page/src/schema/filter.ts`（`filterDeclarationZ`）<br/>`packages/page/src/filters/filter-types.ts`（由 `packages/page/src/filters/filter.ts` 再导出）<br/>`packages/page/src/schema/type-parity.ts` | 同步更新 Zod 声明与手写领域类型；`type-parity.ts` 通过 `ExactBidirectional<Domain, Schema>` 在编译期锁死双向键与类型一致 |
| 2. 版本与语义校验 | `packages/page/src/version-bounds.ts`<br/>`packages/page/src/version/filter-and-format-capabilities.ts`<br/>`packages/page/src/version.ts`<br/>`packages/page/src/validate/filters.ts`（`filterDeclarationErrors`）、`packages/page/src/validate/bindings.ts` | 登记能力下限，校验默认值、层级/依赖、候选源及查询绑定目标合法性 |
| 3. 运行时筛选状态 5 模块 DAG | `packages/engine/runtime/src/filter-state.ts`（门面）与 `packages/engine/runtime/src/filter-state/`：<br/>- `types.ts`：`FilterIntent`、`CommitResult`、`FilterStoreContext`<br/>- `normalize.ts`：初值与值规范化、联动默认（`initializeFilterValues`、`normalizeFilterValue`）<br/>- `gates.ts`：依赖失效、候选回执、清空确认与阻塞门控（`invalidateDependents`、`applyCandidateReceipt`、`computeBlockedFilters`）<br/>- `url.ts`：查询串编解码与恢复（`filterSearch`、`parseFilterSearch`、`resolveURLRestoreValues`）<br/>- `commit.ts`：原子意图展开与状态提交（`expandIntentChanges`、`applyCommitTransition`） | 严格保持 5 模块无环 DAG 依赖方向（由 `pnpm verify architecture` 自动门禁守护） |
| 4. 取数与谓词编译 | `packages/data-execution/src/query/filter-values.ts`（`FilterValue`、`initialFilterValues`）<br/>`packages/data-execution/src/query/effective-query.ts`（`composeEffectiveQuery`）<br/>`packages/data-execution/src/query/intersect-filters.ts`<br/>`packages/data-execution/src/dqe/encode.ts`（`encodedDqeItem`、`effectiveDqeItem`）与 `table-filters.ts` / `object-query.ts` | 合成生效查询、合并筛选交集并将筛选值编译为受控 DQE 谓词（不引入 DOM/Svelte） |
| 5. UI 控件与验收 | `packages/engine/runtime-ui/src/`（相应筛选控件，保持 `<svelte:options css="injected" />`）<br/>`tools/scripts/conformance-vectors/filters-and-headers.ts`<br/>`docs/page-metadata/filters.md`、`reference-map.json`、`pages/capabilities/` | 接入筛选 UI 交互，补齐 conformance 向量、参考正文、页面试验场样例并做浏览器/Embed 验证 |

### 2. 筛选状态 DAG 依赖方向

```text
types.ts (leaf)
  ├── normalize.ts ──┐
  ├── gates.ts ──────┼── commit.ts ──┐
  └── url.ts ────────┘               ├── ../filter-state.ts (createFilterState)
                                     │
```

> 禁止反向 import（例如 `normalize.ts` 或 `types.ts` 导入 `commit.ts` / `filter-state.ts`），提交前以 `pnpm verify architecture` 核验零环。

### 3. 必跑验证

```sh
pnpm authoring:materialize && pnpm verify authoring-contracts
pnpm test packages/page && pnpm test packages/data-execution && pnpm test packages/engine
pnpm exec vitest run tests/page-reference.test.ts
pnpm check
pnpm --filter @metriccanvas/embed build && pnpm test:embed
pnpm verify:fast && pnpm verify complexity
```
