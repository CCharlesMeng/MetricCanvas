# 工作台文档改写与检查器

`document-edit.ts` 持有本地纯函数文档改写与双投影（`canvasDocument`、`pageDocument`、`authoringSections`），`component-editor-registry.ts` 持有 20 类组件的编译期穷尽编辑规格，`field-ledger.ts` 与 `control-compiler.ts` 实现 ADR-0134 协议语义中间层到侧边检查器控件的编译期穷尽映射，`collection-mutations.ts` 与 `CollectionEditor.svelte` 拉齐跨组件有序集合的列表、排序与钻取操作，`Inspector.svelte` 装配极简双分页检查器（`样式 · 数据` / 页头为 `样式 · 控件`）与组件清单。正式页面协议内部辅助（含 `componentFieldManifest`）经由 `../../page-bridge.ts` 接入。

## 模块职责（含 ADR-0134 架构边界）

| 修改目标 | 实现位置 | 需要保持的行为 |
| --- | --- | --- |
| 工作副本双投影、移动、删除与基础编辑 | `document-edit.ts`、`child-locator.ts` | 每次改写先深克隆，出口统一过滤空内容分区并过 `validate`；支持页面标题（`editPageTitle`）、内容分区标题（`editSectionTitle`）与父子组件寻址（`childPath`、`moveChildItem`、`deleteChildItem`），严守 `filterLayout === 'toolbar'` 分组边界与 `.min(1)` 约束。双投影比对复用 `@metriccanvas/page` 的 `canonicalizeJson`。 |
| 20 类组件编辑规格与标题/旧页头识别 | `component-editor-registry.ts` | `COMPONENT_EDITOR_REGISTRY` 以 `Record<Component['type'], ComponentEditorSpec>` 编译期穷尽 20 类组件；统一定义 `titleAccess`（`props.title` / `props.identity.title` / `none`）、`resizable`、`dataTab` 与编辑等级，与覆盖率单向棘轮同步校验。 |
| 按组件字段级穷尽账本（ADR-0134 层 1） | `field-ledger.ts` | 以 `Record<ComponentType, Record<ComponentPropsKeys<K>, FieldBinding>>` 编译期穷尽 20 类组件 × 203 个属性，彻底取代跨组件全局黑名单；每项显式归入 `compiled` / `collection` / `custom` / `protected` / `hidden` 五态，供 `summarizeLedgerCoverage()` 与 `pnpm verify inspector-coverage` 单向棘轮门禁消费。 |
| 协议语义控件编译器与统一写回 Lens（ADR-0134 层 2–3） | `control-compiler.ts`、`CompiledFieldControls.svelte`、`SegmentedControl.svelte`、`schema-editor-labels.ts` | 消费 `@metriccanvas/page/internal` 的纯领域 `componentFieldManifest`，以 `Record<FieldSemanticKind, ControlAdapterKind>` 确定性映射控件（2–3 项短枚举用 `SegmentedControl.svelte`、上下文引用动态下拉、可选单值 `toggle.optionalLiteral` 映射为开关）；`applyCompiledFieldEdit` 原子写回并输出 `data-field-binding` 探针，零裸英文键名泄漏。 |
| 跨组件有序集合纯函数与统一钻取骨架 | `collection-mutations.ts`、`collection-editor-helpers.ts`、`CollectionEditor.svelte` | 抽出统一声明式列表、行内 `↑ / ↓` 调序、单层钻取与 `.min(1)` 删除保护；覆盖图表系列（`moveChartSeries` / `deleteChartSeries`）、指标卡主次指标行（`moveMetricRow`）、键值对条目（`moveKeyValueItem` / `editKeyValueItem`）、分类明细度量列（`moveCategoryBreakdownColumn` / `editCategoryBreakdownColumn`）等集合操作。 |
| 通用属性与既有 Schema 表单兼容层 | `property-edit.ts`、`schema-editor.ts`、`ComponentProperties.svelte`、`InspectorStyleTab.svelte`、`InspectorDataTab.svelte` | 在副本上通过 `findComponent` 按分区+组件+子路径定位；保留既有属性编辑、表格列与标签页改写接口，并无损保留全部 `protected` 配置并展示于「已保留配置」。 |
| 单层钻取子编辑器与父子大纲树 | `TableColumnsEditor.svelte`、`ChartSeriesEditor.svelte`、`MetricRowsEditor.svelte`、`InspectorOutlineTree.svelte`、`IocHeaderControlEditor.svelte`、`InspectorTabItemEditor.svelte` | 表格列、图表系列、指标卡多行采用单层列表钻取编辑；检查器大纲树支持展开 `iocHeader`、`compositeCard`、`tabContainer` 直接选中、面包屑导航、同级调序与子项配置。 |
| 组件推荐与单组件形态切换 | `component-selection.ts`、`component-building.ts`、`chart-value-conversion.ts`、`chart-value-edit.ts` | 仅局部推导目标组件 `type`/`props`，保留组件 `id`、宽度、数据槽与兼容图表常量；不运行整页装配器。 |
| 报告基准期、时间口径与 IOC 页头 | `report-date-edit.ts`、`report-date-bindings.ts`、`period-policy-edit.ts`、`ReportDateProperties.svelte`、`IocHeaderEditor.svelte`、`IocHeaderControlEditor.svelte`、`table-pinned-edit.ts` | 保留既有筛选与查询绑定；`iocHeader` 强制占满 `span: 12`，支持标题/备注/排版/密度/返回按钮/只读与顶栏控件统一混排调序、单项配置与开关，旧版根级页头可在页面属性一键迁移。 |
| 展示条件、清单重排与可选脱敏反证端口 | `condition-editor.ts`、`ConditionProperties.svelte`、`ConditionRuleEditor.svelte`、`component-list-order.ts`、`inspector-telemetry.ts` | 清单拖拽与搭建画布共用同一套插槽换算；展示条件只读写合法声明，不生成查询或修改权限；`inspector-telemetry.ts` 提供默认关闭（`NOOP_INSPECTOR_TELEMETRY`）的脱敏逃逸/5 秒瞬时撤回端口，严禁采集任何业务数据与文本原文。 |

