# 数据计算场景

## 条件显隐与关联依赖

入口 `/pages/data-formats-and-compute`，显式 Dashboard，使用 IOC 页头和页面中真实的图表／表格声明。无必填 URL 参数；在仓库根执行 `pnpm --filter playground exec playwright test tests/data/conditional-compute-demand.browser.ts --workers=1`，浏览器在 DQE HTTP 边界注入合成响应。手动访问需配置能返回 `name`、`amount`、`baseline`、`change-month/quarter/year` 的合成数据网关，不代表真实业务数据。

切换月／季／年，观察图表始终保留当前值与全局均值，仅显示本模式的变化系列；共享表格的变化列同步切换。Network 中每个活动消费者组只出现对应的 `change-*` 查询，另外两个变化源不查询且不报错。点击表格“导出”，Excel 只包含当前模式的变化列与相同合成值。需要移植时保留 `trend.compute` 的关联关系、期间能力和列／系列条件；将合成查询、字段及筛选绑定替换为可信业务定义，不复制合成值。共享消费者、后续计算、真实错误、查询视图和迟到响应的边界由 `packages/engine/runtime/tests/conditional-demand.test.ts` 补充验收。

## 条件显隐与按需取数

入口 `/pages/data-formats-and-compute`，显式 Dashboard，表格和柱线组合图复用现有布尔及维度筛选。页面声明合成查询；自动浏览器验收拦截 DQE HTTP 并返回合成数据，执行 `pnpm --filter playground exec playwright test tests/data/conditional-query-demand.browser.ts` 即可启动页面试验场并观察。手动浏览需向已配置的数据网关提供同名合成字段，不代表真实业务查询。

初始勾选“显示明细”时查询评分与达成率；取消后评分列消失且补充查询停止，图表只请求销售额，类别维度保持。此时切换到“合成范围B”，评分和达成率仍不查询；重新勾选后两者以 B 范围恢复。浏览器 Network 中检查 `dsl_list[].output_metrics` 及范围条件；页面操作和自动断言消费同一份 JSON。共享消费者、默认排序、计算依赖、零业务列、外部事实等待/错误、取消及迟到响应另由运行时集成测试覆盖。合成 HTTP、静态校验和真实 DQE/Relay 分层报告。

## 当前值与前端均值并排柱

入口 `/pages/data-formats-and-compute`，执行 `pnpm dev:playground`，无需额外服务或参数。页面底部「代表处决策次数：当前值与均值」用两个柱系列绑定同一字段，均值系列声明 `aggregate: "avg"`。

默认近一年：甲两根柱120/90，乙60/90，丙当前值空、均值90。均值为(120+60)/2，空值不计分母。切「月」后甲10/7.5、乙5/7.5；切回「近一年」恢复90。表格翻页不改变均值，横轴始终只有代表处。`?state=missing` 为120/87.5和55/87.5；`?state=error|truncated|duplicate` 不展示部分聚合或伪均值。

悬停任一代表处可同时查看当前值和均值，两组颜色、图例独立。图例可隐藏/恢复任一系列，点击均值不触发原始行联动。宽窄屏均检查并排柱及旋转类别文字。把两系列改绑时长字段时，近一年6.5和0参与计算、均值3.25。非法配置可将均值系列改成折线，或设置 stacked:true，或将 aggregate 改为 sum；校验须给出系列路径错误。

数据是预览 Adapter 的合成月度回执，不代表真实DQE/Relay验真；算术均值也不是加权业务口径。浏览器脚本 `apps/playground/tests/charts/bar-series-average.browser.ts` 覆盖当前值/均值提示、期间重算、分页、宽窄屏和截断状态。

## 近一年字段聚合（6.97）

启动 `pnpm dev:playground` 后打开 `/pages/data-formats-and-compute`，无需 URL 参数或 DQE 服务。页面查询字段取自商务 SDT 报告的代表处效率；预览 Adapter 提供逐月合成回执，不实现年度聚合。默认近一年：甲决策次数120、月均时长平均6.5天；乙60次、0天；丙两项均为 `—`。每页2条，第二页可见丙；Chart 仍消费完整3组结果。点击次数列排序后按年度次数排序，导出包含全部3组原值，而非当前2行。

