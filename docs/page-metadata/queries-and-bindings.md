# 查询定义与显式绑定

<a id="filter-binding-when"></a>

## 维度查询绑定生效条件（6.100）

`filterBindings` 的 `target:"dimension"` 分支可声明可选 `when`，复用现有条件语法，但只允许读取同页筛选器，不接受权限、事实或行引用。普通 `queryField` 和层级 `levelQueryFields` 均支持；普通查询、`timeModes` 和 `queryModes` 的各 case 规则相同。

```json
{"site":{"target":"dimension","queryField":"国内或海外","when":{"filter":"region","part":"level","op":"eq","value":"geo"}}}
```

此处 `site` 的存储值与 URL 始终保留。Region 处于 geo 层级时，查询应用站点选择；进入具体地区部/代表处层级时，只暂停这个绑定的谓词，其他地区、时间、客户分类、权限和固定查询条件照常生效。返回 geo 层级后重新应用保留的选择。控件需要同步隐藏时，在其 `visibleWhen` 显式使用同一条件；仅隐藏控件仍不影响查询。

省略 `when` 时沿用既有绑定行为。条件拒绝时不生成该绑定的谓词，不清空或重置筛选；条件错误或等待时拒绝查询，不按“无条件”扩大范围。条件最多4层、64叶子，引用、筛选部分、层级/期间枚举和比较类型在创作期校验。该能力不用于权限授权；数据网关仍负责权限约束。时间、布尔及数值范围绑定不接受 `when`。

条件读取的筛选器也纳入查询依赖，无需额外生成虚假的 DQE 绑定；其变化刷新对应查询。屏幕、表头候选、完整读取和导出共用同一查询合成入口；旧初始行和捕获查询不能覆盖新生效条件，会按当前或导出冻结的筛选上下文重新合成。页面查询定义不因显隐或求值发生修改。

完整合成验收 `/pages/filter-binding-when` 演示全球切换、国内/海外地区部及代表处、返回全球恢复选择、空结果和错误；真实业务页 `/pages/governance-compliance` 的四个站点绑定使用相同声明。业务 DQE 和权限需要真实接入验收。

<a id="period-aggregation"></a>

## 期间字段聚合（6.97）

普通指标查询在 `dataSources.<id>.source.query` 增加可选 `periodAggregation`，与 `body/filterBindings` 同层。`filterId` 引用同一查询已绑定、required 的 `display: period` 筛选器；目前 cases 只开放 `last12Months`。未配置保持原行为；选其他期间沿用原查询；近一年使用已应用的十二个自然月窗口，导出不按当前时钟重新锚定。

```json
{
  "periodAggregation": {
    "filterId": "period",
    "cases": {
      "last12Months": {
        "groupBy": ["rep-office"],
        "aggregations": [
          {"field": "decision-count", "aggregate": "sum"},
          {"field": "avg-decision-time", "aggregate": "avg"}
        ]
      }
    }
  }
}
```

所有引用均为本页面数据源字段 ID。groupBy 逐项引用查询维度，空数组表示整体汇总；aggregations 为非空数组，每项统一使用 field/aggregate。每个外部查询输出字段必须被明确归入分组或聚合；不允许未知字段、重复字段、维度当度量、明细数组或遗漏字段。compute 产出在聚合后计算，不重复配置聚合方式。金额只聚合同一字段的原币种值。

sum 累加有效月值，avg 对有效月值取算术平均。0 参与，null 与缺月不补零、不计入分母，全空为 null；没有任何月度记录的业务对象不生成一行。月均值平均不等于逐笔加权平均；比率若要求全年分子/分母口径，应独立查询真实年度结果，不能自动改成平均比率。显式配置由作者确认跨月口径，不根据字段名、数值或单位猜测。

统一数据执行层按冻结窗口执行十二次完整单月指标查询，保留原指标、维度和业务维度条件，仅用既有 DQE 月度语法，不发送 periodAggregation。每月以业务分组键最多返回一行，重复键、空/无效键、查询失败或 totalCount 与行数不一致均拒绝聚合；没有 totalCount 时依赖显式 complete 结果契约。取得全部月值后聚合，再执行数值阈值、排序、搜索、分页与导出。最多10000条月度输入，整轮180秒预算，取消及过期回执沿用统一执行规则；失败不返回部分年度值。

首版要求 `source.resultScope: complete`；表格使用 local/none 分页，可与 Chart 共用同一数据源。查询不带 limit/offset、静态指标阈值或 initial；不能作为 pagedJoin/pagedUnion 成员，不能叠加 timeModes/queryModes、periodComparison、window、自定义时间字段或固定非月粒度。既有 filterBindings/periodPolicy 继续管理期间和查询精度，不新增聚合专用筛选器、列或系列属性。持久化 initial/seeds 不作为聚合证明，切换条件重新执行；同一会话缓存按生效查询和聚合配置区分。

完整合成示例 `/pages/sdt-period-aggregation`，来源为商务 SDT 报告代表处效率的既有字段，数据为预览 Adapter 返回的独立月度合成回执；表格、Chart、列候选和完整导出共用聚合结果。真实 DQE 的月度指标口径、组合能力及完整返回仍须实际接入核验。

<a id="查询独立期间策略"></a>

## 查询独立期间策略

普通 `display:"period"` 指标时间绑定省略策略时：年 year、季 quarter、月及近一年 month，近一年采用筛选器已应用的十二个自然月。旧 dashboardToolbar、新旧页头及独立控件一致；queryModes 各分支独立处理，未绑定不订阅。只需 `{target:"time"}`，查询体旧 period 被覆盖，is_aggregate 保留；固定 start/end/param/window 冲突仍报错。

6.67 起，指标查询的时间绑定可显式声明 `periodPolicy`，消费 `display:"period"` 筛选器的已应用选择。固定粒度写 `{target:"time",periodPolicy:{kind:"fixed",period:"month"}}`；按所选周期并限制数据能力写 `{target:"time",periodPolicy:{kind:"selection",supportedPeriods:["month","quarter","year"]}}`。显式策略优先；不支持时拒绝查询，不回退。月度趋势、月账期明细等固定粒度查询应显式声明 fixed 策略，选择季度时仍读取对应三个月。

