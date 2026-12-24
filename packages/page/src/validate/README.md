# 页面校验内核（`packages/page/src/validate`）

负责页面文档的结构校验、跨字段语义不变量、数据源与组件绑定约束以及可定位的中文错误报告。入口由上级 [`../validate.ts`](../validate.ts) 编排，串联 `structure-validator.ts` 与各子域校验器。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| JSON Schema 结构校验与诊断提示 | `structure-validator.ts`、`schema-diagnostic-context.ts` | 校验前不修改调用方原始文档；错误路径使用规范 JSON Pointer。 |
| 数据源结构与查询结果约束 | `data-sources.ts`、`data-source-structure-errors.ts`、`validate-query-results.ts`、`validate-object-query.ts` | queryModes 根映射冲突不阻断合法分支投影，映射错误定位到各 case 的 fieldMappings。结果字段契约、查询字段映射与结果绑定上下限在此统一拦截。 |
| 组合查询源与分页合并源校验 | `validate-paged-join.ts`、`validate-record-join.ts`、`validate-paged-union.ts`、`union-structure-errors.ts` | 默认排序与组合初始行视图比较须使用 `canonicalizeJson`（保序且忽略对象键序）。 |
| 筛选、期间、计算与行过滤校验 | `filters.ts`、`time-extension-validation.ts`、`period-comparison-validation.ts`、`period-aggregation-validation.ts`、`compute.ts`、`row-filter-validation.ts` | 跨字段规则仅依赖声明信息，不依赖外部数据行。 |
| 分区与组件绑定校验 | `sections.ts`、`components/`、`bindings.ts`、`navigation-target-validation.ts`、`chart-value-validation.ts`、`invariants.ts` | 组件类型校验按注册表穷尽分发；行回退与文件名规则分别归口 `validate-cell-fallbacks.ts` 与 `file-name.ts`。 |