切换“月”后只执行普通单月查询，甲10次、时长为月份数字；切回“近一年”恢复120与6.5。`?state=missing` 在每年2月缺少乙记录，乙为55次、0天，平均分母不补缺月；`?state=error|truncated|duplicate` 分别提供失败、总数不一致、同月重复键，均拒绝输出部分年度值。表格保留表头，诊断在控制台；完整导出同样失败。

浏览器回归 `apps/playground/tests/charts/bar-series-average.browser.ts`（配合 `packages/data-execution/tests/period-aggregation.test.ts`）覆盖表格、Chart tooltip、切换、分页、Excel 原值和截断错误。取消、空值、字段引用及版本由定向测试覆盖。该场景不证明真实 DQE 月度口径、Relay 或部署。

## 金额单位与舍入（6.88）

启动 `pnpm dev:playground` 后打开 `/pages/data-formats-and-compute`，无需 URL 参数、DQE 或凭据，全部为 inline 合成数据。首 section 首组件为 iocHeader。默认人民币：卡片与图表标签显示 2.5亿，选择表格显示 2.5亿；切换美元后三者显示 250M，切回恢复。金额字段相互独立，数字相同只用于格式对照，不表示汇率。

下方对照表同时显示人民币 A/B、美元与旧格式：999 分别为 999、999元、999$；12,345 为 1.2万、1.2万、12.3K；99,999,999元保留 10,000万；-105,000元为 -11万；-1,005,500美元为 -1,006K；-0.4 显示 0、0元、0$；缺失为 —。通用金额列从6.93起去尾零，小额美元取整；A/B和美元$个性化格式保留。点击选择表格“导出”可下载基本单位原数值 250000000，标题按所选币种变化。

自动验收：`apps/playground/tests/data/display-unit.browser.ts` 与 `packages/engine/widgets/tests/adaptive-money-format.test.ts` 覆盖金额展示单位、表格/图表 tooltip 切换、Excel 原值和窄屏适应。非法币种、旧版本使用新格式及非有限数值由定向行为测试补充。本地通过不证明真实旧系统库输出、DQE、Relay、模型或部署。

## 创作百分比与覆盖边界

启动 `pnpm dev:playground` 后打开 `/pages/data-formats-and-compute`，无需 URL 参数或 DQE。页面为 inline 合成数据，字段默认格式对应创作工具在部分/未知覆盖下的百分比决策。表格依次显示 12.5%、0.0001%、-0.0001%、0%、—；原值列保留 12.5、0.0001、-0.0001、0 和缺失。显式一位格式列显示 12.5%，证明组件意图仍优先；指标卡继承 12.5%。排序仍使用原值。该页不调用 Python query_data；覆盖率与来源建议修正、精度限制告警由字段/查询回归验证，浏览器只证明渲染与绑定。真实 DQE、Relay、模型与保存另验。


## 空组织键兼容

启动 `pnpm dev:playground` 后打开 `/pages/data-formats-and-compute`，无需 DQE 服务或 URL 参数。页面沿用Schema6.74，全部为 inline 合成数据，无新增开关。上表显示甲0、乙单项缺失且总分0、丙-2；页面不插入诊断提示；控制台 warning 记录来源a跳过2行、b跳过1行，同一来源并集与关联不重复计数。下表所有组织键都为空，显示空态，跳过2行的诊断仅在控制台输出。类型异常、重复键、依赖失败及导出告警由定向回归覆盖；此页不证明真实 DQE 或内网部署。

## 组织键并集

启动 `pnpm dev:playground` 后打开 `/pages/union-keys-demo`（inline 合成）。三个组织按键并集显示：甲真实0、乙单项全缺但总分0、丙负数-2；单项缺失显示 `—`。Schema6.74。完整查询响应与零总数并集回归由 `apps/playground/fixtures/organization-union/partner-health-union-null-probe.json` 与 `tests/partner-health-union.test.ts` 覆盖；正式 `/pages/partner-health` 继续使用真实 DQE。

## 缺项得分归零

启动Playground后打开 `/pages/data-formats-and-compute`（inline合成）。部分缺项分类8、风险-2、总分6；全部缺项和真实零值均为0。非法非空值/溢出由行为测试覆盖。Schema6.71，真实DQE另验。


## 整数与缺失值显示

入口 `/pages/data-formats-and-compute`，[完整页面](data-formats-and-compute.json)。启动 `pnpm dev:playground`，无需 URL 参数和数据服务；全部为 inline 合成数据。

