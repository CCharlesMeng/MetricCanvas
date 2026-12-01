# 整页拼装总蓝图：IOC 合同商务四级场景体系、分区容器铁律与组件搭档（`page-assembly`）

> **核心纪律**：① 所有看板页面数据源**一律采用真实 DQE 查询定义（`query` / `pagedJoin` / `pagedUnion`），严禁使用 `inline`**；② **严禁将分析报告（`report`）的章节叙事布局混入看板（`dashboard`）**——看板是满宽中性灰画布 + 盯盘与下钻导向，不放 `container: "panel"` 渐变章节框、不放 `aiSummary`、不放带大段评语的 `rankingDetailCard`。

## 1. IOC 合同商务四级页面场景地图（先定层级再选克隆基线）

| 层级与场景 | 纯正 IOC 看板结构（与报告严格区分） | 首选克隆黄金示例 |
| :--- | :--- | :--- |
| **L1 集团/全球总览大盘** | `plain` 页头 → `plain` 6 张独立白卡 `metricCard`（`2×6`，期间模式切换显隐同环比）+ `8:4` 区域地图配地区部/代表处排名表 | `golden-ioc-contract-business-overview` |
| **L2 专题治理大盘（行权效率/业务结果）** | `plain` 页头（重点国代+期间+组织树+客户分类）→ `plain` 无框口径小字 → `card` 满宽汇总表/代表处下钻表 → `card` 满宽**按各代表处 `-45°` 横向对比**双轴柱线图（`filterLayout:"toolbar"` 切中国区/海外 + `2天基线` 红线） | `golden-ioc-governance-efficiency-board` |
| **L3 代表处下钻多页签穿透页** | `plain` 返回页头（URL 传入 `rep-office-name`）→ `plain` 口径小字 → `plain` 4 张独立白卡 `metricCard`（点击 `selectTab` 切页签）→ `card` `tabContainer` 承载多维明细表与分布图 | `golden-ioc-rep-office-drilldown` |
| **L4 明细宽表与单项目立项档案** | 多指标账号拼表（`pagedJoin`）、商审驳回一对多补列（`pagedJoin.records`）、商审+合同合并表（`pagedUnion`），或 `plain` 左立项键值档案 + 右运作规范卡 + `card` 预测表 + `plain` 定性纪要卡 | `table.scaffold` 或 `golden-ioc-project-detail-profile` |

## 2. 分区容器（`section.container`）必写铁律（严禁缺省导致双层套卡！）

> 省略 `section.container` 会回退到带内边距和单元格边框的包裹框，若把 `iocHeader`、口径文案或自带白卡外壳的 `metricCard` / `compositeCard` 塞进缺省分区，会产生外包大白框与双层套卡（误呈报告章节观感）！

- **`"container": "plain"`（无外框透明画布，组件直接排在浅灰底色上）**：
  1. **页头独占首分区**：仅放 `iocHeader(span:12)`；
  2. **顶部口径说明分区**：仅放 `text(span:12, variant:"plain")`（如 `注：不含混合云（HCS）的数据`，一行干净小字直接落在浅灰画布上，严禁套白框）；
  3. **多张独立白卡并排分区**：如 6 卡/4 卡 `metricCard` 矩阵、`mapChart(8) + table(4)`、`keyValuePanel(7) + compositeCard(5)`、3 列并排 `fieldText` 纪要卡。
- **`"container": "card"`（单张白色大卡片分区，纵向堆叠）**：
  - 用于承载**单张满宽 `table(span:12)`**（标题直接写在 `table.props.title`，不写分区 `title`）、**单张满宽 `tabContainer(span:12)`** 或 **单张满宽专题对标图表 `compositeCard(span:12, variant:"metricGrid", filterLayout:"toolbar")`**。
- **看板严禁使用 `"container": "panel"`**（`panel` 居中图标渐变章节框专属于 `layout: "report"` 分析报告）。

## 3. 全局参数、筛选贯通与合法嵌套

- **输入贯通**：`params.query.dimensions`（默认键名 `dim_value_list`）承接上级下钻维度，`params.display`（初始键名 `value`）供 `iocHeader.props.identity` 动态展示；页级公共筛选挂入 `iocHeader.props.filterIds`，单张图表卡专属切换（如「中国区/海外」）放入 `compositeCard` 内 `filterGroup`；所有 `query` 源经 `filterBindings` / `paramBindings` 绑定并保留 `initial` 快照，`pagedJoin.records` 补列基础资料表显式声明 `notApplicableFilters`。
- **仅此 4 类合法嵌套容器**：① `sections[].components`；② `compositeCard.props.components`；③ `tabContainer.props.tabs[].components`；④ `table.props.rowExpansion.table`。
- **严禁禁忌**：严禁看板数据源使用 `inline`；严禁 `pieChart.ring` 填布尔值；严禁 `table` 同开 `rowExpansion` 与 `toolbar.export`；严禁后端查询分页表写 `props.defaultSort`（须写数据源 `ordering`）。
