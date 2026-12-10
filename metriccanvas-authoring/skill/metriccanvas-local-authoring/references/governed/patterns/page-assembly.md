# 整页拼装总蓝图：IOC 合同商务四级场景体系、分区容器铁律与组件搭档（`page-assembly`）

> **核心纪律**：① 所有看板页面数据源**一律采用真实 DQE 查询定义（`query` / `pagedJoin` / `pagedUnion`），严禁使用 `inline`**；② **严禁将分析报告（`report`）的章节叙事布局混入看板（`dashboard`）**——看板是满宽中性灰画布 + 盯盘与下钻导向，不放 `container: "panel"` 渐变章节框、不放 `aiSummary`、不放带大段评语的 `rankingDetailCard`。

## 1. IOC 合同商务四级页面场景地图（先定层级再选克隆基线）

| 层级与场景 | 纯正 IOC 看板结构（与报告严格区分） | 首选克隆黄金示例 |
| :--- | :--- | :--- |
| **L1 集团/全球总览大盘** | `plain` 页头 → `plain` 6 张独立白卡 `metricCard`（`2×6`，期间模式切换显隐同环比）+ `8:4` 区域地图配地区部/代表处排名表 | `golden-ioc-contract-business-overview` |
| **L2 专题治理大盘（行权效率/业务结果）** | `plain` 页头（重点国代+期间+组织树+客户分类）→ `plain` 无框口径小字 → `card` 满宽汇总表/代表处下钻表 → `card` 满宽**按各代表处 `-45°` 横向对比**双轴柱线图（`filterLayout:"toolbar"` 切中国区/海外 + `2天基线` 红线） | `golden-ioc-governance-efficiency-board` |
| **L3 代表处下钻多页签穿透页** | `plain` 返回页头（URL 传入 `rep-office-name`）→ `plain` 口径小字 → `plain` 4 张独立白卡 `metricCard`（点击 `selectTab` 切页签）→ `card` `tabContainer` 承载多维明细表与分布图 | `golden-ioc-rep-office-drilldown` |
| **L4 明细宽表与单项目立项档案** | 多指标账号拼表（`pagedJoin`）、商审驳回一对多补列（`pagedJoin.records`）、商审+合同合并表（`pagedUnion`），或 `plain` 左立项键值档案 + 右运作规范卡 + `card` 预测表 + `plain` 定性纪要卡 | ``scripts/cli.mjs scaffold`` 或 `golden-ioc-project-detail-profile` |

## 2. 分区容器（`section.container`）与白底卡片铁律

> **所有正文图表与业务内容都必须有白色卡片底！** 看板（`layout: "dashboard"`）的浅灰画布上，三类分区容器分工严格区分：

- **省略 `section.container`（看板默认单元白卡 — 图表并排首选！）**：
  - 看板形态下省略 `section.container` 时，分区外框透明、**每个组件单元格（`.cell`）自动渲染为独立白色圆角卡片（白底 + 14px 16px 内边距 + 轻阴影）**，无双层套卡。
  - **2 个及以上图表并排（如左 `lineChart(span:6)` + 右 `barChart(span:6)`，或 `barChart + pieChart`）必须省略 `section.container`**，让每张图表各自拥有干净的白色卡片底！
- **`"container": "card"`（整分区共用一张白色大卡片）**：
  - 用于承载**单张满宽 `table(span:12)`**（标题直接写在 `table.props.title`，不写分区 `title`）、**单张满宽 `tabContainer(span:12)`**、**单张满宽专题图表 `compositeCard(span:12, variant:"metricGrid", filterLayout:"toolbar")`**，或需要共底的一组图表。
- **`"container": "plain"`（无外框透明画布 — 严禁直接放裸图表！）**：
  - **仅用于**：① 首分区独占 `iocHeader(span:12)`；② 顶部无框口径说明 `text(span:12, variant:"plain")`；③ 自带白卡外壳的独立组件并排（如 `metricCard` 矩阵、`mapChart(8) + table(4)`、`keyValuePanel(7) + compositeCard(5)`）。
  - **严禁把 `lineChart` / `barChart` / `pieChart` / `gaugeChart` / `radarChart` / `scatterChart` 直接放进 `container: "plain"`**——它们自身不画白底，`plain` 下会裸露在浅灰背景上（`scripts/cli.mjs lint` 会报 `PLAIN_SECTION_BARE_CHART`）！
- **看板严禁使用 `"container": "panel"`**（`panel` 居中图标渐变章节框专属于 `layout: "report"` 分析报告）。

## 3. 页头排布、全局参数与合法嵌套

- **页头同行紧跟标题 + 固定前两格顺序**：常规 1–4 个筛选器全部保留在 `iocHeader.props.filterIds` 并配 `presentation: { layout: "inline", collapse: "none" }`，**固定顺序为：第 1 格「仅看重点国代」等范围布尔开关（如有）、第 2 格「统计时间（`timeRange`/`timePoint`）」（无开关时放第 1 格）、其余区域/产品线/客户分类等放后面**，紧跟标题右侧不折行；并排多个维度下拉时每个配明确的 `emptyLabel`（如 `"全部区域"`、`"全部云服务"`）。
- **输入贯通**：`params.query.dimensions`（默认键名 `dim_value_list`）承接上级下钻维度，`params.display`（初始键名 `value`）供 `iocHeader.props.identity` 动态展示；页级公共筛选挂入 `iocHeader.props.filterIds`，单张图表卡专属切换（如「中国区/海外」）放入 `compositeCard` 内 `filterGroup`；所有 `query` 源经 `filterBindings` / `paramBindings` 绑定且**零 `source.initial`**，`pagedJoin.records` 补列基础资料表显式声明 `notApplicableFilters`。
- **仅此 4 类合法嵌套容器**：① `sections[].components`；② `compositeCard.props.components`；③ `tabContainer.props.tabs[].components`；④ `table.props.rowExpansion.table`。
- **严禁禁忌**：严禁看板数据源使用 `inline`；严禁 `pieChart.ring` 填布尔值；严禁 `table` 同开 `rowExpansion` 与 `toolbar.export`；严禁后端查询分页表写 `props.defaultSort`（须写数据源 `ordering`）。
