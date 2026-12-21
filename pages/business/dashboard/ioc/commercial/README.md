# 合同商务看板

## 合同商务总览

入口 `/pages/contract-business-overview`。[页面 JSON](contract-business-overview.json)。选择全球或清空区域时检查地区部指标明细，选择地区部时检查所属代表处，选择代表处时检查所选代表处。从地区部或代表处清空后刷新，表格仍按地区部展示。正文共用六张指标卡。当前地图和七列表格使用同一份 DQE 组织明细，包含测算销毛与核算销毛偏差和代表处 SDT 决策时长。普通 Playground 需要接入业务 DQE 和 IOC Region 候选；本地合同总览预览可以使用合成候选与 DQE Sim。

悬浮地图点位检查大标题和四行指标。净商务折扣、净付费金额各与同比同排，随后是框架执行率和测算销毛与核算销毛偏差。点位名称后用 400 字重显示净商务折扣。顶部折扣卡与地图折扣均用同比。提示数值默认黑色，正向变化用绿色、负向变化用红色。通过 Playground 浏览器用例延迟折扣、毛利率成员，核对组织行先显示点位，折扣回来后追加标签数值，毛利率差最后补齐。用例使用合成 HTTP 响应。

选择地区部后，检查代表处图钉位于名称框内左侧。从名称框点选代表处，页头区域与地图镜头一同切换。本地预览仅为地区部提供显式视口。代表处选中后按底图边界自动取景。可用中国地区部和上海代表处验收中国底图聚焦，用拉美地区部和巴西代表处验收世界底图聚焦。

点击五张指标卡的主指标检查目标地址与统计期间。全球和地区部使用既有业务结果指标、行权效率和行权规范入口。代表处的净商务折扣、框架执行率、决策意见闭环率和重大／高风险合同率进入 `/pages/rep-business-result`，并通过 `business-result-tab` 定位对应页签；SDT 决策时长进入 `/pages/rep-office-execution-efficiency`。测算销毛与核算销毛偏差只展示数值。普通点击与新标签页应携带相同参数。模拟结果只用于检查本地交互。

统计期间链接只传期间值。「近一年」由目标页按自己的定稿月计算；目标页缺少可用定稿日期时按当前月计算。明确选择的年、季、月以期间值传入，目标页应用自己的时间边界。

宽屏下右表约为 1.6 张指标卡宽。点击表格右上角放大按钮后，表格占满整行、同行地图收起。再次点击恢复并排布局。

## 商务决策明细：审批人下钻筛选

页面：`business-decision-all-details.json`，沿用户提供的业务 JSON 局部修改。主目标是 URL 查询参数 `approver-name` 经主表的 `paramBindings` 下推到 DQE 字段 `审批人姓名`；它不是维度候选筛选器，商务基本信息补列不消费它。标题继续读取同一个参数。

入口：`/pages/business-decision-all-details?approver-name=合成审批人甲&mtime=month:2026-11`。

本地预览使用 DQE Sim 的合成数据，页面不包含 inline、initial 或专用模拟开关。在当前工作树分别启动：

```sh
DQE_SIM_PORT=18387 pnpm --filter @metriccanvas/dqe-sim dev
DQE_SIM_PORT=18387 pnpm --filter playground dev --host 127.0.0.1 --port 5187 --strictPort
```

浏览器 Network 过滤 `execute` 后刷新，可检查对象主表请求的 `filter.fields` 含 `审批人姓名 = 合成审批人甲`，补列只带原有区域／代表处业务条件及商务 ID 关联条件。没有独立审批人候选查询。组织树候选由 Playground 复用现有 IOC Region 合成候选 Adapter 提供，业务数据仍经标准 execute HTTP 查询 Sim。

验收：甲共24条；将参数改成乙共6条；无匹配姓名显示空结果；省略参数共30条。原有期间、区域、搜索、商务类型筛选、导出和本地完整关联分页保留。IOC Header 承接标题、期间、单选组织树及原说明。根据用户最新收口重点，本轮不切换后端分页，也不添加未经真实数据上下文确认的记录唯一字段。

