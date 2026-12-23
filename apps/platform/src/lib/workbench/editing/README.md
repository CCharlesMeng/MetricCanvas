# 工作台文档改写与检查器

`document-edit.ts` 持有本地纯函数文档改写与双投影（`canvasDocument`、`pageDocument`、`authoringSections`），`component-editor-registry.ts` 持有 20 类组件的编译期穷尽编辑规格，`Inspector.svelte` 装配极简双分页检查器（`样式 · 数据` / 页头为 `样式 · 控件`）与组件清单，`property-edit.ts` 和 `schema-editor.ts` 驱动组件属性编辑。正式页面协议内部辅助经由 `../../page-bridge.ts` 接入。

## 模块职责

| 修改目标 | 实现位置 | 需要保持的行为 |
| --- | --- | --- |
| 工作副本双投影、移动、删除与基础编辑 | `document-edit.ts`、`child-locator.ts` | 每次改写先深克隆，出口统一过滤空内容分区并过 `validate`；支持页面标题（`editPageTitle`）、内容分区标题（`editSectionTitle`）与父子组件寻址（`childPath`、`moveChildItem`、`deleteChildItem`），严守 `filterLayout === 'toolbar'` 分组边界与 `.min(1)` 约束。双投影比对复用 `@metriccanvas/page` 的 `canonicalizeJson`。 |
| 20 类组件编辑规格与标题/旧页头识别 | `component-editor-registry.ts` | `COMPONENT_EDITOR_REGISTRY` 以 `Record<Component['type'], ComponentEditorSpec>` 编译期穷尽 20 类组件；统一定义 `titleAccess`（`props.title` / `props.identity.title` / `none`）、`resizable`、`dataTab` 与隐藏/去重键。 |
| 组件推荐与单组件形态切换 | `component-selection.ts`、`component-building.ts`、`chart-value-conversion.ts` | 仅局部推导目标组件 `type`/`props`，保留组件 `id`、宽度、数据槽与兼容图表常量；不运行整页装配器。 |
| 通用属性与 Schema 驱动表单编辑 | `property-edit.ts`、`schema-editor.ts`、`schema-editor-labels.ts`、`ComponentProperties.svelte`、`InspectorStyleTab.svelte`、`InspectorDataTab.svelte` | 在副本上通过 `findComponent` 按分区+组件+子路径定位；`projectInspectorScalars` 过滤 `const` 伪下拉与重复键，确保 0 裸英文 Key 泄漏。 |
| 单层钻取子编辑器与父子大纲树 | `TableColumnsEditor.svelte`、`ChartSeriesEditor.svelte`、`MetricRowsEditor.svelte`、`InspectorOutlineTree.svelte`、`IocHeaderControlEditor.svelte`、`InspectorTabItemEditor.svelte` | 表格列、图表系列、指标卡多行采用单层列表钻取编辑；检查器大纲树支持展开 `iocHeader`、`compositeCard`、`tabContainer` 直接选中、面包屑导航、同级调序与子项配置，并无损保留 Tier 3 复杂配置。 |
| 报告基准期、时间口径与 IOC 页头 | `report-date-edit.ts`、`report-date-bindings.ts`、`period-policy-edit.ts`、`ReportDateProperties.svelte`、`IocHeaderEditor.svelte`、`IocHeaderControlEditor.svelte` | 保留既有筛选与查询绑定；`iocHeader` 强制占满 `span: 12`，支持标题/备注/排版/密度/返回按钮/只读与顶栏控件统一混排调序、单项配置与开关，旧版根级页头可在页面属性一键迁移。 |
| 展示条件与清单重排 | `condition-editor.ts`、`ConditionProperties.svelte`、`ConditionRuleEditor.svelte`、`component-list-order.ts` | 清单拖拽与搭建画布共用同一套插槽换算；条件编辑只读写合法展示条件，不生成查询或修改权限。 |

所有编辑函数保持纯函数与原子性：校验失败时原样返回错误，不部分改写当前工作副本。

## 20 类组件编辑器能力与测试覆盖矩阵