查看表格：整数行依次显示 `50`、`50%`、`50万`；小数行显示 `12.5`、`12.5%`、`12.5万`；零行显示 `0`、`0%`、`0万`；负整数行显示 `-12`、`-12%`、`-12万`。缺失行默认显示 `—`，数值列和进度环中配置的旧 `--` 同样显示 `—`。自定义缺失列显示“未提供”。指标卡分别显示 `50%` 和 `—`，进度环缺失只显示 `—`。前两张表均显式配置中性副标题「— 代表本周期暂无数值」。有标题时检查 12 px 灰字与标题间隔 16 px。无标题时检查备注左对齐，搜索入口仍在右侧。下方两张表分别展示自定义文案和显式空字符串关闭副标题（省略 `props.subtitle` 时同样不显示副标题）。统一格式表点击「导出」，检查比例 `12.5` 仍是数值且显示 `12.5%`，万单位列按原值导出 `125000`，列标题标注「原值」。真实的 `-`、`—`、`–` 和 `--` 保留为文本，普通空值为空单元格，显式缺失文案保留。浏览器回归 `numeric-value-display.browser.ts` 直接下载此表，工作簿格式上限另由合成批量测试覆盖。该页使用本地数据。


## 全局语义数值规范

入口 `/pages/data-formats-and-compute`，[完整JSON](data-formats-and-compute.json)。启动 `pnpm dev:playground`，无需URL参数及数据服务，全部为inline合成数据。

PC下人民币显示1.23万，视口缩至390px后为1.2万；美元为12.3K。普通比率12.3%、微小比率0.001%、普通数字配 % 单位的指标卡和“地图百分比提示”的上海提示框均显示 `>500%`（原值650）。SLO保留99.999%，人力为12,345个；核、资源TB、存储GB和带宽Mbps分别显示1.23万核、1.23万TB、1 TB、1 Gb/s。套餐时长1.23千分钟，消息1.23万条，3666秒计费显示1.02小时。变化项显示+12.3%且没有箭头。

基期边界表的增长率依次为`+12.3%`、`—`、`—`、`—`、`+500%`、`-50%`、`>500%`、`<-500%`。导出 Excel 保留原始数字，受支持的缩放和单位复用数字格式，其他缩放按源单位导出。可在 [表格列级阈值场景](../table/table-absolute-display-limit.json) 对照显式箭头。图表显示1 TB、2 TB，零合计饼图画布缺失标签为单个长横线“—”。真实零、负数、阈值两侧和一般ratio的行为由单元/集成测试补充。这些检查不代表真实DQE、Relay或真实模型。

## 最多五位小数（6.107）

入口：`/pages/data-formats-and-compute`；[页面 JSON](data-formats-and-compute.json)。无需 URL 参数或外部数据服务，全部为内联合成数据。启动 `pnpm dev:playground` 后访问该入口。

1. 对照表格三、四、五位普通数值与带符号列：1234.12345678 分别显示 1,234.123、1,234.1235、1,234.12346，带符号列正数前有 +，默认千分位；12.3 不补零，9.999999 舍入进位。
2. 比较三、四、五位正负边界，以及 ±0.000004：五位格式的 ±0.000005 显示 ±0.00001，±0.000004 显示无符号的 0 且无正负颜色。零显示 0，缺失显示 —。
3. 指标卡每行的正负变化显示对应 ↑/↓，舍入零无箭头、无正负颜色。图表标签、悬浮提示及数值轴沿用五位带符号格式。
4. 关键异常由契约测试复现：新预设在 6.106 及更早版本报能力下限，number-6 和 number-6-signed 均非法。

页面展示及浏览器验收只覆盖本地渲染，不代表真实 DQE/Relay 接入。

## 四舍五入整数（6.113）

复用用途：现有数值精度场景增加 `number-0`，四舍五入显示为默认千分位整数，保留原始数据精度。

参考对象：[完整页面](data-formats-and-compute.json)，入口 `/pages/data-formats-and-compute`。`precision-table` 的末三列对照原值、显式整数和字段默认；`integer-metric`、`integer-chart` 复用统一格式；分区标题中的数字参数也使用该格式。

移植边界：映射实际数字字段及数据源，整数能力要求版本至少6.113；合成数据无需移植。`number-0-signed` 未提供，原值与计算、排序保持。

