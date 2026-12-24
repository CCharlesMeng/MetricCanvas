---
status: accepted
date: 2026-12-23
note: 用户确认四项裁决：z.registry() 纯领域语义标注与 internal-design.ts 导出边界、Phase 1 全量 203 字段穷尽账本与单向棘轮锁基线（含 4 处已知缺口修复）、SemanticKind 确定性选型与 Phase 2 统一 CollectionEditor 骨架、以及 Phase 3 脱敏逃逸/撤回信号作为默认关闭的可选端口
---

# 平台侧边编辑器以协议语义中间层驱动控件映射，并以双向穷尽与覆盖棘轮保障演进一致性

## Context

平台页面搭建工作台（`apps/platform`）的侧边检查器已支持 20 类组件的三层自适应编辑，但现行实现存在四项结构性风险：

1. **JSON Schema 擦除领域语义**：侧边栏直接解析编译后的 `pageSchema` 推导表单控件，丢失了上下文引用目标（如 `filterGroup.filterId`、`tabContainer.defaultTab` 退化为裸文本输入）、字段角色约束（维度与度量）以及可选单值特性开关（如 `barChart.variant: 'reportForecast'` 被 `isConst` 过滤）。
2. **跨组件全局黑名单导致静默漏接**：`TIER2_COMPOSITE_KEYS` 为跨组件全局集合，导致 `keyValuePanel.columns`、`categoryBreakdown.columns` 与 `rankingCard` / `rankingDetailCard` 的 `valueField` 既无编辑入口也未进入只读保留提示。
3. **跨组件集合操作习惯割裂**：表格列、图表系列、指标行、页签、页头控件、复合卡子组件等集合子编辑器独立编写，排序、钻取、增删与边界保护行为不统一。
4. **验证深度与交互最优性缺系统证明**：20 类组件往返单测仅校验标题修改，浏览器回归未覆盖全量组件，缺少针对覆盖率与交互体验预算的防回退门禁。

直接将 UI 控件提示写入 `@metriccanvas/page` 会破坏纯领域协议包边界并污染跨语言 Schema 契约；而在 `apps/platform` 独立维护平行静态表又会重新引入双份真源漂移。

## Decision

1. **引入协议语义中间层（Semantic IR），严守 What / How 包边界。**
   - **`@metriccanvas/page` 只声明字段是什么（What）**：沿用 [registry.ts](../../packages/page/src/schema/registry.ts) 的 Zod v4 `z.registry()` 模式，在 `packages/page/src/schema/` 就地补齐具名语义原语与纯领域语义标注（`SemanticKind`、领域分组与协议约束），经 [internal-design.ts](../../packages/page/src/internal-design.ts) 导出 `ComponentFieldManifest`。语义标注不进入 `z.toJSONSchema()`，不改动 `@metriccanvas/page` 对外公开入口（[index.ts](../../packages/page/src/index.ts)）、`schema.json`、`schema.authoring.json` 及跨语言契约快照，严禁出现任何 UI 控件名、分页或布局排布信息。
   - **`apps/platform` 只声明怎么操作（How）**：经 [page-bridge.ts](../../apps/platform/src/lib/page-bridge.ts) 消费 `ComponentFieldManifest`，拥有控件映射、Tab 与小节排布、统一中文业务词典、读写 Lens 及覆盖率棘轮。

2. **双向变更联动与按组件字段级编译期穷尽。**
   - 取消跨组件全局 `TIER2_COMPOSITE_KEYS`，在 `apps/platform` 为每个组件建立编译期穷尽的字段归属账本 `Record<keyof ComponentProps<T>, FieldBinding>`，强制每个字段显式归属五态之一：`compiled`、`collection`、`custom`（须强引用真实 UI 模块标识与可执行 mutation 函数）、`protected`（只读无损保护并展示于「已保留配置」）、`hidden`（须附显式原因枚举）。
   - 任意组件增删改字段或变更类型时，`pnpm --filter platform check` 与静态集合比对门禁立即阻断漏接与死登记；所有 `compiled` / `collection` / `custom` 字段须通过自动全字段往返矩阵（合法写入过 `validate()`、重开读回一致、兄弟/数据源/`protected` 无损、非法值原子拒绝、清空不留脏值、Undo/Redo 复原）与 `data-field-binding` DOM 探针核验。
   - 建立覆盖率单向棘轮台账，按组件锁定可编辑字段数、编辑等级与浏览器覆盖状态，只升不降。

3. **确定性语义控件选型与跨组件统一操作语法。**
   - 建立 `Record<SemanticKind, ControlAdapter>` 编译期穷尽控件编译器：上下文引用（筛选器、页签、数据源字段、目标页面）强制映射为上下文候选选择器，禁止退化为裸文本输入；2–3 项短互斥枚举统一使用分段切换；≥ 4 项或长文案枚举统一使用带中文词典的 `<Select>`；`boolean` 与可选单值 `z.literal(...)` 统一映射为 `<Switch>`；长正文/提示词使用 `<Textarea>`；支持 `TextValue` 的字段统一带动态引用徽标与覆写提示。
   - 跨 20 类组件统一 6 类操作语法（标题与身份、布局宽度、有序集合项管理、取值来源与格式化、条件与交互动作、只读保留配置），在 Phase 2 抽出统一「声明式 `CollectionEditor` 骨架」与统一读写 Lens 管道，拉齐 8 类有序集合的列表、排序、单层钻取、面包屑返回与 `.min(1)` 增删保护。

4. **交互设计最优性以“结构对照 + 自动化体验预算 + 任务基准 + 可选逃逸反证”闭环证明。**
   - 保持「画布直选 + 极简双分页（样式/数据）+ 单层钻取」的窄栏非遮挡架构。
   - 建立覆盖全部 20 类组件的 Kitchen-Sink 浏览器自动化体检，守住高频微调 ≤ 3 步、纯展示热更新 0 冗余 DQE 重查与 0 状态丢失、所见即所得（画布 DOM 同步变化与撤销还原）、0 横向溢出与 0 裸英文文案。
   - 建立 15 项高频业务任务可用性基准，并在 Phase 3 将脱敏的“JSON/AI 逃逸率 + 5 秒瞬时 Undo”信号保留为**默认关闭的可选端口**（平台零强依赖外部埋点服务），作为 `protected` 字段晋升的客观反证依据。

5. **存量 203 字段分阶段演进。**
   - Phase 1 先建成全量字段账本、语义 Manifest 与覆盖率单向棘轮（存量复杂高阶配置先显式归 `protected`），同步修复已实测发现的 4 处缺口（`keyValuePanel.columns`、`rankingCard`/`rankingDetailCard.valueField`、`filterGroup.filterId` 与 `tabContainer.defaultTab` 上下文下拉、`barChart.variant` 可选特性开关）；Phase 2 统一 `CollectionEditor` 骨架与 20 类 Kitchen-Sink 浏览器体检；Phase 3 按任务基准与可选逃逸信号逐批晋升 `protected` 字段。详细执行清单见 [实施方案](../../docs/plan/2026-12-23-platform-inspector-governance-mechanism.md)。

## Consequences

- 新增或调整任意页面组件字段时，协议语义与平台侧边编辑器形成编译期强契约闭环，消除全局黑名单误吞与账实漂移。
- `@metriccanvas/page` 保持纯领域零 UI 耦合，对外公开契约面与三语言 Schema 零变动。
- 跨 20 类组件的侧边栏控件选型与集合编辑体验收敛到单一编译管道与交互骨架，新增组件无需重复拼装表单即可继承一致操作习惯。