显式策略独占查询粒度与起止，原始 `filter.time` 保留 `is_aggregate` 等原有语义，禁止同时声明 `period/start/end/param`，也不能与绑定的 `window/queryField/valueFormat` 混用。对象账期策略见下文“标准对象账期”。timeModes 已由其 day/month/isoWeek 模式拥有时间配置，不叠加此期间策略；普通查询与 queryModes 的全部 case 支持该策略。默认不接管 `periodComparison`、指定字段的 `queryField/valueFormat` 或时间窗口绑定；非 display=period 的范围与时间点绑定保持原有精度和编码。

固定日/月/季/年分别编码 YYYY-MM-DD、YYYY-MM、YYYY-Qn、YYYY。固定季/年扩大到窗口涉及的完整自然季/年，预览标记扩大。选年固定月取十二个月；选月固定日取完整自然月，不计算年度得分。按选择时，年用 year、月用 month，近一年用 month 和已应用的十二个自然月窗口，请求及导出不重新取当前时间。6.86 起季度用 quarter：2026-Q3 发送 `filter.time:{period:"quarter",start:"2026-Q3",end:"2026-Q3"}`，只允许 Q1—Q4，跨年编码一致。显式 supportedPeriods 未声明 quarter 时拒绝；固定日/月策略仍可覆盖整季。

工作台逐查询预览粒度与期间。新绑定按原查询的一致 period 预选固定策略，缺失或分支不一致时要求选择。已有未声明策略的绑定显示“沿用默认规则”；选择显式策略才转换该查询全部分支，保留指标、维度、fieldMappings 和 is_aggregate。编辑先校验再应用，失败保留原稿；不自动求和、平均、切换指标或路线。

屏幕、列候选、完整导出共用生效查询。受影响查询及依赖的旧 initial/seeds 无粒度证明，重新取数；捕获视图可复用，时间谓词按冻结选择重算。失败不回退，原文及 selection 不变，Schema 字段和版本净增为零。

验收：L2 合集页 `/pages/filters-period-and-finalization` 覆盖 `quarter-query-period`（季度）与 `period-query-columns-demo`（固定日/月与列显隐）；历史兼容入口 `/compat/period-query-defaults-legacy`（旧工具栏、固定月、自定义字段）。均为合成传输，操作及真实服务边界见 `pages/capabilities/filters/README.md`。