可观察预期与环境：执行 `pnpm dev:playground`，无参数、无需外部服务。末三列 `1234.4 → 1234`、`1234.5 → 1235`、`-1234.5 → -1235`、`±0.4 → 0`，空值为 `—`。分区目标显示13，整数指标卡显示1234，整数柱图标签及提示显示整数。Excel 保留原始数值，以相同整数文本展示。将 schemaVersion 改为6.112应因整数能力被拒绝；自动验收见 `apps/playground/tests/data/number-integer.browser.ts`。不代表真实 DQE/Relay 或部署验真。


## Excel 基础数字精度统一

入口 `/pages/data-formats-and-compute`、`/pages/data-formats-and-compute` 和 `/pages/data-formats-and-compute`，运行 `pnpm dev:playground`，无需 URL 参数或真实服务。三个页面均使用 inline 合成数据。页面普通及带符号的 number-0 至 number-5 按最大精度四舍五入、去尾零，舍入零为0。导出表格后核对原值未变，基础精度列不再使用固定显示文本；将单元格改成整数、小数或舍入零，Excel 原生数字格式与条件格式继续按列精度生效，不出现尾随小数点或正负零。父子表及分组表头沿最终工作表行列生成规则。

`packages/engine/runtime-ui/tests/workbook-number-format.test.ts` 使用独立 ExcelJS 读取器验证真实 XLSX 的原值、类型、数字格式、条件公式及合并区域；`apps/playground/tests/data/numeric-precision-export.browser.ts` 覆盖0至5位页面显示和浏览器下载，`number-precision-five.browser.ts` 覆盖颜色与箭头。桌面 Excel 的实际打开与编辑属于另行验收，不以结构回读冒充。显式展示单位、自适应数字与百分比仍沿各自已定义的导出策略。

## 字段绑定默认 main

复用用途：在对象字段绑定中配置 format、missingText 或 match 时省略重复的 data，适用于 Schema6.116 及以后。入口 `/pages/data-formats-and-compute`。

参考对象：[完整页面](data-formats-and-compute.json) 的 single-table、multi-table、summary 与 chart；省略槽的 change 与显式 main 的 explicitChange 是同值的独立字段，extra 中的 change 刻意使用不同值。

移植边界：映射目标页字段与组件数据源绑定，引用非 main 槽仍须显式声明 data。省略固定指向 main，不随组件数据源数量改变；FieldReference 对象不适用该简写。样本值仅为 inline 合成数据。

可观察预期与环境：启动 `pnpm dev:playground`，无需 URL 参数或数据服务。单源表格两种绑定依次显示 +1.23、-1.23、0、—；多源表格省略槽列同样显示这四项，显式 extra 列显示 +50 至 +53。指标卡显示 +1.23，柱图标签按两位带符号格式显示。表格导出保留原始数值与数值格式，显示仍一致；切换窄屏后表格可正常查看。版本下限、无效槽、未知字段、byFilter、非活动 Tab、详情视图与子表由定向行为测试覆盖；不代表真实 DQE、Relay 或部署验收。

## 普通数值默认千分位（6.123）

入口 `/pages/data-formats-and-compute`；[完整页面](data-formats-and-compute.json)。运行 `pnpm dev:playground`，无需 URL 参数及外部服务，全部为 inline 合成数据。表格对照未配置格式、number 原精度、0/2/5位、旧 grouped 三位精度、显式 ungrouped、带符号及字段默认；指标卡复用字段默认，柱图含常量，两个柱图对照轴/标签/提示，标题年份显式不分组。正负数默认分组，舍入零显示0，缺失显示—；导出后保留原始数字、数值类型及相同千分位策略。

复用 format/defaultFormat 配置精度与是否分组，不新增 grouping 字段。旧 `/pages/data-formats-and-compute` 和 `/pages/charts-presentation-and-series` 保持原 JSON，直接验收新引擎默认；年份/数字编号若需原样显示显式写 ungrouped。静态校验、浏览器合成回放与 XLSX 回读分别验收，不代表真实 DQE/Relay、线上发布或桌面 Excel 编辑验收。

---

# 同比环比

## 按页补查（Schema 6.78）

入口 `/pages/data-formats-and-compute`，完整JSON为 [data-formats-and-compute.json](data-formats-and-compute.json)。无需URL参数，使用本页专属合成网关；启动 `pnpm --filter playground dev --host 127.0.0.1 --port 5197`。数据和请求记录在 `apps/playground/fixtures/query-comparison-gateway.ts`：2023-10至2026-10各月28日的合成观测，可信统计截止2026-10-28。不是实际业务数据或真实DQE。

