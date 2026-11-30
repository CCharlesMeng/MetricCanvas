# 机制：页面数据源选型与边界（封闭集 1/4）

> 绑定 Schema 真源：`packages/page/src/schema/{data-source,paged-join,paged-union,compute}.ts`
> 职责边界：只描述 5 种 `dataSource.type` 的选型判据与隐形前提；字段结构查 `schema.authoring.dashboard.json`，报错修复按 `validate` 诊断执行。

## 1. 五种数据源唯一选型矩阵

| 需求特征 | 唯一正确 `source.type` | 关键判据与禁忌 |
| :--- | :--- | :--- |
| 静态演示/常量配置 | `inline` | 不可用演示行伪装真实接数；默认本地分页与 `props.defaultSort` |
| 单一查询源（单指标/单对象明细） | `query` | 大结果明细走 `pagination.mode="query"`；本地排序/全量计算才用 `resultScope="complete"` |
| 同行对象按业务键**横向补列**（多指标表） | `pagedJoin` | 一键一行用标准模式；一对多主记录或补列源不支持部分筛选时必须开 `records` + `notApplicableFilters` |
| 多来源记录**纵向合并**并全局排序（多对象表） | `pagedUnion` | 保留重复记录；每成员独立声明 `rowKey` / `rowKeyFields` / `rowKeyGeneration`，统一 `ordering` |
| 对**已完整读取**的源做派生计算（比率/聚合） | `compute` | 禁止拿当前分页切片当完整输入；需要后端分页按页计算时走 `pagedJoin` 行计算 |

## 2. 后端分页 / 排序 / 搜索的 4 条核心边界

1. **排序唯一归属**：本地完整结果用 `table.props.defaultSort`；查询分页 / `pagedJoin` / `pagedUnion` 必须走数据源 `ordering`（或查询 `order_by_field`），二者互斥。
2. **选页成员独占**：`pagedJoin` 的默认排序、远程表头默认筛选必须落在 `canSelectPage: true` 的成员；`records` 模式下补列成员不可接管选页。
3. **筛选绑定真实性**：静态声明 `filterBindings` 通过校验不代表 DQE 支持该字段；补列源不支持的筛选必须走 `records` + `notApplicableFilters`，禁止硬塞虚假绑定。
4. **搜索下推前提**：单字段搜索默认下推 `contains`；查询分页多字段 OR（`toolbar.search.fields` 多列）需要宿主网关提供 `encodeSearch`；带字段切换或跨槽单字段搜索使用 `toolbar.search.options`。
