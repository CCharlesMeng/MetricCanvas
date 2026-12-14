# 场景范式：IOC 合同商务总览大盘（`ioc-contract-overview`）

- **克隆基线**：`examples/golden-ioc-contract-business-overview.json`（对应真源：`pages/business/dashboard/ioc/commercial/contract-business-overview.json`）。
- **适用业务场景**：集团/全球级合同商务一级总览页，一屏汇聚商务折扣、框架执行、结算毛利、决策闭环、高风险合同与商审SDT时效六大指标，下方左图右表按地理区域联动下钻。
- **12 列栅格与真实联动机制**：
  - **页头（`iocHeader`, `span:12`）**：挂载 `mtime`（`display:"period", periodModes:["year","quarter","month","last12Months"]`）与三级组织树 `region`（`geo → region-dept → office`，查询通过 `levelQueryFields` 分级下推）。
  - **六宫格指标带（`metricCard × 6`, 每张 `span:2`）**：主指标配 `metricCode`/`tipCode` 定义气泡；利用 `changes[].visibleWhen` 读取 `{ filter:"mtime", part:"mode", op:"in", values:[...] }`，选年/近12月时显示“同比”、选月/季时自动切“环比”；卡片点击 `navigate` 跳二级专题大盘。
  - **主分析区（`8 + 4`）**：左 `mapChart(span:8)` 展示分省框架执行率色阶与多指标悬停提示；右 `table(span:4)` 展示区域排名，地区部源配 `rowFilter:[{field:"region-dept-name",in:"region-dept"}]` 仅展示页头启用地区部，点击区域名携带 `rep-office-name` 下钻三级代表处页。
