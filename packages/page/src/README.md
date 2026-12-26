# 页面协议源码总览（`packages/page/src`）

`index.ts` 维护对外契约面，`internal.ts` 聚合渲染/取数期（`internal-runtime.ts`）与设计/编辑期（`internal-design.ts`）两域内部原语。`internal-edit.ts` 收拢无须派生 Schema 的编辑操作，供离线创作使用，并由 `internal-design.ts` 统一重导出。`page.ts` 与 `page-types.ts` 定义页面与组件能力推导，`version.ts` 与 `version-bounds.ts` 维护唯一协议版本真源。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 页面 Schema 与双视图派生 | [`schema/README.md`](schema/README.md)、`schema.ts`、`schema-canonical.ts` | 兼容读取 Schema 与创作期规范态 Schema 同源派生，不手工分叉。 |
| 结构校验与语义不变量 | [`validate/README.md`](validate/README.md)、`validate.ts` | 先通过结构校验再执行语义检查；校验错误只报告路径与脱值原因。 |
| 页面数据源、依赖与结果契约 | [`query/README.md`](query/README.md)、`query.ts` | 结果依赖（`resultSourceIds`）与定义依赖（`definitionSourceIds`）严格分界。 |
| 页面参数声明、提取与实例化 | [`params/README.md`](params/README.md) | 参数提取不改写原文档与 `sourceKey`；实例化与筛选初值回填只作用副本。 |
| 历史兼容与版本升级 | `normalize/compatibility.ts`、`upgrade/` | 历史字段仅在入口反腐败层归一化，内核只消费规范态文档。 |
| 筛选、期间、表格与 IOC 策略 | `filters/`、`period/`、`table/`、`ioc/` | 纯确定性函数，禁止引入网络、浏览器状态或渲染框架依赖。 |

新增导出前须核对 `internal-runtime.ts` 与 `internal-design.ts` 的阶段归属，避免把设计编辑逻辑带入渲染路径。
