# 范式：多对象纵向合并表（`multi-object-table`）

- 基线：`golden-multi-object-paged-union`（``scripts/cli.mjs scaffold`` `kind:"multi-object-paged-union"`）。
- 对齐清单：
  1. 成员唯一行键三选一（可混用）：`rowKey` / `rowKeyFields`（≥2 非空维度）/ `rowKeyGeneration:"uuid"`。
  2. 统一投影：各成员 `projection` 覆盖统一输出字段；来源标签写 `{"value":"合同"}`，缺列写 `{"value":null}`。
  3. 排序与分页：`pagination.mode:"query"`，排序只写合并源 `ordering.default`/`ordering.sortableFields`，禁 `props.defaultSort`。
  4. 分流下钻：声明 `sourceField` 与原始主键，链接列用 `navigateBySource` 路由不同目标页。
  5. 搜索：`toolbar.search.fields` 指向统一输出字段（依赖 `encodeSearch`）。关联 `specs/data-sources`、`components/table`。
