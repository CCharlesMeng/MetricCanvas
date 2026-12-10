# 范式：多指标横向拼表（Multi-Metric Table）

> 拓扑特征：同一行主对象，从多个查询源按业务键横向补列，要求后端分页、排序、筛选与搜索一致。

## 1. 先选子形态（二选一，不可混用）

| 判断条件 | 选择形态（及 ``scripts/cli.mjs scaffold`` 的 `kind`） | L1 黄金示例 |
| :--- | :--- | :--- |
| 关联键在主表唯一（一键一行），且所有成员支持同一套业务筛选 | 标准 `pagedJoin`（`kind: "multi-metric-paged-join"`） | [golden-multi-metric-paged-join.json](../examples/golden-multi-metric-paged-join.json) |
| 主表存在“一对多”记录（多条记录共享同一业务键），**或**补列源不支持主表的某项业务筛选（如账期） | `pagedJoin.records`（`kind: "multi-metric-record-join"`） | [golden-multi-metric-record-join.json](../examples/golden-multi-metric-record-join.json) |

## 2. 跨节点对齐清单（6 处必须一致）

1. **行键与关联键分离**：一键一行时 `rowKey` 与成员 `key.field` 同为主键；一对多记录时 `rowKey` 必须是主表唯一记录字段（如 `record-id`），成员 `key` 为共享关联键（如 `biz-id`）。
2. **选页权（`canSelectPage`）**：`records` 模式下仅基准成员设为 `canSelectPage: true`，补列成员必须为 `false`。
3. **筛选豁免与专属查询参数**：`records` 模式下补列源不支持的业务筛选显式写入 `notApplicableFilters`；查询参数 `paramBindings` 可只挂在适用成员，不强求全部成员消费。
4. **后端分页与排序唯一落点**：`table.props.pagination.mode` 与数据源 `pagination.mode` 均用 `"query"`；默认排序和可排序列必须写在 `dataSources.<id>.source.ordering`，**禁止**使用 `props.defaultSort`；`columns[].sortable: true` 必须落在 `ordering.sortableFields` 且所属成员具备 `canSelectPage: true`。
5. **搜索栏**：`toolbar.search.fields` 仅填有真实 `queryField` 且可下推的字段；多字段 OR 依赖网关 `encodeSearch`。
6. **页头规范**：统一用首 section 组件 `type: "iocHeader"`，禁止根级 `iocHeader` 或 `dashboardToolbar`。

## 3. 关联规则

- 数据源模型选型边界：`specs/data-sources.md`
- 表格列/固定列/导出配置：`components/table.md`
