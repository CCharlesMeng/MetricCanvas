# 范式：多对象纵向合并表（Multi-Object Table）

> 拓扑特征：多个独立业务查询源（如合同与商务）逐行纵向合并进同一张表，统一列展示、全局排序、后端分页、搜索，并按来源路由不同详情页。

## 1. 权威参考

- L1 黄金示例：[golden-multi-object-paged-union.json](../examples/golden-multi-object-paged-union.json)（脚手架 ``scripts/cli.mjs scaffold`` 传 `kind: "multi-object-paged-union"`）

## 2. 跨节点对齐清单（5 处必须一致）

1. **成员唯一行键策略（每成员三选一，可同页混用）**：
   - 单字段唯一键：`rowKey`
   - 组合唯一键：`rowKeyFields`（至少 2 个非空维度字段）
   - 允许无业务主键且保留重复行：`rowKeyGeneration: "uuid"`
2. **统一投影与缺字段处理**：所有成员 `projection` 必须覆盖统一输出字段；来源标签用常量 `{"value": "合同"}`；缺失列显式写 `{"value": null}`，禁止靠同名猜测自动映射。
3. **全局排序与后端分页**：表格 `pagination.mode: "query"`，`rowKey` 绑定合并源的 `rowKey`；整体排序只写在合并源 `ordering.default` 与 `ordering.sortableFields`（使用最终输出字段名），**禁止**使用 `props.defaultSort`；表格 `columns[].sortable: true` 必须全部在 `ordering.sortableFields` 中声明。
4. **按来源分流下钻**：合并源声明 `sourceField`（如 `memberId`），并在 `projection` 中保留原始主键（如 `localRowId`）；链接列使用 `navigateBySource` 按 `sourceField` 分发至不同目标页。
5. **搜索与运行前置**：`toolbar.search.fields` 指向统一输出字段，底层依赖各成员真实 `queryField` 映射及网关多字段 OR 能力（`encodeSearch`）。

## 3. 关联规则

- 数据源模型选型边界：`specs/data-sources.md`
- 表格列/固定列/导出配置：`components/table.md`