当期主查询先按销售额降序取得10条，历史两期只按这10个客户编号补查，再逐行计算；主查询总数23，第三页3条。历史独有客户不自动进入主行域，计算列只展示；客户编号和当期销售额允许后端排序/筛选。补查返回按编号关联，顺序不影响计算。

1. 首屏最高销售额客户C000023：560/320/256，环比75%、同比118.75%，百分点+10.0P/+20.0P。正常首屏3次有界请求，没有全量读取。
2. 翻第二页：主查询offset10，比较期仍从本页键集合offset0补查；第三页3条。按客户升序后C000001为120/100/80，增长率20%/50%，百分点10/20。
3. C000002基期为0，增长率—；C000003当期比率为null，百分点—；C000004缺上期记录，销售额按声明补0、比率仍为空；C000005已返回上期销售额null保持为空；C000006负基期按原公式计算。
4. 当期销售额表头下限300只用于当期选页，上期依然查这些客户的真实值，不沿用300阈值。切换年、季、月、近一年重新查询对应日期；年/近一年同比环比相同。
5. 导出按当前条件和顺序逐页补查、计算全部匹配对象；普通状态导出23条数据，保留数值和百分比/百分点格式，非当前10条。
6. `?state=large` 为十万对象，首屏仍仅选一页并补两期；`?state=error` 去年同期失败，仅保留用户配置的表格内容，不显示额外按钮或失败说明，展开客户筛选仍显示当期23个候选；选择候选保留勾选，持续失败时不展示残缺比较行。`?state=retry` 首次失败，展开候选并筛选C000023后触发新查询，恢复1行完整比较结果；`?state=duplicate|truncated` 展示补查重复键/截断失败，不回退全集扫描。

浏览器回归 `apps/playground/tests/data/period-comparison.browser.ts` 与 `apps/playground/tests/table/table-candidates-failure.browser.ts` 读取同一页面声明，核对真实显示、合成请求、翻页、四种模式、失败重试和导出。取消、迟到回执、事实刷新、批次、零值和非法能力由行为测试补充。验收证据见 `docs/evidence/period-comparison-query-page/acceptance.md`；真实服务的指标聚合、分页稳定性、键粒度、权限和总数单列待验。

## 使用配置（Schema 6.77）

完整可复制配置见 [data-formats-and-compute.json](data-formats-and-compute.json)。修改真实业务时替换查询指标、维度和字段映射，并用稳定业务编号作为关联键；示例的 customer/sales/rate 为合成字段。查询和计算由页面数据源声明，表格列引用计算后的字段。

1. 顶部筛选声明 `type: "timeRange"`、`display: "period"`、`precision: "date"`，通过 `iocHeader.filterIds` 引用。默认值例如 `{"mode":"month","value":"2026-10"}`。
2. 三期查询均声明 `source.resultScope: "complete"`，指标查询使用日边界并按实际服务契约聚合，示例为 `filter.time: {"period":"day","is_aggregate":true}`。保留相同的业务条件与字段粒度。
3. 在三个查询的 `filterBindings` 中绑定同一个顶部筛选，只改变比较种类：

```json
{
  "period": {
    "target": "time",
    "periodComparison": {
      "kind": "previousPeriod",
      "fact": "sales-through"
    }
  }
}
```

| 查询 | kind | 时间规则 |
|---|---|---|
| 当期 | current | 所选期间截至可信统计截止日 |
| 上期 | previousPeriod | 月移1月、季度移3月、年和近一年移12月 |
| 去年同期 | previousYear | 前移12月 |

近一年是前十二个完整自然月，不包含当前月。未完成期间保持相同日历进度，月末和闰日钳制到目标月最后一天；完整期间比较完整自然期间。年与近一年的同比、环比基期相同，列仍可分别展示。

`fact` 引用宿主 `DisplayInputsSnapshot.periods` 中的可信截止事实，三期使用同一个事实。以下仅为宿主输入的 periods 片段，不是页面 JSON 字段：

```json
{
  "periods": {
    "sales-through": {
      "status": "ready",
      "granularity": "date",
      "latest": "2026-10-28"
    }
  }
}
```

