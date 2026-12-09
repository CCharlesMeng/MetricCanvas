# 场景范式：IOC 代表处下钻多页签穿透页（`ioc-rep-office-drilldown`）

- **克隆基线**：`examples/golden-ioc-rep-office-drilldown.json`（对应真源：`rep-office-execution-efficiency.json`、`rep-business-result.json`、`region-auth-norms-detail.json`）。
- **适用业务场景**：从总览或专题大盘点击某个“代表处”下钻进入的三级综合穿透页，按传入代表处过滤核心指标卡，并通过底部多页签承载多维明细表与区间分布图。
- **核心分区容器与拼装范式（严禁把页头、口径与指标卡塞进同一缺省分区）**：
  1. `page-header-section`（`"container": "plain"`）：顶层声明 `params.query.dimensions:[{id:"rep-office-name",dim_name:"代表处"}]`；`iocHeader` 设 `back:"auto"` 自动支持返回上级大盘。
  2. `top-note-section`（`"container": "plain"`）：无框口径小字 `text(variant:"plain")`。
  3. `kpi-section`（`"container": "plain"`）：4 张独立白卡 `metricCard(span:3 × 4)` 直接排在浅灰画布上；在 `rows[].action` 配置 `selectTab:{componentId:"detail-tabs",tabId:"..."}` 实现点击指标直接展开下方对应明细页签。
  4. `detail-section`（`"container": "card"`）：承载 `tabContainer(span:12, contentLayout:"grid")`——页签内可放客户/账号/云服务多维明细表、框架执行率四档区间分布图，以及 `pagedJoin.records` 高风险合同关联表（基础资料表声明 `notApplicableFilters` 豁免期间筛选）。