本表由 `apps/platform/tests/workbench/schema-editor.test.ts` 与 `COMPONENT_EDITOR_REGISTRY` 自动校验同步，确保无遗漏组件。

| 组件类型 | 标题路径 | 可调宽 | 第二分页 | 编辑等级 | 能力摘要与测试防线 |
| --- | --- | --- | --- | --- | --- |
| `iocHeader` | `props.identity.title` | 否（锁定 12 列） | 控件 | `full` | 页头标题/备注/密度/排版/返回按钮 + 顶栏控件与筛选开关（静态门禁 + 往返单测 + 浏览器实测） |
| `reportHeader` | `props.title` | 是 | 控件 | `full` | 报告标题/副标题/角标/导出按钮 + 报告日期筛选配置（静态门禁 + 往返单测 + 浏览器实测） |
| `table` | `props.title` | 是 | 数据 | `full` | 表格样式 + 钻取式列编辑/排序/固定/点击联动 + 置顶行保护（静态门禁 + 往返单测 + 浏览器实测） |
| `barChart` | `props.title` | 是 | 数据 | `full` | 柱状图样式 + 钻取式系列与常量参考线编辑（静态门禁 + 往返单测 + 浏览器实测） |
| `lineChart` | `props.title` | 是 | 数据 | `full` | 折线图样式 + 钻取式系列与常量参考线编辑（静态门禁 + 往返单测） |
| `pieChart` | `props.title` | 是 | 数据 | `full` | 环形内径/引导线/排序 + 数值取值与格式编辑（静态门禁 + 往返单测） |
| `metricCard` | `props.title` | 是 | 数据 | `full` | 指标卡风格/排布/趋势箭头 + 钻取式主次指标行编辑（静态门禁 + 往返单测 + 浏览器实测） |
| `mapChart` | `props.title` | 是 | 数据 | `partial` | 地图范围/标点样式 + 主数值/提示项/摘要取值 + 高级配置保护（静态门禁 + 往返单测） |
| `gauge` | `props.title` | 是 | 数据 | `partial` | 最小/最大值/标签 + 数值取值与格式编辑（静态门禁 + 往返单测） |
| `button` | `none` | 是 | 无 | `partial` | 按钮文字编辑（无标题属性）+ 点击动作保护（静态门禁 + 往返单测 + 浏览器实测） |
| `filterGroup` | `none` | 是 | 无 | `partial` | 关联筛选器/展示形态/对齐方式（无标题属性）（静态门禁 + 往返单测） |
| `text` | `props.title` | 是 | 无 | `partial` | 文本标题/正文/风格/最大行宽 + 富文本片段保护（静态门禁 + 往返单测） |
| `fieldText` | `props.title` | 是 | 数据 | `partial` | 字段文本标题/展示风格 + 字段绑定保护（静态门禁 + 往返单测） |
| `aiSummary` | `props.title` | 是 | 无 | `partial` | 智能总结标题/模式/正文/提示词 + 关联范围保护（静态门禁 + 往返单测） |
| `tabContainer` | `props.title` | 是 | 无 | `partial` | 标签页容器标题/风格/默认标签 + 页签标题与顺序编辑 + 子组件结构保护（静态门禁 + 往返单测） |
| `compositeCard` | `props.title` | 是 | 无 | `partial` | 复合卡片标题/图标/样式/分隔线 + 嵌套子组件保护（静态门禁 + 往返单测） |
| `keyValuePanel` | `props.title` | 是 | 数据 | `partial` | 键值对面板标题/风格 + 条目定义保护（静态门禁 + 往返单测） |
| `categoryBreakdown` | `props.title` | 是 | 数据 | `partial` | 分类占比卡标题/色块开关 + 字段绑定保护（静态门禁 + 往返单测） |
| `rankingCard` | `props.title` | 是 | 数据 | `summary` | 排行卡片标题/列宽/数据源 + 排行字段保护（静态门禁 + 往返单测） |
| `rankingDetailCard` | `props.title` | 是 | 数据 | `partial` | 排行明细卡标题/指标名/色调 + 明细项保护（静态门禁 + 往返单测） |