宿主还须提供有效的权限上下文、时区和适用的筛选版本；缺失或过期时查询失败。不能用页面可编辑值或浏览器日期冒充实际统计截止日。选择2026年10月且截止10月28日时，三期分别查询2026-10-01至28、2026-09-01至28、2025-10-01至28。

4. 建立空 `inline` 计算数据源，按 `unionKeys → joinAggregate → delta → ratio` 声明 compute。`unionKeys` 对三期业务键取并集，保留历史独有对象；三个 `joinAggregate` 按键关联各期指标，`aggregate: "unique"` 要求每期每个键只有一条结果。各 output 均须在该数据源 fields 中声明为 number/measure。
5. 销售额可在 `joinAggregate.values[]` 上显式配置 `onMissing: "zero"`；未声明时缺记录为 null。已返回的 null 单元格、失败请求都不会补零。比率通常保持 null，其范围聚合应由服务端按分子/分母口径计算。

环比增长率的 compute 片段（此前已关联 current-sales 和 previous-sales）：

```json
[
  {"op":"delta","minuend":"current-sales","subtrahend":"previous-sales","output":"previous-sales-delta"},
  {"op":"ratio","numerator":"previous-sales-delta","denominator":"previous-sales","output":"previous-growth","scale":100,"onZeroDenominator":"null"}
]
```

同比将基期字段换为 year-ago-sales。零分母（包括0/0）输出 null；负分母沿用原带符号公式。百分点只做 delta，例如50−40=10，要求输入为0–100百分刻度，不猜测0–1比例。

6. 表格 `data.main` 引用计算数据源，`rowKey` 使用业务键；配置 `pagination: {"mode":"local","pageSize":5}`。增长率字段用 `percent-2-signed`，百分点字段用 `points-1-signed`，`missingText: "—"`。例如：

```json
{
  "title": "环比增长率",
  "field": {"data":"main","field":"previous-growth","format":"percent-2-signed","missingText":"—"},
  "sortable": true,
  "filterable": {"mode":"numberRange"}
}
```

排序、筛选、分页发生在完整比较结果上；`toolbar.export: {"format":"xlsx","filename":"同比环比"}` 导出完整匹配集合。任一期失败时保留用户配置的表格内容，不注入额外按钮或失败说明，具体错误记录到控制台，不能导出不完整结果。

## 后端分页与规模边界

本次 periodComparison 支持完整读取后的计算与本地分页，每个查询最多10000行、60秒，超限明确失败。不能把演示中的 local 改为 query：当前校验禁止比较源直接查询分页，也禁止作为 pagedJoin/pagedUnion 成员；periodComparison 与 periodPolicy/window 互斥，查询不得另设固定时间或 limit/offset。

引擎普通查询分页及 pagedJoin 按需选页补列能力仍可独立使用。将期间比较接入“后端选业务编号页，再按相同编号补齐三期并计算”的路径属于后续扩展，本次未交付。该路径还需保证稳定业务行域、准确总数、跨查询数据一致性及历史独有对象覆盖；若按同比环比全局排序筛选，后端必须能据计算结果选页，或采用完整读取。

真实DQE聚合、权限和宿主截止事实需集成验收，演示成功不代表真实服务已通过。

## 演示与验收

入口 `/pages/data-formats-and-compute`；无需URL参数。使用 `pnpm dev:playground` 启动，页面专属合成网关自动接入。页面 JSON 为本目录 `data-formats-and-compute.json`；合成明细、聚合算法和可信截止事实在 `apps/playground/fixtures/period-comparison.ts`，截止2026-10-28，绝非真实DQE。

1. 默认2026-10：甲的环比增长率20%、同比50%、环比差值+10.0P；乙0/0显示—；丙缺达成率显示—。
2. 总计8个客户、每页5个。翻页看到丁、仅去年；它们当期销售额按声明补零，历史有值时增长率-100%，达成率不补零。
3. 点击“环比增长率”排序，可把原在第二页的末行（300%）排到第一；表头数值筛选大于等于100后仅丙和末行。空值排最后。
4. 切换年/季/月/近一年。年与近一年同比、环比相同；各期查询重新使用对应日期范围，指标是范围内日记录聚合，达成率重新以分子/分母汇总。近一年随打开时钟定位；测试固定2026-10-29。
5. 点击导出，导出完整匹配结果而不是当前5行，保留排序和格式。
6. `/pages/data-formats-and-compute?state=error` 演示去年同期请求失败；表格不得显示成功比较结果或生成不完整导出。`?state=duplicate` 演示源内重复业务键被拒绝。`?state=retry` 首次失败，切换已配置的期间筛选后重新查询成功。