所有编辑函数保持纯函数与原子性：校验失败时原样返回中文错误，不部分改写当前工作副本。

## 20 类组件编辑器能力与测试覆盖矩阵

本表由 `apps/platform/tests/workbench/schema-editor.test.ts` 与 `tools/scripts/check-inspector-coverage.mjs` 自动校验，与 `pageSchema`、`componentFieldManifest`、`COMPONENT_FIELD_LEDGER`、`COMPONENT_EDITOR_REGISTRY` 及 `tools/scripts/inspector-coverage-ratchet.json` 保持 100% 同步。

| 组件类型 | 标题路径 | 可调宽 | 第二分页 | 编辑等级 | 字段覆盖（可编辑/总数） | 能力摘要与测试防线 |
| --- | --- | --- | --- | --- | --- | --- |
| `iocHeader` | `props.identity.title` | 否（锁定 12 列） | 控件 | `full` | `7/8` | 页头标题/备注/密度/排版/返回按钮 + 顶栏控件与筛选开关（四方契约 + 往返矩阵 + 浏览器实测） |
| `reportHeader` | `props.title` | 是 | 控件 | `full` | `10/13` | 报告标题/副标题/角标/导出按钮 + 报告日期筛选配置（四方契约 + 往返矩阵 + 浏览器实测） |
| `table` | `props.title` | 是 | 数据 | `full` | `10/20` | 表格样式 + 钻取式列编辑/排序/固定/点击联动 + 置顶行保护（四方契约 + 往返矩阵 + 浏览器实测） |
| `barChart` | `props.title` | 是 | 数据 | `full` | `12/17` | 柱状图样式/报告预测图开关 + 类目字段 + 钻取式系列排序与参考线编辑（四方契约 + 往返矩阵 + 浏览器实测） |
| `lineChart` | `props.title` | 是 | 数据 | `full` | `11/15` | 折线图样式 + 横轴字段 + 钻取式系列排序与参考线编辑（四方契约 + 往返矩阵 + 浏览器实测） |
| `pieChart` | `props.title` | 是 | 数据 | `full` | `12/17` | 环形内径/引导线/紧凑环形/排序 + 类目与数值取值编辑（四方契约 + 往返矩阵 + 浏览器实测） |
| `metricCard` | `props.title` | 是 | 数据 | `full` | `8/10` | 指标卡风格/排布/趋势箭头 + 钻取式主次指标行排序与编辑（四方契约 + 往返矩阵 + 浏览器实测） |
| `mapChart` | `props.title` | 是 | 数据 | `partial` | `12/24` | 地图范围/标点样式/区域总览 + 名称与主数值取值 + 高级配置保护（四方契约 + 往返矩阵 + 浏览器实测） |
| `gauge` | `props.title` | 是 | 数据 | `partial` | `11/13` | 迷你样式/最小最大值/标签 + 数值取值与格式编辑（四方契约 + 往返矩阵 + 浏览器实测） |
| `button` | `none` | 是 | 无 | `partial` | `1/2` | 按钮文字编辑（无标题属性）+ 点击动作保护（四方契约 + 往返矩阵 + 浏览器实测） |
| `filterGroup` | `none` | 是 | 无 | `partial` | `3/4` | 关联筛选器下拉/展示形态/对齐方式（无标题属性）+ 候选项保护（四方契约 + 往返矩阵 + 浏览器实测） |
| `text` | `props.title` | 是 | 无 | `partial` | `4/7` | 文本标题/正文/风格/最大行宽 + 富文本片段保护（四方契约 + 往返矩阵 + 浏览器实测） |
| `fieldText` | `props.title` | 是 | 数据 | `full` | `3/3` | 字段文本标题/展示风格 + 字段绑定选择（四方契约 + 往返矩阵 + 浏览器实测） |
| `aiSummary` | `props.title` | 是 | 无 | `partial` | `4/11` | 智能总结标题/行内样式/正文/提示词 + 关联范围保护（四方契约 + 往返矩阵 + 浏览器实测） |
| `tabContainer` | `props.title` | 是 | 无 | `full` | `5/6` | 标签页容器标题/风格/默认页签下拉 + 页签标题与排序（四方契约 + 往返矩阵 + 浏览器实测） |
| `compositeCard` | `props.title` | 是 | 无 | `full` | `5/6` | 组合卡标题/图标/样式/分隔线 + 嵌套子组件管理（四方契约 + 往返矩阵 + 浏览器实测） |
| `keyValuePanel` | `props.title` | 是 | 数据 | `full` | `5/5` | 键值对面板标题/激励图标/风格/每行列数 + 条目排序与编辑（四方契约 + 往返矩阵 + 浏览器实测） |
| `categoryBreakdown` | `props.title` | 是 | 数据 | `partial` | `5/6` | 分类明细卡标题/紧凑风格/色块开关/类目字段 + 度量列排序与编辑（四方契约 + 往返矩阵 + 浏览器实测） |
| `rankingCard` | `props.title` | 是 | 数据 | `partial` | `4/5` | 排行卡片标题/名称·数值·趋势字段选择 + 点击动作保护（四方契约 + 往返矩阵 + 浏览器实测） |
| `rankingDetailCard` | `props.title` | 是 | 数据 | `partial` | `8/11` | 排行明细卡标题/风格/指标名/色调 + 名称·数值·趋势·说明字段选择 + 明细项保护（四方契约 + 往返矩阵 + 浏览器实测） |
