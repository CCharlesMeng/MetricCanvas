# 工作台文档改写与检查器

`document-edit.ts` 持有本地纯函数文档改写与双投影（`canvasDocument`、`pageDocument`、`authoringSections`），`Inspector.svelte` 装配检查器面板与组件清单，`property-edit.ts` 和 `schema-editor.ts` 驱动组件属性编辑。正式页面协议内部辅助经由 `../../page-bridge.ts` 接入。

| 修改目标 | 实现位置 | 需要保持的行为 |
| --- | --- | --- |
| 工作副本双投影、移动、删除与基础编辑 | `document-edit.ts` | 每次改写先深克隆，出口统一过滤空内容分区并过 `validate`；`section.title` 允许合法 `TextValue`（字符串、参数/筛选引用或 `parts` 组合）。双投影比对复用 `@metriccanvas/page` 的 `canonicalizeJson`。 |
| 组件推荐与单组件形态切换 | `component-selection.ts`、`component-building.ts`、`chart-value-conversion.ts` | 仅局部推导目标组件 `type`/`props`，保留组件 `id`、宽度、数据槽与兼容图表常量；不运行整页装配器。 |
| 通用属性与 Schema 驱动表单编辑 | `property-edit.ts`、`schema-editor.ts`、`schema-editor-labels.ts`、`ComponentProperties.svelte` | 在副本上通过 `findComponent` 按分区+组件双重定位；字段引用、表格列（`TableColumnsEditor.svelte`）与置顶汇总行（`table-pinned-edit.ts`）改写后必须整体通过校验。 |
| 报告基准期、时间口径与 IOC 页头 | `report-date-edit.ts`、`report-date-bindings.ts`、`period-policy-edit.ts`、`ReportDateProperties.svelte`、`IocHeaderEditor.svelte` | 保留既有筛选与查询绑定；`iocHeader` 强制占满 `span: 12`。 |
| 展示条件与清单重排 | `condition-editor.ts`、`ConditionProperties.svelte`、`ConditionRuleEditor.svelte`、`component-list-order.ts` | 清单拖拽与搭建画布共用同一套插槽换算；条件编辑只读写合法展示条件，不生成查询或修改权限。 |

所有编辑函数保持纯函数与原子性：校验失败时原样返回错误，不部分改写当前工作副本。