`/pages/data-formats-and-compute?state=missing-fact` 演示宿主未提供可信统计截止事实。表格保留表头且不再持续显示加载中，控制台记录 `DQE_QUERY_REJECTED` 和“统计截止时间不可用”；比较查询不会发送到网关。移除参数恢复正常场景。准备失败仅影响该源及其计算依赖，独立查询继续完成；严格完整导出拒绝不完整结果。

单元/集成测试覆盖缺截止事实、闰日、月末、负基期、缺记录与空单元格区分、查询失败、完整排序、导出状态、取消及过期回执。浏览器验收与结果记录见 `docs/evidence/period-comparison/acceptance.md`。真实服务的指标聚合、权限、事实来源和超过完整读取预算的业务另验。

---

# 同比 P 格式

运行 `pnpm dev:playground`，打开 `/pages/data-formats-and-compute`，无需URL参数或数据服务。页面为Dashboard，复用现有页头和表格，全部数据为内联合成值。

原始值列保持原值。显式格式列和字段默认列均按“先四舍五入保留2位，再乘100”显示：依次为 `+12P`、`-6P`、`+29P`、`0P`、`0P`、`+1P`、`-1P`、`0P`、`—`。阈值样本 `5`、`-5`、`5.001`、`-5.001` 分别显示 `+500P`、`-500P`、`>500P`、`<-500P`。正数红色、负数绿色，舍入零和缺失值普通颜色；正负颜色由本页的colorRule显式声明。点击表格工具栏的“导出”，Excel 的同比列使用相同的阈值文案并保留原始数值。

静态校验与格式/颜色单元测试覆盖版本下限、舍入顺序、正负边界、负零、空值、数值字符串及浮点尾数。浏览器只验收此页的文字与计算样式；不代表真实DQE、同比计算或线上部署。

## 本批定向验收（2026-11-05）

- `vitest run` 仅运行 `yoy-p-format.test.ts`、`value-format.test.ts`、`signed-number-formats.test.ts`，3个文件104项通过，耗时1.86秒。覆盖新增格式、旧格式和字段绑定/默认格式/参数文本/筛选文本/明细位置的版本下限。
- `tsc --noEmit -p packages/page` 通过；本目录单页协议校验通过。
- 浏览器入口 `http://127.0.0.1:5187/pages/data-formats-and-compute`：9行结果及两种格式来源均符合上述预期，计算样式为正数 `rgb(245,34,45)`、负数 `rgb(82,196,26)`、零与缺失值 `rgb(25,25,25)`。
- 复杂度按仓库 `metriccanvas-ts-ast/1` 的 `selfCC` 测量：`formatNumericValue` 5→6，`valuePolarity` 6→7，`changeValueColor` 7→8，新增 `yoyPresentation` 为2，新测试回调均为1；版本能力探测回调为1，扩展的版本测试回调保持7。本次无新增超限；未运行全仓平均复杂度或全仓测试。
- Schema字段净增0，仅新增 `yoy-p-signed` 枚举值，舍入、缩放及展示方向由引擎承接。最新main的6.86已包含季度查询编码，本批使用6.87并保留其能力声明。
- 使用仓库锁定Python环境执行 `pnpm authoring:contracts` 成功，同源生成协议、MC知识和本地创作产物。完整local-authoring目录复制到仓库外后，独立校验器报告Schema 6.87，示例页校验通过；`fields.format` 主题包含新格式及完整同比规则。
- 本批未运行全仓测试、Embed构建、完整MC/Skill测试套件、真实模型或外部服务联调；未进行真实部署。

## main交付复验

接入main基线 `95e045533c75b255db43c22a77875c8f3393ea19` 后，页面包类型检查通过；使用根命令 `pnpm test` 保留SvelteKit同步前置，仅重跑原3个文件，104项通过，耗时1.67秒。格式化、颜色及定向测试源码与首次验收字节相同；浏览器重载后的9行文字结果保持正确。Skill随最新基线升为1.26.0，仓外独立校验器及fields.format知识读取通过。

用户要求提交到main并使用 `[skip ci]`；远端提交、CI是否实际运行与清理结果以交付回执为准。未扩大单元测试范围。协议、知识、锁和诊断示例均由官方生成器更新，不手写摘要。