6.56 起，`output_dims` 中的现成数值可在结果字段契约中显式声明为数值度量；查询体、行粒度和筛选绑定保持作者声明。平铺与分组写法、普通查询与各静态查询分支使用相同规则。声明及限制见[结果字段角色](fields.md#dqe-output-measures)，完整示例为 `stored-count-measures`。

当前受控查询语言为DQE。查询体遵循真实协议分支，模型不得拼任意SQL或表达式。filterBindings对象键引用页面筛选器；dimension目标必须声明queryField，time目标不带window时绑定时间范围，带window时绑定时间点。6.68起普通DQE可同时声明queryField和valueFormat，将时间范围绑定到指定维度字段。页面字段id、筛选器dimension和DQE字段属于不同空间。

未绑定到某源的筛选变化不触发该源；绑定字段须存在于合法查询位置。paramBindings用于6.2维度初始化，目标唯一、共享源显式声明，不与同目标静态条件或多个参数竞争。页面只声明目标，不声明服务权限。

6.13 的 filterBindings `{target:"time",window:...}` 引用 timePoint，窗口使用明确的 period/yearToDate/monthToDate/lastN 等声明，保留查询 period/is_aggregate。没有 window 的 time 目标仍引用 timeRange。查询时间只能有一个筛选来源；窗口精度不隐式转换，绑定不得与固定起止/参数引用并存。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。

## 查询结果绑定 6.14

query.resultBindings在下游查询声明source、field、target dimension、queryField和maxValues；读取上游查询的原始归一化string/number维度，去重集合作为普通维度谓词。每查询仍只有一项dsl_list。空上游不发请求；未知字段、计算产出、目标冲突、循环和超限拒绝；最大集合1000。上游须完整、声明有限limit且无offset，或在6.20声明查询分页窗口；局部表格视图不改变输入。新增级联链不复用缺输入证明的initial。

## 查询输入行过滤 6.19

每个 `resultBindings` 可以增加可选 `where`，先在该绑定的 `source` 原始归一化结果中筛行，再提取 `field`。上游完整结果保持不变，多个下游可各自筛选；缺省where沿用全部原始行。过滤字段可为原始维度或度量，提取字段仍为原始string/number维度，目标仍为dimension。过滤及提取不消费compute产出，不读取局部表格视图。

```json
{"source":"projects","field":"project-id","target":"dimension","queryField":"项目编号","maxValues":500,"where":{"all":[{"field":"status","op":"eq","value":"进行中"},{"field":"amount","op":"gt","value":1000000}]}}
```

条件节点严格互斥：非空all/any组合，或field/op叶子。eq/ne使用value，in/notIn使用非空values，gt/gte/lt/lte使用数值value，isNull/isNotNull不声明value。最多4层组合、64个叶子，每个values最多1000项。字段必须来自同一上游并有queryField映射，数组明细和语义HTML不能参与。日期/时间支持合法契约字符串的等值与集合匹配，不支持有序比较。

字面量必须与字段类型相符：number/money为有限数值，boolean为布尔，string/date/datetime为字符串；有序比较只允许number/money。比较使用原始单位，不进行展示舍入、类型转换或字符串裁剪。null在所有普通比较中均不匹配，包括ne/notIn；需要空值使用isNull。首版仅字面量，不支持筛选器/页面参数引用、表达式、函数或字段路径。

先核验原始声明范围与字段契约，再过滤、提取、去重与排序，最后检查maxValues；上限只限制最终去重集合。过滤后空集合跳过下游请求，不删除条件后查询全部。选中行提取字段无效仍报错；原始响应契约违规不因过滤隐藏。Top5只在该5行内过滤；6.20起也可在本轮查询分页窗口内过滤。

导出用本轮原始结果执行同一规则，输入规则不写用户筛选或URL。多个绑定是独立集合条件的AND，不能替代组合键匹配。完整复用例子见本模块query-result-where-page示例；真实DQE/Relay接入与模型创作需各自验收。

## 排序与查询分页驱动结果绑定 6.20

显式query分页表格的查询数据源可以作为resultBindings的source。沿用现有绑定字段，不增加inputScope，也不传上游页码给下游。分页源的DQE order声明正整数limit及offset:0，不声明resultScope:complete；下游where仅筛本轮实际返回的窗口，再提取field的去重集合。totalCount表示全部匹配行数，可大于窗口行数。

任意已映射的可排序列、方向及多列优先级变化，都会重置该数据源到第一页。服务端先排序后分页；运行时按结果绑定依赖图使受影响查询失效，等输入就绪后更新，各分支可并行。翻页与改每页条数遵循同一机制，受影响的下游分页查询也回到第一页。只改变行次序、最终输入集合相同，可以复用缓存。无依赖的查询保持原状。

窗口大小按本轮实际请求核验，包括交互修改后的每页条数；空集合、错误传播、超限与迟到结果保护沿用既有规则。完整结果和固定TopN仍保留原范围约束。窗口源不能承担grandTotal、groupSubtotal或timeFill的全量统计。局部展示排序不作为查询结果绑定输入。

共享单次执行使用第一页窗口；导出固定捕获时的查询页、大小、排序，并重新取该窗口与依赖结果，不隐式扩大为全量。该组合的能力下限为6.20，旧版本使用明确拒绝。

## 配置解读：首轮查询、任意列排序与分页级联

以下是6.20完整示例query-result-page-window-page的关键片段，省略了其余结果字段与展示属性，不能把片段单独当作完整页面。三个数据源分别是projects、details-high和details-low；表格通过data.main消费对应数据源，查询通过resultBindings声明输入依赖。

### 1. 页面字段与查询字段映射

```json
{
  "project-id": {"type":"string","role":"dimension","queryField":"项目编号","nullable":true},
  "amount": {"type":"money","role":"measure","queryField":"金额","currency":"CNY","unit":"元","nullable":false,"defaultFormat":"number-grouped"},
  "duration": {"type":"number","role":"measure","queryField":"时长","unit":"天","nullable":true}
}
```

columns[].field、resultBindings[].field和where.field使用页面字段id；DQE output_dims、output_metrics、order与下游谓词使用查询字段名。点击执行周期列时提交duration，通过queryField映射为时长。where中的金额阈值使用原始元值，展示格式不改变比较值。

### 2. 首轮查询与窗口大小

projects.source.query的DQE查询体声明202610月份、需要的输出维度和度量，order为：

```json
{"order_by_field":"金额","type":"desc","limit":10,"offset":0}
```

初始金额降序只是默认查询顺序。服务端先对全部匹配项目排序，再取前10行。每页10条时，第3页的生效查询offset为20；改变任何已声明可排序列后，排序规则更新且offset回到0。排序方向兼容 ASC/DESC 与 asc/desc，发送时归一为小写。指标 DQE 只支持单字段排序；显式多字段排序在发请求前返回 DQE_CONFIG_ERROR，不截断、不生成 order.by。运行时的页码、页大小与排序变化形成生效查询，不写回页面模板。

分页源不声明resultScope:complete。响应totalCount表示全部匹配行数，例如80；rows只包含本轮窗口，例如10行。页面JSON保存查询定义，80行演示数据由本地DQE仿真返回，不是页面内嵌的inline行。

### 3. 表格接通查询分页与列排序

```json
{
  "data":{"main":"projects"},
  "props":{
    "columns":[
      {"field":"project-id","title":"项目编号","sortable":true},
      {"field":"duration","title":"执行周期（天）","sortable":true}
    ],
    "pagination":{"mode":"query"},
    "rowKey":"project-id"
  }
}
```

data.main选择数据源，sortable开放列头交互，pagination.mode=query使排序和翻页提交新的查询。首轮每页大小来自order.limit，交互修改后使用本轮实际大小。rowKey用于识别表格行，不代替查询结果绑定的field。

本例项目清单的五列都开放查询排序。下方评估表声明pagination.mode=none，其列头排序只调整已返回完整结果的展示顺序；本例也没有查询依赖评估表。要让其他表格成为查询联动起点，需要按相同方式声明查询分页及被下游消费的结果绑定。

### 4. 下游独立过滤与字段提取

下面片段位于details-high.source.query.resultBindings：

```json
[{
  "source":"projects",
  "field":"project-id",
  "target":"dimension",
  "queryField":"项目编号",
  "maxValues":500,
  "where":{"all":[
    {"field":"status","op":"eq","value":"进行中"},
    {"field":"amount","op":"gt","value":3000000}
  ]}
}]
```

| 配置 | 含义 |
|---|---|
| source | 本轮原始行来自projects。查询分页时仅为当前窗口。 |
| where.all | 同时满足进行中与金额大于300万元；不删除projects中的行。 |
| field | 过滤后提取project-id。提取目标仍为原始string/number维度。 |
| target与queryField | 在下游DQE项目编号维度位置追加集合条件，不是改写上游查询。 |
| maxValues | 最终去重集合最多500项；不是分页大小，协议硬上限为1000。 |

假设筛出P-041与P-056，下游filter.dims补入：

```json
[{"dim_name":"项目编号","dim_value_list":["P-041","P-056"]}]
```

下游只收到编号集合，上游排序规则、offset和limit不作为绑定参数传给下游。金额用于过滤，并不作为下游指标条件。details-low使用同样的状态条件与amount lte 3000000，因此两个下游独立消费同一个窗口，可以并行查询。筛出空集合时跳过该下游请求，呈现空结果，不省略条件后查询全量。

两组评估源声明resultScope=complete，表示返回本轮选中编号条件下的完整评估结果，不表示查询所有项目。projects的当前窗口行、评估的条件内完整行、totalCount三个范围不能混用。

### 5. 依赖、执行与导出

本例依赖为projects→details-high和projects→details-low；依赖声明在resultBindings.source中。sections排列、layout.span、标题里的01/02/03只决定展示，不规定请求次序。依赖关系由页面显式声明；本轮执行集合与执行时机随排序、分页和输入就绪状态变化。引擎不根据列名猜测依赖，也不支持依赖成环。

任意合法查询排序进入同一机制：更新上游状态并回到第一页，使其直接与间接依赖失效，等待本轮输入就绪再执行。汇合查询等待所有输入；无关查询保持原结果；过期请求不能覆盖新结果。字段集合相同可以复用下游有效查询缓存。

共享单次执行消费第一页；导出捕获当前页、页大小和排序，重新取得该窗口后计算下游输入。该级联链导出保留窗口范围，普通无级联的分页表仍按完整导出规则取数。固定TopN和完整结果源继续保留既有选择范围及排序覆盖保护。

6.37业务筛选的allBehavior:unrestricted只影响穷尽封闭枚举的动态谓词，不能删除body中的静态条件；普通SourceProgram读取、capture、组合查询及导出均传入同一筛选声明。新动态候选在seeds/initial复用和执行前核验；未通过只阻断相关源。见[筛选](filters.md#business-filters)。

6.38金额范围可用互斥metricByFilter选择静态money查询字段，绑定与单位货币必须匹配。控制币种作为隐式查询依赖参与SourceProgram、组合查询成员、筛选门禁与导出；金额值已是基本单位，不在DQE下推时再次乘scale。参见[金额范围](filters.md#amount-range)和[静态字段选择](field-bindings-and-formats.md#field-selection)。

## 6.39 静态时间查询模式

普通query继续 `body/filterBindings`。模式查询使用 `timeModes:{filterId,cases:{day?:{body,filterBindings},month?:{body,filterBindings},isoWeek?:{body,filterBindings}}}`，与根body/filterBindings/paramBindings互斥；每case是一个完整静态DQE请求体，穷尽控制筛选的配置模式。day/month/isoWeek静态period分别为day/month/week。网关对week起止值复用日期精度校验并保留传输period:week；这是既有页面时间模式，不扩展创作query_data的year/month/day粒度枚举。每case必须显式绑定该时间范围，输出同一组结果字段/类型/货币及queryField映射；所有case均参与静态校验、参数引用及依赖分析；同页时间模式与字段选择的联合验证组合共用4096上限，超限返回可定位的协议错误。

SourceProgram、Node执行入口、分页/组合查询、导出统一选择合法已应用模式；没有首case回退。未证明模式/事实上下文的initial/seeds/执行快照不复用；捕获查询的时间及筛选谓词按冻结条件重编译，不能让旧谓词绕过可信上限。一次read冻结时钟、条件、事实与相关filterRevision，导出亦冻结。Relay部署入口可传可信context，但本批只验证公共Node执行和本地合成HTTP；真实Relay/DQE week聚合及私有周码未验真。

<a id="query-modes"></a>

## 6.50 固定单选查询分支

一个页面数据源表示一份稳定结果，不等于一张物理表。`queryModes` 允许按普通维度筛选的固定单选值选择不同完整 DQE 查询；各查询提交不同业务指标，数据网关提交生效查询；真实指标到表的路由须由实际 DQE 环境确认。页面不增加数据库地址、物理表推断、自由 SQL 或渲染期查询生成。

```json
{
  "language": "dqe",
  "queryModes": {
    "filterId": "business",
    "cases": {
      "contracts": {
        "body": {"dsl_list": [{"output_dims": ["月份"], "output_metrics": ["签约金额"], "filter": {"dims": [], "metrics": []}, "order": {}}]},
        "filterBindings": {"region": {"target": "dimension", "queryField": "签约区域"}},
        "fieldMappings": {"month":"月份", "amount":"签约金额"}
      },
      "opportunities": {
        "body": {"dsl_list": [{"output_dims": ["月份"], "output_metrics": ["商机金额"], "filter": {"dims": [], "metrics": []}, "order": {}}]},
        "filterBindings": {"region": {"target": "dimension", "queryField": "商机区域"}},
        "fieldMappings": {"month":"月份", "amount":"商机金额"}
      }
    }
  }
}
```

这是查询定义片段；完整页面还声明 `business` 和 `region` 筛选器、固定选项、结果字段与组件。`business` 必须由固定单选 `filterGroup` 提供选项，或声明 `options` 及 `selection:{mode:"single",required:true}`。case 键与全部可用选项全等，不允许缺项、额外项、首项回退、动态候选、多选、空选或自由条件匹配。`queryModes`、`timeModes` 和根 `body` 三选一；模式查询不声明根 `filterBindings/paramBindings`，各 case 显式声明完整 `body/filterBindings`。首版不嵌套时间模式；普通时间筛选仍可在 case 内绑定。选择器不能同时作为本 case 的 DQE 谓词。

从 6.57 起，case 可用 `fieldMappings` 显式声明“页面字段 id → 本分支原始响应字段名”。上例的根 `fields` 声明 `month` 和 `amount` 的类型/角色/货币/单位，不声明 `queryField`；每个 case 都须完整映射全部外部结果字段，不映射计算产出或未知字段。选择 case 时同时解析请求与响应映射，映射不发送给 DQE。不同原始列名由页面归一化为同一稳定字段，不要求 DQE 重命名普通指标。普通指标使用名称字符串；仅公式列使用显式 `{formula,alias}`，`{name,alias}` 被拒绝。旧版无 `fieldMappings` 的分支保留根 `fields.queryField`，要求各 case 的原始输出一致。不能混用这两种映射位置；使用分支映射的查询拒绝缺少分支证明的 initial。类型、角色、货币、单位和行粒度保持一致。物理来源与业务口径由创作期分别验证；静态字段校验不证明两条真实查询的业务可比性。不能把人民币与美元、金额与数量或明细与汇总共用一个结果字段冒充一致；此类需求拆分独立契约与呈现。

统一运行时先按已应用筛选选择 case，再编译该 case 的普通筛选与参数引用。只执行当前 case，同一选择器可控制多个数据源，所有结果消费者共享数据快照；分支选择本身计入查询依赖，不需要虚构 DQE 维度。case 外不声明受控组件列表。所有静态 case 都参与校验、参数引用、依赖分析；候选门禁只核验当前分支实际消费的筛选及祖先，未激活分支的候选未就绪不阻断当前分支；时间模式、查询模式与字段选择共用4096组合上限。

浏览器、SourceProgram 与公共 Node 执行共用选择实现；本场景覆盖屏幕请求、冻结分支的完整读取和取消/迟到响应。分页及组合查询的兼容性按本批专项回归报告，不把共用代码当作真实 DQE 验收。缓存按实际生效查询及筛选条件隔离；取消和迟到结果保护沿用统一查询执行。没有分支上下文证明的 initial、seeds 和执行快照不直接复用；捕获查询须与冻结条件的分支相符，导出固定捕获的分支与区域，不在导出过程中跟随屏幕切换。运行期非法选择阻断相关查询，不改查其他表。URL 非法值仍按既有固定筛选控件规则恢复默认。

验收：`query-mode-chart-demo`，Dashboard 一张折线图、合计卡和共享结果明细表；签约与商机由 DQE Sim 的两组独立固定数据提供；指标名、区域名、月份粒度、人民币单位及无维度求和均为样例约定，未验证真实数据目录/物理表路由或聚合语义。切换口径与区域应改变实际请求中的业务指标、区域目标字段和图表数值。演示数据与真实 DQE/Relay、数据库权限及业务数值验真分开报告。


## 6.55 DQE 对象查询

对象查询仍使用 `source.type:query` 和 `language:dqe`；原始 `body.dsl_list` 恰好一个查询项，以 `query_type:object` 识别，`object_type` 必须明确。`output_fields` 为非空、不重复的字段名数组，不与 `output_dims/output_metrics` 混用。每项输出仍须有显式 `queryField` 映射；角色、类型、单位、可空性依据已有对象字段信息声明，不能从返回样例猜测。`columns:null` 不影响归一化。上游原始行保留，商务编号不自动成为唯一行键；结果绑定提取集合时才去重。

<a id="object-query-parameters"></a>

### 统一对象调用参数（2026-10-30 用户确认）

全部对象调用，包括明细、筛选后的重查及列候选查询，都使用同一结构；不按调用用途另造参数名。无条件时仍发送 `filter:{fields:[]}`，无排序或分页时仍发送 `order:{}`。`object_type` 与字段名保留数据上下文中的精确名称，不擅自修正拼写。用户提供的参数范例为：

```json
{
  "dsl_list": [{
    "query_type": "object",
    "object_type": "Partner Health/Custormer Partner Evaluation Score",
    "output_fields": ["地区部", "客户对伙伴的评价得分", "国内或海外"],
    "filter": {"fields": [{"field_name": "国内或海外", "value_list": ["国内"], "operator": "="}]},
    "order": {}
  }]
}
```

该范例确认的是对象参数结构，不是返回字段类型或后端自动去重保证。对象条件统一为 `field_name/value_list/operator`；不发送指标查询的 `filter.dims/filter.metrics`、`dim_name/dim_value_list` 或 `output_dims/output_metrics`。等值条件使用 `=`，既有范围条件和排序分页继续使用本节已定义的运算符及 `order` 字段。传输层可批量多个独立逻辑查询；每个页面数据源仍只声明一个查询项。精确范例由确定性编码回归核对。

- 源码/验证定位：`packages/data-execution/fixtures/object-query-parameters.json`、`packages/data-execution/tests/object-column-candidates.test.ts`。

对象列候选沿同一结构查询原 `object_type`，仅将 `output_fields` 改为目标列的真实查询字段；保留区域、时间、业务条件、搜索和其他列条件，仅移除本列条件及表格排序分页。默认请求 `order:{}`，不读取其他明细输出字段。显式配置 `columnCandidates.maxRows` 或集成配置 `columnCandidatesMaxRows` 时，投影也遵守该上限，使用对应 limit/offset 限制单次返回；超过上限报告 `DQE_CANDIDATE_LIMIT_EXCEEDED`，不返回部分候选。服务可能返回重复值，前端只对这份候选投影去重、搜索和分页；不会改变主查询行数或把当前10条的取值当成完整候选。必须返回准确 `total_count`，与返回行数不符（含缺失总数、默认截断、非空却报0）时不接受部分候选，也不偷偷扩大为全字段扫描。此方式完整读取目标字段的匹配投影，不等于后端 DISTINCT。仅声明 limit 的固定TopN不自动移除业务窗口，配置了 fullQuery 时沿既有完整查询兜底保留业务范围，否则要求可信候选适配；显式 `encodeColumnCandidates` 优先。本地HTTP合成数据回归对应每页10条对象分页与列候选约束，真实服务的投影完整性、权限和隐式上限仍单列验真。

- 源码/验证定位：`packages/data-execution/fixtures/business-rejection-details-pagination-10.json`、`packages/data-execution/tests/object-column-candidates.test.ts`。

对象条件使用 `filter.fields:[{field_name,value_list,operator}]`。静态原始条件保持；显式页面绑定接管其目标字段的默认条件，清空可选筛选后不恢复该字段的静态默认条件；未绑定字段保持。表头筛选、搜索继续以 AND 收窄，日期表头使用同字段已声明的时间格式。维度、层级、布尔、数值区间及查询结果绑定消费现有页面状态；对象数值区间直接落在字段条件，不发送 `filter.metrics`。`operator:'='` 的多值列表按集合等值语义编码，其真实后端行为须验真。原始未知运算符保留给上游，不能由页面端清洗删除。

## 标准对象账期（6.101）

当 `query_type:"object"` 的 `target:"time"` 绑定消费 `display:"period"`，且未声明 `queryField/valueFormat/window/periodComparison` 时，采用标准账期；页面只声明 `{"period":{"target":"time"}}`。不根据对象类型名称、输出列或静态样例推断是否绑定；没有期间绑定的对象查询不自动添加时间条件。

| 已应用选择 | 周期类型（operator 为 =） | 账期（operator 为 =） |
| --- | --- | --- |
| 2026 年 10 月 | monthly | 202610 |
| 2026 年 | yearly | 2026 |
| 2026 年第四季度 | quarterly | 2026Q4 |

条件都进入 `filter.fields`，使用 `field_name/value_list/operator`；周期类型和账期以 AND 组合。对象季度码没有连字符，与指标 `filter.time` 的 `2026-Q4` 区分。等值单期只生成一条账期条件；近一年按已应用的十二个完整月发送 monthly，并使用 `账期 >= YYYYMM`、`账期 <= YYYYMM`。多期不发送多值等值列表，也不展开到日边界。

复用 `periodPolicy`：`{kind:"fixed",period:"month"}` 使选年查询 monthly 与 202601—202612 闭区间，选季查询所含三个月；`{kind:"selection",supportedPeriods:["month"]}` 在选年或季时拒绝查询。固定季/年沿既有完整自然期间扩展规则。对象账期不支持 day；需要日范围、window 或期间比较时显式声明真实日期字段及格式，不自动套用标准账期。

默认绑定成对接管“周期类型”和“账期”的原始默认条件，切换时替换两者，保留无关业务条件。其他页面绑定与查询结果绑定不得再次拥有这两个字段；表头筛选仍以 AND 收窄。屏幕、重查、列候选和完整读取/导出共用同一生效查询。没有粒度证明的旧 initial/seeds 不复用；请求和导出使用已应用选择，不重新读取当前时间。

自定义能力沿用现有协议：明确指定 `queryField + valueFormat` 继续按日期范围处理，即使字段名为“账期”也不静默改义；完全自组装时在 body 的 `filter.fields` 编写条件，并省略对应自动期间绑定，或用 queryModes 各 case 声明独立查询与绑定。手写未知运算符及业务条件保留，不为自定义请求补默认账期。已有显式账期日期绑定须经业务确认后改为最小期间绑定，新能力下限为 6.101，旧页的显式字段语义保持。

合成入口 `/pages/object-period-query` 回显默认、固定月、自定义审批日期及手写条件四种实际编码；无需真实 DQE。页面、操作和证据边界见 `pages/capabilities/query/README.md`。

自定义时间范围仍使用 `target:time`，对象分支显式增加 `queryField` 和 `valueFormat:iso|compact|datetime`。`window` 继续绑定 timePoint，未声明 window 时绑定 timeRange。例如：

```json
{"period":{"target":"time","queryField":"特价审批通过时间","valueFormat":"datetime"}}
```

`iso` 保留页面日期/月；`compact` 去掉连字符；`datetime` 明确采用源日历、秒精度和闭区间，起点补 `00:00:00`、终点补 `23:59:59`，月范围扩为对应月首日至月末日，不进行时区转换。不同精度/时区必须由可信接入适配，不能猜测。指标查询的统计时间槽保持原规则；显式字段时间范围另见下文“指定时间字段的范围下推”。

固定维度参数可以在对应 `value_list` 使用 `{param:id}`。固定日期参数使用同字段成对引用：`{param:id,part:start|end,valueFormat:...}`，分别对应 `>=` 和 `<=`，必须来自同一个 `params.query.times` 参数及同一格式，不能混入该字段固定条件或绑定。可在成对引用中声明完全相同的 `window`，此时参数必须为单点并遵循既有窗口精度规则。参数解析仅修改查询副本。旧 paramBindings 的 time 分支在对象查询也须声明 queryField/valueFormat。

查询分页继续使用 `order.offset/limit`。子表格、关联选页和分页合并不自动追加第二排序键；没有其他排序时子表格才以行键升序作为唯一排序。单字段排序编码为 `order_by_field/type`；显式多字段排序需要数据网关的可信 `encodeObjectSort`，未提供时明确报错，不静默丢键或本地排序。单字段文本包含搜索由默认数据网关追加 `filter.fields` 条件 `{"field_name":"字段","value_list":["关键词"],"operator":"contains"}`，多字段 OR 仍需可信 `encodeSearch`；对象列候选使用上文的单字段对象投影或显式 `encodeColumnCandidates`，不能从当前页生成完整候选。

窗口、有限选择、complete 的用途边界及取消、缓存、URL、筛选写入规则与普通 DQE 一致。对象 complete 源经共享范围读取取得完整行集后再计算或关联；显式完整导出使用完整读取入口。分页失败、总数变化或累计行数超出总数时不返回部分对象结果冒充完整结果；不收紧普通指标查询原有兼容规则。Excel 逐页导出全部匹配行。结果绑定去重集合最多 1000 值，超限拒绝而不截断。没有真实记录标识时不能从重复投影行推断上游重复翻页，也不能据此删除重复行；稳定分页需真实服务验真。

完整 Dashboard 场景为 `/pages/dqe-object-query-demo`，使用 DQE Sim 合成记录；操作与证据边界见 `pages/capabilities/query/README.md`。用户提供的实际回执（请求1000行却仅返回10行、total_count1393）只作为响应兼容夹具，不能证明分页、排序、计数或真实业务口径。

<a id="metric-field-time"></a>

## 指定时间字段的范围下推（6.68）

普通 DQE（output_dims/output_metrics）查询的 `filterBindings` 可使用已有的 `target:time`，同时显式声明 `queryField` 与 `valueFormat:iso|compact|datetime`。例如审批期间绑定为：

```json
{"mtime":{"target":"time","queryField":"审批完成时间","valueFormat":"datetime"}}
```

绑定到日/月精度的 timeRange，或通过 window 绑定 timePoint；月份先展开为真实起止日（含闰年），datetime 再展开为起日00:00:00至止日23:59:59，按来源日历表达，不转换时区。普通DQE生成同名维度的两个 `filter.dims` 比较条件（operator为 `>=` 和 `<=`），不伪造统计 `filter.time`。原有静态条件保留并以AND叠加，不因期间选择放宽。字段与格式须成对声明；未声明二者时沿用统计时间槽的既有规则，对象查询仍使用filter.fields。

指定字段必须是已确认的可筛选DQE维度标识；输出列存在不等于服务已支持范围谓词，真实接入须验证编码及筛选后的准确total_count。完整关联预算仍保留，但针对服务返回的匹配行域生效。不能把limit缩小当成缩小总数，也不能用读取后本地筛选解决读取预算超限。

完整示例为 `record-join-demo`，业务配置为 `business-rejection-details`：主表下推审批期间，基本信息通过商务ID补列并显式声明期间不适用。示例使用合成数据；真实DQE能力单独验收。

## 查询时间精度与执行前校验

指标 DQE 的 `filter.time` 声明时间粒度与起止值；实际值必须同精度：`year` 使用 `YYYY`，`month` 使用 `YYYY-MM`，`day` 使用 `YYYY-MM-DD`。既有 `M` 别名和无分隔符的 `YYYYMM` / `YYYYMMDD` 可等价规范化；年份为 0001–9999，日期必须存在且开始不晚于结束。

`month + 20260401/20260930`、`year + 2026-04/2026-09` 均不合法，不能截去精度或放大范围。创作公共查询层在授权请求摘要和结果身份固定前规范化；strict/relaxed 都拒绝确定性时间错误。浏览器在筛选绑定应用后的最终指标 DQE 项上执行同样校验；失败为 `DQE_QUERY_REJECTED`，不发 HTTP。首次查询与重查的规范时间保持一致。字段时间谓词继续使用其显式 `valueFormat` 契约，不能把某个部署的紧凑编码推广到所有端点。

本次未改页面字段结构与历史页面读取版本；旧页可以读取，执行非法时间范围时会失败。无起止值的时间声明仍可供筛选绑定填充，不隐式补时间。没有批量升级或静默修正历史页面。显式 `periodPolicy` 的期间选择仍沿其现行契约解析，不把任意日范围当成期间选择。

可观察入口：`/pages/authoring-contract-reliability`，使用说明见同目录 README。共享跨语言向量由产品测试维护。

## 自动同比环比查询（6.77）

### 按页头完整期间比较（6.92）

不需要统计进度对齐时，声明 `periodComparison:{"kind":"previousYear"}`，省略 `fact`。直接将已应用的页头时间前移一年；`current` 使用原期间，`previousPeriod` 按月前移一月、季度前移三月、年和近一年前移十二月。无需 `displayInputs`、本地日期或预览适配器。年、季、月及近一年均查询完整已选自然期间，近一年不在请求时重新定位。

这条路径的指标查询明确使用 `filter.time:{"period":"month","is_aggregate":true}`，保留范围内的服务端聚合；例如2026年10月请求2026-10与2025-10，季度请求对应三个月，年度请求十二个月。显式 `fact` 的旧声明仍按下文可信截止进度查询日范围，缺失或过期时继续拒绝，不能悄悄回退完整期间。两种口径不可混用到同一比较组。

业务完整对比场景使用普通 DQE 网关，无专属集成应用事实或候选字典。全局、地区部、代表处、时间切换和独立合计说明以 `/pages/business-result-metrics` 及产品契约为准。普通维度候选可以复用网关的真实维度查询，并附上请求已声明的层级；不编造跨层级父子归属，时间/布尔上下文不受支持时明确不可用。

- 源码/验证定位：`pages/business/dashboard/ioc-archive/business-result-metrics-2.json`、`tools/dqe-sim/tests/business-result-metrics.test.ts`、`packages/data-execution/tests/source-preparation-error.test.ts`。

### 按可信统计截止日期比较（6.77）

顶部 `display: "period"` 时间筛选可驱动三个普通查询源，分别查询本期、上期及去年同期。每个源须声明 `resultScope: "complete"`，共用相同业务条件、稳定业务键和可信截止事实；不能带 limit/offset 或查询分页。绑定示例：

```json
{"period":{"target":"time","periodComparison":{"kind":"previousYear","fact":"sales-through"}}}
```

`kind` 为 `current`、`previousPeriod` 或 `previousYear`；`fact` 引用集成应用 `DisplayInputsSnapshot.periods`，必须为当前权限上下文和筛选版本下的 ready 事实。`latest` 是实际统计截止时间，日精度使用该日、月精度使用该月末；不能用浏览器当前日期、URL 或页面自报日期替代。事实缺失、过期或所选期间尚未开始统计时明确失败。事实更新重新查询，不复用未记录事实上下文的 initial。

查询准备阶段（包括可信截止事实校验）失败时，屏幕读取为该数据源发布结构化错误，依赖它的计算结果失败；其他独立数据源继续完成，不能因单个失败让整页停在 loading。缺失事实的请求不发送到 DQE，补齐事实后可重新查询；取消仍取消整轮读取，严格完整导出仍失败，允许部分结果的读取保留错误快照。

先将本期截至 `min(所选期间末日, latest)`，再派生基期：月环比前移一月，季度环比前移三月，年度和近一年环比前移一年；同比统一前移一年。因此年度、近一年同环比基期相同。近一年仍指已应用的十二个自然月，不在请求或导出时重新按时钟定位。未完成期间保持相同日历进度，闰日/月末截到目标月最后一天；已完成期间比较完整自然期间。

`periodComparison` 与 `periodPolicy`、`window` 互斥。指标查询必须显式保留 `filter.time: {"period":"day","is_aggregate":true}`（聚合开关按实际指标契约声明），不能另有固定 start/end/param/window；对象查询可沿用 `queryField` 和 `valueFormat`。所有派生请求使用日边界，期间比较仍沿用日范围契约。服务端须按范围返回正确的指标值，季度/年比率不能由客户端简单累加月度比率。

完整比较表复用 `unionKeys → joinAggregate → delta → ratio`，以各期稳定业务键并集保留本期和历史对象；完整计算后才做本地排序、表头筛选、分页与导出。屏幕比较每个查询最多读取10000行、限时180秒；Excel 读取全部匹配行，准备限时30分钟，超过预算明确失败，不以当前页冒充全量。比较期失败不补零；依赖表格显示失败，导出不得产生不完整文件。大于该预算的业务需要上游提供完整比较结果，不能把该方案当作无限规模浏览器关联。

完整可操作场景：`/pages/data-formats-and-compute`，页面及合成数据说明见 `pages/capabilities/data/README.md` 与 `pages/capabilities/data/data-formats-and-compute.json`。合成网关验证运行链，真实 DQE 聚合与集成应用事实需集成方另外验收。

<a id="period-comparison-query-page"></a>

## 期间比较按当前页业务键补查（6.78）

后端分页表复用 `pagedJoin` 的显式 `pagination: {"mode":"query","pageSize":10,"batchSize":10}`。业务行域成员绑定 `periodComparison.kind:current` 并拥有 canSelectPage；上期、去年同期成员使用相同的期间筛选与 fact，canSelectPage 为 false，只按本页键补列。三期成员仍引用无业务窗口、无计算、无结果绑定的完整普通查询定义；组合内部选页与补列窗口不改变成员的普通结果和初始行。

主查询决定本页对象、全局顺序、表头条件及 totalCount。比较期查询保留固定业务、页面筛选、参数和权限条件，替换时间范围并增加本页键约束；不会接收主查询的 offset、销售额阈值等表格选页条件。返回按键关联，与顺序无关；空主窗口不发补查。首版支持单个非空 string/number 稳定业务键，不能将多个独立 IN 条件视作复合键。

可信截止事实由 SourceProgram 冻结并传入成员查询、预检、候选与导出；缺失或过期在发请求前失败。取消、翻页、期间或权限变化使整轮失效，旧补查不能与新页混用。比较组合不复用缺少可信事实上下文证明的 initial。时间事实决定比较范围，不要求后端预先将三期结果排列对齐，也不承诺多次读取具有后端事务快照。

投影就绪后，组合数据源同层 `compute` 可声明 delta/ratio；输出字段就在 fields 中声明，顺序消费投影或前序产出，保留行序与主查询总数。投影 `onMissing:zero` 仅处理成功缺记录，已返回 null 保持为空，失败或截断整轮失败。参见数据源和计算模块。

表格 `data.main` 绑定组合源，`pagination:{"mode":"query"}`。主查询原始列按已验证能力执行全局排序/筛选；计算列只展示，不声明 sortable/filterable/候选，不能用当前页排序冒充全局排序。历史独有对象是否出现由主查询行域决定；需要三期并集或计算列全局操作时选择原完整比较模式，或接入能够按计算结果选页的后端查询。

完整导出冻结条件与期间，逐页选主查询、补查并计算全部匹配对象，在30分钟准备时间内读取全部匹配记录；任一期失败不给不完整文件。浏览首屏不扫描全集，补列批次只控制本页键数。新能力限无 records 的查询分页 pagedJoin；legacy组合、pagedUnion或直接将普通比较源绑定查询分页仍拒绝。

合成验收 `/pages/period-comparison-query-page`（23对象，每页10条），`?state=large` 为十万对象，`?state=error|retry|duplicate|truncated` 为失败场景；页面和合成网关位置见同目录README。它证明本仓执行与显示，真实DQE的键粒度、筛选、聚合、稳定分页和总数需另验。

<a id="dimension-binding-operator"></a>

## 维度绑定包含与排除（6.114）

`filterBindings` 的 `target:"dimension"` 可选声明 `operator:"=" | "!="`，普通 `queryField` 与层级 `levelQueryFields` 两支均支持；也适用于 `queryModes`、`timeModes` 的各查询分支。省略保持既有包含行为，不自动改写历史声明。

```json
{
  "filterBindings": {
    "area": {"target":"dimension","queryField":"区域","operator":"!="},
    "organization": {"target":"dimension","levelQueryFields":{"area":"区域","office":"代表处"},"operator":"!="}
  }
}
```

`=` 包含所选值，单选等值、多选集合包含；`!=` 排除全部所选值，单选不等于、多选集合排除（NOT IN），不是逐项不等再 OR。层级绑定只向当前层级字段生成条件。清空、既有全选不限和 IOC 全球不限仍不生成绑定条件；`when` 拒绝时暂停，错误或等待仍拒绝查询。空字段是否匹配由真实 DQE 的空值语义决定，不由页面补值或本地取反。

显式 operator 的绑定拥有其目标字段比较方式，接管同字段静态默认条件；层级切换清除其他层级的静态默认条件。其他字段和权限范围不变。指标 DQE 使用既有 `dim_value_list` 加 `is_exclude:true` 编码排除，对象 DQE 使用 `value_list` 加 `operator:"!="`；显式 `=` 编码普通包含。未声明 operator 的历史指标查询维持原有静态条件合成行为。

表头筛选和搜索以 AND 继续收窄；包含集合与排除集合相减，多个排除集合取并集，交集为空不发送无条件查询。关联键、候选、排序分页、缓存及完整导出保留同一排除意图。期间字段聚合的每个单月查询先排除，再聚合，不把排除改成年度结果包含。

完整示例 `/pages/dimension-binding-operator` 对照省略、显式等值、对象排除及指标层级排除。该页使用本地合成 Adapter 核对实际编码和结果，不证明真实 DQE 的排除、空值、授权及准确总数；接入时需按真实服务验证。字段净增一个可选 operator；不新增筛选器状态或表达式。

同一次查询可绑定两个独立筛选器到同一字段，例如 `include-office` 使用 `operator:"="`、`exclude-office` 使用 `operator:"!="`，两项按 AND 生效。引擎将包含集合减去排除集合后编码为一个包含条件；包含范围清空时只保留排除条件，排除范围清空时只保留包含条件，两项均清空则不生成该字段条件。包含集合被全部排除时直接产生空结果，不发出无条件请求。图表右上角双多选下拉示例 `/pages/chart-include-exclude` 复用 `filterGroup`、数据源候选与组合卡工具栏；图表与明细共用同一个查询页面数据源，无需新增 Schema 或引擎分支。示例使用合成数据，不代表真实 DQE 验收。