此页需包含记录成员独立消费参数修复的引擎／校验器。生产 DQE 字段、权限、数据与稳定分页未由 Sim 证明。浏览器证据见 `docs/evidence/2026-11-02-record-join-query-params/business-page/`。

商务类型使用6.80列声明 `enumValues`：字符串0显示项目商务框架，字符串1显示项目非框架；表头是前端完整枚举，不请求动态候选，筛选仍提交原编码。单元格与Excel均显示中文。需要本轮支持列枚举的引擎；此能力不改变审批人参数或既有分页。

合同商务总览地理资料由 Operation Map 统一接入，部署时同步提供 `regionDepartment` 展示事实；`regions` 与 `offices` 的 `org-key` 字段已声明 `defaultFormat: { "type": "dictionary", "id": "region-dept-short" | "rep-office-short" }`，集成应用全局注入 `displayDictionaries` 后，地图与总览明细表（含导出）同步展示简称，未声明该格式的其他页面不受影响。详见 [OM 地图接入](../../../../../docs/operation-map-geography.md) 与 [OM 展示字典接入 Handoff](../../../../../docs/integrations/om-display-dictionaries-handoff.md)。

合同商务总览中，全球、地区部和代表处的明细表均占四栏，外框总高 576 px。表体显示全部返回的行，超过可用高度时在表内滚动，放大或还原表格时沿用该高度。

## 业务结果指标：独立合计与 IOC 页头

入口 `/pages/business-result-metrics`（[页面 JSON](business-result-metrics.json)）。Dashboard 页面在 IOC 页头首行展示重点国代开关、统计期间、区域和客户分类，第二行展示「净商务折扣筛选项」（业务类型与云服务排除项）。云服务排除项禁用 URL 同步，按业务类型应用联动默认值；汇总行与代表处多来源并集由合成 DQE 回归覆盖（详见 `apps/playground/tests/filters/business-result-summary-time.browser.ts`、`business-result-slow-period.browser.ts`、`business-type-levels.browser.ts`、`apps/playground/tests/charts/composite-card-header.browser.ts` 与 `apps/playground/tests/ioc-header/ioc-header-layout.browser.ts`）。

## 行权效率：区域层级与站点筛选

入口 `/pages/governance-compliance`（[页面 JSON](governance-compliance.json)）。Schema 6.152 完整查询页面：顶部保留重点国代 `key-rep-only`，Region 处于 `geo` 层级或 `全球` 时显示四组「中国区 / 海外」按钮并消费对应站点筛选；进入具体地区部或代表处时隐藏按钮并通过绑定 `when` 暂停对应谓词；`region-dept-norms` 与 `rep-office-norms` 分别声明 `"region-dept"` / `"rep-office"` 授权范围 `rowFilter`。回归入口：`apps/playground/tests/filters/governance-compliance-filters.browser.ts` 与 `tests/governance-compliance-filters.test.ts`。

## 商务驳回明细与每页 10 条分页变体

- 完整读取组合查询版：入口 `/pages/business-rejection-details`（[页面文档](../../ioc-archive/business-rejection-details.json)），由审批驳回主查询与商务基本信息通过组合查询源关联，按审批期间筛选并统一搜索、排序与分页。
- 每页 10 条查询分页版：入口 `/pages/business-rejection-details-pagination-10`（[页面文档](../../ioc-archive/business-rejection-details-pagination-10.json)），主查询每页 10 条并按当前页商务 ID 补查责任人与生命状态。

## 业务结果指标（多期计算与独立汇总对照版）

入口 `/pages/business-result-metrics-2`（[页面文档](../../ioc-archive/business-result-metrics-2.json)）。保留业务结果指标多期计算与表格置顶汇总行的业务对照页面，用于与主页面 `/pages/business-result-metrics` 对照校验。

## 合同商务成熟度得分与期间联动变体

- 基础版：入口 `/pages/contract-maturity-score`（[页面文档](contract-maturity-score.json)），以统计期间模式切换指标卡与地区部、代表处表格的期间列组。
- 期间联动预览版：入口 `/pages/contract-maturity-score-linked`（[页面文档](contract-maturity-score-linked.json)），保留期间模式条件同步切换指标卡与两张表格列组的对照版本。

