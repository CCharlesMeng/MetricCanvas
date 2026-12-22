# 范式：多指标横向拼表（`multi-metric-table`）

> 同一行主对象按业务键从多源横向补列，统一后端分页、排序、筛选与搜索。

| 判断条件 | 形态（``scripts/cli.mjs scaffold`` `kind`） | 黄金示例 |
| :--- | :--- | :--- |
| 关联键唯一且全员支持同套筛选 | `pagedJoin`（`multi-metric-paged-join`） | `golden-multi-metric-paged-join` |
| 一对多记录或补列源不支持部分筛选 | `pagedJoin.records`（`multi-metric-record-join`） | `golden-multi-metric-record-join` |

对齐清单：
1. 行键与关联键：一键一行共用主键；一对多时 `rowKey` 为唯一记录键，成员 `key` 为关联键。
2. 选页权：`records` 模式仅基准成员 `canSelectPage:true`，补列成员 `false`。
3. 豁免与参数：补列豁免写 `notApplicableFilters`；`paramBindings` 按适用成员挂载。
4. 分页排序：`pagination.mode:"query"`；排序只写数据源 `ordering`，禁 `props.defaultSort`；`sortable:true` 须在 `ordering.sortableFields` 且所属成员 `canSelectPage:true`。
5. 搜索与页头：`toolbar.search.fields` 仅填真实 `queryField`（依赖 `encodeSearch`）；页头统一 `iocHeader`。
6. 关联：`specs/data-sources`、`components/table`。
