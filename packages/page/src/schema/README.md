# 页面 Schema 定义（`packages/page/src/schema`）

以 Zod 定义页面元数据的机器可读结构，并由上级 [`../schema.ts`](../schema.ts) 与 [`../schema-canonical.ts`](../schema-canonical.ts) 同源导出运行期兼容 JSON Schema 与创作期规范态 JSON Schema。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 顶层页面结构与注册表 | `page.ts`、`registry.ts`、`primitives.ts` | 顶层字段增删或语义调整前须先完成 Schema 最小化评估。 |
| 组件与展示结构 | `component.ts`、`components/`、`presentation.ts`、`actions.ts`、`navigation.ts`、`chart-value.ts` | 组件 Schema 与 [`../page-types.ts`](../page-types.ts) 经 `type-parity.ts` 保持编译期对齐。 |
| 数据源、计算与组合源结构 | `data-source.ts`、`compute.ts`、`paged-join.ts`、`paged-union.ts`、`period-aggregation.ts` | 历史兼容字段必须显式标注 `.meta({ deprecated: true })`，由规范态视图自动剥离。 |
| 筛选、条件、IOC 页头与国际化 | `filter.ts`、`condition.ts`、`ioc-header.ts`、`map-geography.ts`、`i18n.ts` | 仅声明受控枚举与结构约束，禁止引入自由脚本或任意样式字段。 |
