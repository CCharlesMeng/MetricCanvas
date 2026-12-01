# 场景范式：IOC 行权效率与业务结果专题看板（`ioc-governance-topic-board`）

- **克隆基线**：`examples/golden-ioc-governance-efficiency-board.json`（对应真源：`governance-compliance.json`、`business-result-metrics.json`、`region-authorization-norms.json`）。
- **适用业务场景**：合同商务二级专题治理看板（如行权效率、行权规范、业务结果指标）。采用纯正 **IOC「上表下横向对标图」满宽盯盘流**（区别于分析报告的章节综述+月度趋势+评语排行）。
- **核心分区容器与纵向结构（严禁缺省 `section.container`）**：
  1. `page-header-section`（`"container": "plain"`）：独占 `iocHeader`，挂载四大标准筛选——① `key-rep-only`（`boolean` 仅看重点国代，`whenTrue:["是"]`）；② `mtime`（`period` 期间）；③ `region`（三级组织树 `tree`）；④ `customer-category`（`卓越NA/战略NA/核心NA` 多选）。
  2. `notice-section`（`"container": "plain"`）：独占 `text(variant:"plain")`（如 `注：不含混合云（HCS）的数据`），无白框直接落在浅灰画布上。
  3. `rep-office-norms-section`（`"container": "card"`）：满宽 `table(span:12)`（配 `props.title`、`rowNumber`、搜索与导出，点击代表处列 `navigate` 穿透至三级代表处页；有地区部层级时可在上方再加一张 `card` 满宽地区部汇总表）。
  4. `sdt-duration-chart-section`（`"container": "card"`）：满宽 `compositeCard(span:12, variant:"metricGrid", filterLayout:"toolbar")`，工具栏左置 `filterGroup(display:"buttons")` 切换「中国区/海外」，下方放 `barChart(dualAxis:true)`——**横轴为各代表处名称**（配 `categoryLabels:{mode:"all",rotate:-45}`），主轴柱图展示各代表处实测值、副轴常量折线 `value: 2` 展示 `2天达标基线`。
