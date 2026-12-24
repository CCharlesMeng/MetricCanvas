# 页面参数：维度、时间与页内筛选

6.121 的 IOC Region 代表处下钻自动沿用 `rep-office` 这一筛选 URL 输入。来源页可在导航 `query` 显式传递已应用期间，目标页按自身筛选 URL 键恢复。见 [代表处跨页下钻](page-metadata/components/iocHeader.md#office-navigation)。

6.67 期间查询策略不新增页面参数：`initialParam` 仍只初始化期间选择，后续查询由当前已应用 selection 与每个绑定的 periodPolicy 决定。新策略禁止同时使用查询体时间参数引用；旧参数/窗口绑定保持行为。URL 恢复期间模式后，查询与列显隐消费同一已应用状态；导出不重新锚定近一年。详见[查询独立期间策略](page-metadata/queries-and-bindings.md#查询独立期间策略)。

<a id="页面参数维度与时间的现行方案"></a>

本文是页面参数的使用专题，承接[页面元数据总规范](../PAGE-METADATA.md)。当前作者协议版本与可读范围以 [`packages/page/src/version.ts`](../packages/page/src/version.ts)（`versionPolicy.current` / `supportedVersions()`）为唯一真源。本文说明分层参数、打开与保存、顶部时间筛选、共享窗口规则、程序化提取与旧数组兼容用法；参数与文本取值的模块化字段语义和 Schema 结构参考以 [params-and-text-values.md](page-metadata/params-and-text-values.md) 与生成的[参数参考](../contracts/metriccanvas/page/reference/params-and-text-values.md)为准，避免与本文双处漂移。

## URL 缺参仍展示页面

必需页面参数缺失时，统一运行时保留页面结构、筛选与表头，相关数据区域为空；无关内容正常展示。缺值文字显示“—”，不作为查询值。相关查询、候选、翻页及导出共用空数据投影，不复用旧结果、不扩大为不限条件查询；补齐参数重新加载后恢复。required 与现有 JSON 声明保持不变，服务端执行入口仍要求输入完整。见[缺参呈现](page-metadata/params-and-text-values.md#url-缺参的页面呈现)，合成入口 `/pages/missing-url-inputs`。

## Embed 自动读取 URL

Embed 的 `mount` 和完整 `update` 在省略 `initialSearch` 时自动读取当前 window 的 URL：合并 `location.search` 与 `#/...?...` / `#!/...?...` 路由查询串，同名键由 hash 路由整组覆盖，重复值保留；普通锚点不作为参数。显式 `initialSearch`（包括空串）优先且不再合并 URL，空串用于隔离集成应用 URL。只在挂载/更新时读取，不监听地址变化、不读取父窗口。初始化通过后保留未声明的 URL 参数，仅清理页面明确禁用且未被其他声明认领的键；地址回写与 Angular 适配规则见[URL 参数清理](page-metadata/actions-and-navigation.md#url-参数清理与地址同步)。参数解析、必需/单值校验与执行回执输入的权威性沿现行规则；直接使用 RuntimeView 时仍由集成应用传入 initialSearch。合成入口 `/pages/embed-url-params?account-name=合成账号甲` 及 embed 的 `examples/url-params.html`，不访问真实账号或 DQE。

Schema 6.131 支持维度筛选器通过 `urlParams: false` 关闭本页 URL 读写。筛选器仍按初值规则和页内交互参与查询。见[维度筛选器关闭 URL 同步](page-metadata/filters.md#dimension-filter-url-opt-out)。

## 阅读入口

| 任务 | 章节 |
|---|---|
| 新建页面声明维度与时间输入 | [当前分层参数](#当前分层参数新页面) |
| 指定另一个业务范围或期间并保存 | [打开、保存与显示](#打开保存与显示分层参数) |
| 用参数初始化顶部日期筛选并联动查询与期间文字 | [时间参数与顶部筛选](#时间参数与顶部筛选) |
| 同一基准期驱动当月、全年、近N期和累计窗口 | [查询时间窗口与指标口径](#查询时间窗口与指标口径) |
| 提取、填值或显式迁移参数 | [程序化提取与填值](#程序化提取与填值) |
| 读取与维护旧数组/default/paramBindings文档 | [旧数组参数兼容](#旧数组参数兼容) |

## 当前分层参数（新页面）

下钻审批人可直接作为查询参数，由主表 `paramBindings` 消费，不需要创建隐藏维度筛选器，也不产生审批人候选查询。`pagedJoin.records` 的成员允许各自绑定适用参数；未启用记录模式仍要求全部成员消费同组参数。参数缺值时不注入条件，引用可选参数的整个标题属性按既有规则省略。配置与限制见[记录模式组合源](page-metadata/data-sources.md)，合成入口 `/pages/record-join-query-params?approver-name=合成审批人甲`。需要更新包含该校验修复的引擎；单独替换 JSON 不能让旧引擎接受新的成员参数范围。

新结构为 `params: { query?: { dimensions?: [...], times?: [...] }, display?: [...] }`。分层依据是**消费位置**：`params.query` 下的输入落进 DQE 请求体，`params.display` 下的只被文本取值和导航消费，哪儿也不落。两层共享同一个 ID 空间，引用处只写 id，不写所在层。各层可省略，至少声明一个参数。

`query.dimensions` 使用 `id/dim_name/dim_value_list`；`query.times` 使用 `id/granularity/start/end`；`display` 每项为 `id/type/value`，保留标题等 string/number/boolean 输入。

新参数不使用 default；required 缺省 true。模板省略实际值，时间起止必须成对填写。值不全时不能执行，原始文档保持不变。

### 时间输入怎样被查询消费

**一个时间输入就是一个包含区间，单点写成 `start` 与 `end` 相同。** 查询侧在 `filter.time` 上整段引用它，是否派生由引用决定：

```json
"time": { "period": "month", "is_aggregate": false, "param": "report-period" }

"time": { "period": "month", "is_aggregate": true, "param": "report-month",
          "window": { "kind": "lastN", "unit": "month", "n": 12 } }
```

不写 `window` 就原样用参数值的起止；写了 `window` 就以参数值为基准点派生区间，此时被引用的输入必须是单点。「点 / 区间」与「派生 / 原样用」是两条独立的轴，同一个页面里两种写法可以共存，一个基准月因此仍能驱动整份报告的多个窗口。窗口取值见[查询时间窗口与指标口径](#查询时间窗口与指标口径)，两条路共用同一套日历算术。

维度在 `filter.dims[].dim_value_list` 上原位引用 `{param: id}`；`period` 与 `is_aggregate` 始终留在查询侧。引用不得与筛选绑定或旧 `paramBindings` 共同控制同一条件，也不得与查询体里的字面量起止并存。

完整字段、引用、URL 与兼容规则见[生成的参数参考](../contracts/metriccanvas/page/reference/params-and-text-values.md)；[正交化设计背景](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/page-parameters/2026-09-21-page-params-orthogonal-shape.md)保留当时形状与spike，完整页面见[时间参数示例](../packages/page/fixtures/contract-valid/grouped-params-page.json)。URL 里时间是纯文本——单点写 `?report-month=2026-03`，区间写 `?report-period=2026-01..2026-06`；维度仍使用重复键；显式非法输入不回退保存值。

### 当前声明的四个位置

| 位置 | 职责 |
|---|---|
| `params.query.{dimensions,times}`、`params.display` | 声明输入与保存的实际值；无值模板省略值 |
| DQE请求体中的原位 `{param: id}` 引用 | 将固定输入用于明确的维度条件或时间窗口 |
| 文本位置的 `{param: id, format?: ...}` | 显示打开时已确定的输入 |
| `filters.initialParam` 与查询 `filterBindings` | 参数只初始化筛选器，随后由可变筛选状态控制查询 |

### 参数与页内筛选怎样配合

筛选器用 `initialParam` 引用参数初值，与筛选器的 `default` 互斥；初始化后由筛选状态控制查询，不回写参数。维度筛选初始化需要显式的 `paramBindings` 与 `filterBindings` 指向同一目标和初值来源，层级维度初值落在 `defaultLevel`；时间筛选初始化直接使用 `filterBindings`，完整配置见[时间参数与顶部筛选](#时间参数与顶部筛选)。

同一查询条件只能有一个有效来源。参数原位引用不能再与筛选绑定或旧 `paramBindings` 共同控制同一目标；维度初始化的配套绑定规则见[查询定义与绑定](../contracts/metriccanvas/page/reference/queries-and-bindings.md)。时间筛选不再叠加固定时间参数绑定。

## 打开、保存与显示分层参数

参数在页面实例初始化后固定，页内筛选不会回写参数。URL或调用方输入只影响本次实例；改变下次打开的保存值，需要显式保存参数的 `dim_value_list`、`start/end` 或 `value`。执行用副本中的已解析条件不作为参数模板原文保存。

| 输入 | URL表示 | 未提供时 |
|---|---|---|
| 维度集合 | `?regions=EU&regions=APAC` | 使用保存的 `dim_value_list` |
| 单点月份或日期 | `?report-month=2026-03` | 使用保存的成对 `start/end` |
| 月份或日期范围 | `?report-period=2026-01..2026-06` | 使用保存的成对 `start/end` |

分层参数的显式非法输入不回退保存值，缺必需输入时不能执行。执行回执已核验的实际输入与筛选值为初始化权威，不再次用URL或模板值覆盖。

6.23 起，主标题可使用 `{"parts":[{"filter":"report-period-filter","format":"period"}," 经营分析报告"]}`，将已应用时间与固定名称组合。参数片段仍在打开时固定，筛选片段随已应用状态更新；任一可选参数片段缺失则整个文本属性移除。完整场景见 [报告筛选与级联能力合集](../pages/capabilities/report/report-filters-and-queries.json)。

参数文字用 `{param:"report-period",format:"period"}` 显示固定期间。需要文字随读者筛选变化时，用 `{filter:"report-period-filter",format:"period"}`；两者分别引用参数ID和筛选器ID。精确格式与缺值规则见[文本取值参考](../contracts/metriccanvas/page/reference/params-and-text-values.md)。

## 时间参数与顶部筛选

6.41 统一页头通过 `iocHeader.filterIds` 认领已声明的时间筛选。仅选年份用 `periodModes:["year"]`；参数初始化需 `initialParam` 与 `initialMode:"year"`，不再声明 default，参数恰好覆盖精度匹配的完整自然年。声明和限制见[筛选模块](page-metadata/filters.md)。

时间点可在6.24起使用 `min` 指定包含式下限，格式须与 granularity 一致。例：`{"id":"report-month","type":"timePoint","granularity":"month","required":true,"default":"2026-10","min":"2020-06"}`。越界输入不能更新已应用月份；参数初值越界则拒绝初始化。该限制不裁剪近N期窗口；详细行为见[筛选声明](page-metadata/filters.md#时间点下限624)，完整场景见[商务SDT单月报告](../pages/business/report/sdt/business-sdt-report-monthly.json)。

页面参数确定打开时的输入；时间筛选器保存页内可变状态。需要读者切换期间时，应同时声明筛选器、查询绑定、控件位置和期间文字。以下用法对应报告页头 `reportHeader`；dashboard 的顶部工具栏消费页面筛选声明，布局形态本身不能代替查询绑定。

### 配置步骤

1. 在 `filters` 声明 `timeRange` 或 `timePoint`。范围用 `precision`，单点用 `granularity`；月份值使用 `YYYY-MM`，日期值使用 `YYYY-MM-DD`。
2. 设置初值。可以用 `default`，也可以用 `initialParam` 引用 `params.query.times` 中精度匹配的必需时间参数，两者互斥。单点筛选要求参数 `start` 与 `end` 相同；参数只提供初值，后续筛选不回写参数。
3. 在每个需要联动的页面数据源的 `source.query.filterBindings` 中绑定筛选器。范围使用 `{target:"time"}`；单点驱动时间窗口时使用 `{target:"time",window:...}`。同一查询时间目标不能再有固定起止或参数引用。
4. 在 `reportHeader.props.filterIds` 按顺序引用筛选器，将控件放在封面上方工具带，宽容器右对齐、窄容器换行。
5. 要显示当前已应用期间，在 `reportHeader.props.asOf.value` 显式写 `{filter:"筛选器id",format:"period"}`。`filterIds` 只决定控件位置；字面量保持静态，`param` 引用仍显示打开时的参数值。

### 月份范围完整页面与配置摘录

[完整页面 JSON](../pages/capabilities/report/report-filters-and-queries.json)包含参数、筛选器、DQE查询、结果字段契约、报告页头和月度明细表。以下摘录关键配置；省略的字段契约、查询体和表格声明请从完整页面读取，不能将此片段单独提交校验。

```json
{
  "schemaVersion": "6.15",
  "params": {
    "query": {
      "times": [
        {"id": "report-period", "granularity": "month", "start": "2026-01", "end": "2026-06"}
      ]
    }
  },
  "filters": [
    {"id": "report-period-filter", "type": "timeRange", "precision": "month", "label": "报告期间", "required": true, "initialParam": "report-period"}
  ],
  "dataSources": {
    "monthly-usage": {
      "source": {
        "type": "query",
        "query": {
          "filterBindings": {"report-period-filter": {"target": "time"}}
        }
      }
    }
  },
  "sections": [
    {
      "id": "header",
      "container": "plain",
      "components": [
        {
          "id": "report-header",
          "type": "reportHeader",
          "layout": {"span": 12},
          "props": {
            "title": "Tokens 月度用量报告",
            "filterIds": ["report-period-filter"],
            "asOf": {"label": "当前期间", "value": {"filter": "report-period-filter", "format": "period"}}
          }
        }
      ]
    }
  ]
}
```

该示例保留6.15能力版本；新建页面使用当前作者版本。页头日期筛选与月份范围要求至少6.13，显式筛选文本引用要求至少6.15。6.13/6.14页面继续按旧期间派生规则读取，不应将新版文本引用直接加进旧版本文档。

月份或日期范围使用 `timeRange`；单个月份或单个日期使用 `timePoint`，如 `granularity:"month"` 配合 `window:{kind:"period",unit:"month"}`。单点也可通过显式窗口驱动当年、近N期或年初至基准期查询；各查询独立声明窗口，不改变指标统计口径。

### 已应用期间与页面文字

读者提交完整合法的日期输入后，绑定查询与期间文字使用同一已应用筛选值；输入草稿不改变查询，未绑定的查询不重查。`{param: id}` 显示打开时的参数值，`{filter: id, format: "period"}` 显示当前期间；区间显示为“开始 至 结束”，两端相同只显示一个值。静态文字保持静态。

操作与5173预览入口见[页面试验场](../apps/playground/README.md#时间筛选与级联查询示例)，PDF下载与捕获期间规则见[报告导出接入](report-export.md#与时间筛选配合)。字段表分别见[报告页头](../contracts/metriccanvas/page/reference/components/reportHeader.md)、[筛选声明](../contracts/metriccanvas/page/reference/filters.md)、[查询绑定](../contracts/metriccanvas/page/reference/queries-and-bindings.md)与[文本取值](../contracts/metriccanvas/page/reference/params-and-text-values.md)。

<a id="5-时间窗口与指标口径的分界"></a>
<a id="报告基准期查询时间窗口与指标口径"></a>

## 查询时间窗口与指标口径

| 概念 | 回答的问题 | 示例 |
|---|---|---|
| 报告基准期 | 本次看哪一期？ | 时间参数或已应用单点时间筛选为2026年3月 |
| 查询时间窗口 | 读取哪些期间？ | 当月、最近12个月、所在全年 |
| 指标统计周期与计算口径 | 一个值代表什么、如何计算？ | 月流水、年累计流水、月同比 |

下表的日历窗口同时适用于分层参数原位引用、单点时间筛选绑定和旧数组参数绑定；引用位置由各自声明分支决定。范围输入直接使用起止，带窗口的输入必须是单点。

**窗口不改变指标口径。** 如果数据服务在3月分区中已经返回年累计值，查询3月即可；不能因名称含“年累计”就改查1—3月再求和。同比、环比、预测版本也不会因时间绑定而自动计算。

### 已支持的窗口

| `window` 示例 | 含义 | 输入与结果 |
|---|---|---|
| `{kind:"period",unit:"month"}` | 基准所在完整月 | 月参数2026-03 → 2026-03 |
| `{kind:"period",unit:"year"}` | 基准所在完整自然年 | 月参数2026-03 → 2026-01至12 |
| `{kind:"period",unit:"year",offset:-1}` | 上一个完整自然年 | 月参数2026-03 → 2025-01至12 |
| `{kind:"period",unit:"day",offset:-1}` | 基准日前一天 | 日参数2024-03-01 → 2024-02-29 |
| `{kind:"lastN",unit:"month",n:12}` | 含基准月的最近12个月 | 2026-03 → 2025-04至2026-03 |
| `{kind:"lastN",unit:"day",n:7}` | 含基准日的最近7天 | 2024-03-01 → 2024-02-24至2024-03-01 |
| `{kind:"yearToDate"}` | 年初至基准期 | 月参数2026-03 → 2026-01至03 |
| `{kind:"monthToDate"}` | 月初至基准期 | 日参数2026-03-15 → 2026-03-01至15 |

规则：

- `period` 的单位是 `day/month/year`，`offset` 按单位移动完整周期，缺省0。
- `lastN` 的 `n` 是正整数，单位与输入精度一致：月参数按月、日参数按日。
- `yearToDate` / `monthToDate` 表示年初/月初至报告基准期，不读取系统今天，也无需 `unit`。
- 月参数不能推断某一天；日参数可取所在完整月或年，返回日期起止。
- 起止包含。计算只依赖输入和规则，不读取系统当前时间，也不受进程时区影响。越出年份范围时报错。

### 无数据如何处理

**按指定期间查询，无数据就呈现空结果，不回退到另一月份或最新可用期。** 服务故障、权限错误或查询被拒绝仍显示对应查询错误，不当成无数据。

当前能力不包含最新可用期自动获取、财年/周规则、Tab切换查询粒度或历史预测版本选择。物理分区、年度目标字段和财经接口参数的映射仍由数据服务契约确定；年度目标值不等于全年时间窗口。

## 程序化提取与填值

`extractPageParams(page, context)` 从已验证查询提取维度取值、固定时间区间与已有时间筛选链路。`context.baseline` 标识精确基线；同名维度不自动共享，跨查询合并依赖调用方提供的维度身份。候选不会自动改写页面。日期查询合并依赖精确基线绑定的 `timeIdentities`；标量日期字段依赖 `timePointFields` 证据，缺证据时保持独立身份，不根据日期字面量猜测关系。

`applyPageParamSelection(extraction, selectedIds, textReplacements)` 在副本上生成当前分层参数与原位引用，并返回 `originalValues`。它检查原值回填后的 DQE 请求与来源等价，移除内嵌初始行；含原值的组合文本须显式提供替换，不能全局字符串替换。已由筛选绑定控制的维度不提取为固定参数；已有旧数组参数必须先显式迁移，不能在提取时覆盖。

日期提取确认原子生成时间参数、筛选器、查询绑定、页头位置和显式期间引用；单点驱动多个窗口时保留明确的 `window`。已有静态文字和已声明文本引用保留，只有对应日期字面量可以替换为期间引用。

`resolvePageParams(page, suppliedValues)` 返回保留引用的填值文档 `document` 和用于执行的副本 `resolvedPage`。维度输入为字符串数组，时间输入为 `{start,end}`，精度来自声明；缺失、未知或非法显式值都拒绝执行。未填值模板结构合法不等于可执行。

`migrateParamBindings(page)` 显式迁移旧数组和查询绑定，写出当前版本，并保留来源不变。窗口移至 `filter.time.window`；仍由筛选器控制的查询目标保留原绑定。可选查询参数或无法确定唯一维度字段的旧输入拒绝迁移。`filter.time.start/end` 下的 `{param,part}` 写法已退役，不作为兼容输入。

这些 API 不保存或发布页面，不证明真实 DQE、Relay 或 Java 服务已完成接线。

## 旧数组参数兼容

以下章节仅描述兼容的旧数组分支。`default`、`multiple`、`type:"time"` 与 `paramBindings` 的写法和限制不用于当前分层参数；维护旧页面时仍受总规范的可读版本和能力下限约束。窗口算术由前文统一说明，旧章节锚点保留。

### 1. 一句话理解

**页面参数保存“这次看什么”的输入；每个查询明确声明如何使用这些输入。**

例如，一份流水分析报告保存两个参数：“代表处＝北京代表处”“报告月份＝2026-02”。打开时可以传入另一组值，得到另一个页面实例：

- 代表处参数让绑定它的查询增加代表处条件。
- 报告月份让绑定它的查询生成当月、全年或其他声明的查询时间窗口。
- 页头可引用同一组值，显示本次实例的代表处与报告月份。

声明参数不会自动影响全页。**只有显式绑定的查询或引用它的文本才受影响。**

### 2. 四个位置分别做什么

| 位置 | 职责 | 可以理解为 |
|---|---|---|
| 页面顶层 `params` | 声明参数名称、类型、必需性和保存的默认值 | 输入清单 |
| 查询中的 `paramBindings` | 指定参数如何作用于这个查询 | 输入的使用说明 |
| 文本位置的 `{ "param": "参数id" }` | 显示该参数的实际值 | 页面上的取值引用 |
| `filters` 与查询的 `filterBindings` | 管理页面打开后的可变筛选状态 | 页内交互 |

参数在一次初始化后固定。修改页内筛选不会反向修改参数；使用另一组参数，需要打开另一实例或由集成应用重新初始化。跨页链接可以显式携带参数。

### 3. 参数怎样保存

以下是页面顶层的局部片段，不是完整页面：

```json
{
  "schemaVersion": "6.5",
  "params": [
    {
      "id": "representative-office",
      "type": "dimension",
      "required": true,
      "label": "代表处",
      "default": "北京代表处"
    },
    {
      "id": "report-month",
      "type": "time",
      "granularity": "month",
      "required": true,
      "label": "报告月份",
      "default": "2026-02"
    }
  ]
}
```

| 字段 | 含义 | 必需性 |
|---|---|---|
| `id` | 稳定标识；URL、查询绑定、文本引用通过它找参数 | 必填；页面内唯一，不与筛选器id重复 |
| `type` | 参数类型：维度为 `dimension`，时间为 `time`；也保留 `string/number/boolean` 标量类型 | 必填 |
| `required` | 初始化时是否必须得到有效值；默认值也可以满足要求 | 必填 |
| `label` | 人能读懂的参数名称，用于缺值提示等 | 可选 |
| `default` | 没有外部输入时采用的保存值；非法输入的处理见[URL初始化规则](#url初始化规则) | 可选 |
| `multiple` | 维度参数是否多值；缺省为单值 | 仅维度参数可用 |
| `granularity` | 时间输入精度，`month` 或 `date` | 时间参数必填 |

`label` 不参与查询、不生成筛选控件，也不自动成为页头标签。“代表处”是参数名称，“北京代表处”是取值，两者用途不同。删掉 `label` 不影响正常查询，但缺值提示更难理解。

`required` 和 `default` 不重复：前者要求“必须有值”，后者提供“未传值时用什么”。每个声明参数必须至少有一个消费者，不能只声明而不使用。

### 4. 维度参数

维度参数回答“看哪个业务范围”，例如代表处、地区。声明、查询绑定与页内筛选初值分别配置。

#### 维度的值

维度值使用数据服务认可的稳定字符串值。若服务使用编码，应保存编码，不能根据中文显示名猜测编码。本报告演示使用“北京代表处”作为取值。

多值声明示例：

```json
{
  "id": "regions",
  "type": "dimension",
  "multiple": true,
  "required": true,
  "default": ["EU", "APAC"]
}
```

多值不能包含重复值、空字符串，也不能用空数组表示有效默认值。可选参数无值时，应省略 `default`；对应查询不增加该参数条件。权限限制仍由数据服务执行。

<a id="4-查询怎样消费参数"></a>

#### 维度查询绑定

绑定位于 `dataSources.<数据源id>.source.query.paramBindings`。下面是查询的局部片段，键为已声明的维度参数 `id`：

```json
{
  "paramBindings": {
    "representative-office": {
      "target": "dimension",
      "queryField": "代表处"
    }
  }
}
```

`target: "dimension"` 生成 `queryField` 指定的维度条件。例如“北京代表处”变成 `dim_name: "代表处"`、`dim_value_list: ["北京代表处"]`。这是结构化绑定，不是将字符串任意插入SQL。不同数据源可绑定同一参数；同一查询中的同一维度目标只能有一个参数来源。

<a id="6-参数与页内筛选怎样配合"></a>

#### 旧维度参数与页内筛选

维度参数可以只负责打开时的初始选择：

1. 维度筛选器用 `initialParam` 引用维度参数，不再另写 `default`。层级维度的初值落在 `defaultLevel` 那一层；时间筛选使用分层 `times` 输入，见[时间参数与顶部筛选](#时间参数与顶部筛选)。
2. 查询同时声明该参数的 `paramBindings` 和该筛选器的 `filterBindings`，两者指向同一维度目标。
3. 初始化后，由筛选状态控制查询。用户修改或清空筛选，不会恢复参数默认值，也不会修改参数。

无筛选器控制的查询，仍保留本次参数确定的维度条件。绑定目标不能同时在查询体里再写一份静态维度条件。

### 5. 时间参数

时间参数回答“本次看哪一期”。按以下顺序配置：保存报告基准期 → 各查询声明时间窗口 → 按原有指标口径取数 → 页头显示同一个实际基准期。只在页头显示月份，不会改变查询。

#### 报告基准期的声明

以下为 `params` 中的一项；用于查询时间绑定时必须声明 `required: true`：

```json
{
  "id": "report-month",
  "type": "time",
  "granularity": "month",
  "required": true,
  "label": "报告月份",
  "default": "2026-02"
}
```

#### 时间的值

- `granularity: "month"`：月份，例如 `2026-03`。
- `granularity: "date"`：日期，例如 `2024-02-29`，会校验日期与闰日是否合法。
- 年份范围为0001—9999；时间参数为单值。

输入精度只说明“输入的是月份还是日期”，不决定指标如何计算或多久刷新。

#### 查询时间窗口绑定

绑定位于 `dataSources.<数据源id>.source.query.paramBindings`。同一个报告月份可被多个查询消费，每个查询独立声明自己的窗口；维度绑定与时间绑定可同时存在于同一映射中。

```json
{
  "paramBindings": {
    "report-month": {
      "target": "time",
      "window": { "kind": "period", "unit": "month" }
    }
  }
}
```

#### 时间查询的原始声明和执行结果

绑定前，查询体保留时间粒度和聚合设置，不写固定起止：

```json
{ "filter": { "time": { "period": "month", "is_aggregate": true } } }
```

当实际参数为 `2026-03`，当月窗口生成：

```json
{
  "filter": {
    "time": {
      "period": "month",
      "is_aggregate": true,
      "start": "2026-03",
      "end": "2026-03"
    }
  }
}
```

运行时只把起止写入副本，保留原有聚合设置与指标。窗口及指标口径见[查询时间窗口与指标口径](#查询时间窗口与指标口径)。当前接入要求：月参数对应查询 `period=month`，日参数对应 `period=day`；不隐式转换查询粒度。

#### 时间初始化与保存

通过 `?report-month=2026-03` 打开页面时，本次报告基准期为2026年3月；绑定的查询和页头引用均消费该实际值。

- URL未传该键：使用保存的 `default`；仍缺值时按 `required` 处理。
- 显式空值、非法月份/日期或重复URL键：阻止初始化，不回退默认值。
- 通过URL打开另一月份不会保存该月份；要改变下次默认值，须显式修改并保存页面文档。
- 查询窗口只依赖输入，不读取系统今天。相同输入生成相同条件，不保证实时数据服务始终返回相同结果。

完整的维度/时间对照见[URL初始化规则](#url初始化规则)，页头 `asOf.value` 的写法见[页面显示](#页面显示)。

#### 时间绑定约束

- 每个查询只允许一个时间参数来源，且该参数必须为必需参数；可选时间参数可用于可选文本。
- 时间绑定查询不能同时由时间筛选器控制，也不能保留静态 `start/end`。
- 月参数对应查询 `period=month`，日参数对应 `period=day`；不隐式转换查询粒度。
- 时间绑定查询不会使用无法证明属于当前参数的内嵌旧数据行；经过核验的执行回执仍可提供数据快照。
- 旧数组的 time 仍为单值；6.6 分组 times 已支持显式日期/月区间。旧[时间区间参数提案](https://github.com/CCharlesMeng/MetricCanvas/blob/archive/pre-slimming-2026-12/docs/archive/page-time-range-proposal/time-range-parameters.md)不属于现行协议。

<a id="7-打开页面保存页面与显示参数"></a>

### 6. 打开页面、保存页面与显示参数

#### URL初始化规则

URL键就是参数 `id`。例如：`?report-month=2026-03`。

| 情况 | 维度参数 | 时间参数 |
|---|---|---|
| URL未提供键 | 使用default；无default时按required处理 | 相同 |
| 显式空值或非法值 | 使用有效default；仍无值时按required处理 | 阻止初始化，不回退default |
| 重复URL键 | 多值参数接收列表；单值参数视为非法 | 非法，阻止初始化 |
| 可选参数没有值 | 不添加对应参数条件 | 可用于可选文本；查询时间绑定必须引用必需参数 |

多值采用重复键，例如 `?regions=EU&regions=APAC`，不按逗号拆分；URL特殊字符应按普通URL规则编码。

#### 保存值与运行值

保存的页面包含参数声明、默认值和查询绑定。通过URL打开另一月份，只改变这次页面实例，不会自动把新月份保存为默认值。要让下次默认打开新月份，必须显式修改并保存页面文档的 `default`。

运行时在副本中生成查询条件。已核验的执行回执若带有实际参数与筛选值，按执行回执消费，不再用URL或模板默认覆盖。

时间绑定查询不会使用无法证明属于当前参数的内嵌旧数据行；经过核验的执行回执仍可提供数据快照。参数确定性指“相同输入生成相同查询条件”，不承诺实时数据服务在不同时间返回相同结果。

#### 页面显示

```json
{
  "title": "流水分析报告",
  "badge": { "param": "representative-office" },
  "asOf": {
    "label": "报告月份",
    "value": { "param": "report-month" }
  }
}
```

该片段用于报告页头属性，显示实际参数值。单个引用是整个属性取值；6.23 可用显式 `parts` 组合字符串与引用，仍不支持模板表达式。时间参数可显示规范字符串，也可在支持的版本显式使用 `format:"period"`；可选参数缺值时，引用所在文本属性按既有规则移除。

<a id="8-实际页面与查阅入口"></a>

### 7. 实际页面与查阅入口

[流水分析报告参数版](../packages/page/fixtures/compat/flow-analysis-report-params.json)是完整业务演示：

- 保存“北京代表处”和“2026-02”两个默认值。
- 12个查询都绑定代表处与报告月份。
- 7个月度查询取报告当月，2个趋势查询取所在完整自然年；另有3个趋势查询分别取上月、近12个月（含报告月份）、年初至报告月份。
- 页头引用同一参数。演示数据与真实数据服务接通是不同的验证事项。

进一步查阅：

- [页面元数据规范](../PAGE-METADATA.md)：页面整体结构与版本入口。
- [生成的参数参考](../contracts/metriccanvas/page/reference/params-and-text-values.md)：精确字段、联合分支与合法示例。
- [时间参数合法夹具](../packages/page/fixtures/contract-valid/time-params-page.json)：多查询使用不同窗口。
- [Schema真源](../packages/page/src/schema/)与[时间窗口实现](../packages/page/src/period/time-param.ts)：结构与执行规则的实现依据。

版本边界：维度参数与初始化绑定由6.2引入；确定性时间参数与窗口绑定由6.3引入。6.4引入`yearToDate`与`monthToDate`，6.3的`toDate + unit`保留兼容。当前可读版本与能力下限见[页面元数据规范](../PAGE-METADATA.md#版本初始化与持久化)；5.x只走读取规范化，新文档写当前作者版本。

6.6 分组 times 已支持区间；历史讨论另见[时间区间参数提案](https://github.com/CCharlesMeng/MetricCanvas/blob/archive/pre-slimming-2026-12/docs/archive/page-time-range-proposal/time-range-parameters.md)，不属于本文现行协议。

6.25可另声明 `disableFuture: true`，单点参数的实际值必须不晚于本地当前月份／日期；未来参数在初始化时拒绝，不钳制为当前期间。可与 min 共同使用，默认值及所有用户输入遵循同一规则，详见[禁止未来时间](page-metadata/filters.md#禁止未来时间625)。

### Report 日期工具带与 PDF 下载

6.28起，`reportHeader.props.pdfExport`与`filterIds`共用工具带。按钮文字`label`和文件名`filename`均遵循文本取值协议，可用`{parts:["经营报告-",{filter:"report-month",format:"period"}]}`引用当前已应用期间。导出点击时捕获期间、数据作用域与文件名，未提交草稿不参与；PDF不包含日期及下载控件。声明和默认行为见[报告页头](page-metadata/components/reportHeader.md#内置-pdf-下载628)，完整示例见[内置PDF下载兼容夹具](../packages/page/fixtures/compat/report-pdf-export.json)。

## Dashboard 期间筛选初始化

6.27 的 `timeRange.display="period"` 可用 `initialParam` 读取时间参数，同时显式声明 `initialMode` 为 year、quarter 或 month；参数必须正好覆盖一个对应自然期间。它与期间 default 互斥，运行中选择只写筛选状态。近一年独立按当前月之前十二个完整月份计算，不由绝对参数初始化，也不自动提取成固定参数。完整声明与示例见[筛选模块](page-metadata/filters.md#dashboard-期间选择627)。

时间选择器默认禁止未来时间；日期参数作为筛选初值时同样遵守运行时上限，非法初值拒绝初始化，不静默截断。查询窗口保持显式声明，当前年／季／月仍为完整自然期间。Dashboard 期间筛选声明 `default.finalizationName` 时，URL 的月模式输入须等定稿日期校验，晚于定稿月的值回到合法初值。见[默认时间上限](page-metadata/filters.md#时间选择的默认上限)。

图表高级 `props.echartsOption` 是不透明的 ECharts JSON，参数/筛选文本引用与 parts 组合不在其内部解析；详见[高级呈现扩展](page-metadata/chart-option.md)。

## URL 初始化 Tab

6.33 起，Tab 容器可通过 `props.initialTabUrlParam` 声明打开时读取的 URL 参数名，用目标 Tab id 决定初始页签。这是呈现输入，无需添加 `params.display` 声明；名称与本页页面参数和筛选器的 URL 名称互斥。来源页面可通过已有超链接的 `href` 或 `query` 传递该值。完整规则见 [Tab 容器](page-metadata/components/tabContainer.md#url-初始化页签633)，配置示例见[链接传参与目标页签](page-metadata/actions-and-navigation.md#链接传参与目标页签)。

同一张指标卡的不同导航条件可以对应不同目标页及其公开参数。已匹配的规则从当前筛选或页面参数读取值，再按该规则的 `href` 和 `query` 传递。见[指标值条件导航](page-metadata/actions-and-navigation.md#metric-conditional-navigation)。

「近一年」跟随目标页定稿月时，只绑定期间筛选的 `value`，URL 传入 `last12Months`。固定查询窗口使用显式起止值。

### IOC身份与独立详情月份（6.36）

IOC Header组件props.identity（旧文档为根iocHeader.identity）的title/code/description/tags/facts消费同一TextValue引用与一层parts；参数不反向读取筛选草稿。显式标题缺值显示“未命名”，可选身份项缺值整体省略，不生成当前刷新时间。详情用timePoint.initialParam取得单月初值，后续修改只改变FilterState；完整例见[详情单月](../packages/page/fixtures/compat/ioc-header-scenarios/ioc-header-detail-demo.json)，行为与限制由[页面模块](page-metadata/page.md#ioc-公共页头632)拥有。

业务筛选6.37的selection/options也约束initialParam物化值、URL和restore；参数仍只初始化，不随页内筛选回写。详见[业务筛选](page-metadata/filters.md#business-filters)。

6.38金额default、URL及恢复值使用基本单位；仅控件输入/预设按当前units.scale换算一次。控制币种是required单选封闭枚举，也可沿用dimension.initialParam，但numberRange没有新增initialParam。byFilter不新增页面参数类别。

6.39：模式范围不使用initialParam，导航使用目标筛选的完整mode/from/to。可信期间事实由displayInputs提供，URL/页面参数不能覆盖；availability.initial与default/initialParam互斥，合法筛选URL优先但仍受独立max校验。

## 6.40跨页输入

跨页值由显式query传给目标声明，参数只在打开时确定，目标筛选不回写来源。显式非法数字/布尔/重复单值显示输入错误，不回退default。强类型导航需要目标输入投影；季度/多月不截成单月。新窗口和刷新消费URL，不恢复来源阅读状态。场景见pages/README.md。

`strictURLInputs:true`由页面显式开启，兼容规范化升版本不自动开启。来源和目标可分别选择该策略；本批三个验收页均开启。受控编辑使用`set_url_input_validation`，enabled=false仅删除该标记。
### 层级筛选与展示条件（6.34）

层级维度筛选可只通过 `<filterId>.level` 恢复当前层级；没有附加取值时保留 `values: []`，不写空值查询谓词。`visibleWhen` 读取已提交的同一筛选状态；隐藏控件不会删除筛选值。示例 `/pages/page-visibility-region-linkage?organization.level=department` 和完整规则见 [条件显隐](page-metadata/conditions.md)。


IOC 最近月份使用 dimension 的 `selection:{mode:"multiple",required:true}`（6.46）和 `urlParams:{value:"months"}`；`?months=202610&months=202608` 保留两个离散值，不扩成连续范围。清空写入拒绝，缺值门禁；生产空选回退仍未裁决。参见 [IOC业务场景](page-metadata/filters.md#ioc-业务批量场景与必选多选646) 与 `packages/page/fixtures/compat/ioc-header-business/ioc-header-months.json`。


## 对象查询参数（6.55）

DQE object 查询复用分组参数及筛选初值；维度原位引用放在 `filter.fields[].value_list:{param:id}`，dim_name 必须与 field_name 一致。日期原位引用由同字段的两条条件成对声明 `{param:id,part:start|end,valueFormat:iso|compact|datetime}`；或使用 `target:time` 的显式字段/格式绑定（允许既有 window）。固定输入与页内筛选不共同控制同一目标。具体边界见[对象查询](page-metadata/queries-and-bindings.md#652-dqe-对象查询)。参数提取只自动识别无歧义的字符串等值对象条件；日期条件优先通过已声明的日期筛选绑定提取，原始任意比较式不猜测。

## IOC Region 默认 URL 输入

IOC Header 中的 Region 默认识别地区部 `region-dept` 与代表处 `rep-office`，无需页面配置 URL 映射，也不新增两个页面参数。值须匹配合法候选稳定值，可以是中文。同组按 URL 顺序取最后一项，例如 `?region-dept=中国地区部&rep-office=上海代表处` 选中代表处；反向顺序选择地区部。

任一标准参数出现时优先于旧 value/level 输入；都未传时沿用页面初值。树内改选后回写标准参数；最后空值和未知候选按既有严格 URL 模式及候选门禁处理。普通页面的同名 region 筛选不自动启用这些组织键。详细说明见[筛选声明](page-metadata/filters.md#region-level-url)，完整合成入口 `/pages/ioc-region-url-demo`。

旧链接只传 `region` 值时，运行时从各层完整授权候选中匹配稳定值。唯一命中后按该节点层级执行查询并规范化 URL，跨层同值需要显式指定层级，无匹配时提示候选校验失败。

6.81页头文字引用位于 `/sections/0/components/0/props/identity/...`，复用参数/筛选文字取值；组件显隐不改变页级参数和URL状态。旧根级路径继续兼容。

## 表头参数初值（6.85）

页面参数可由表头一次性消费，不必写入查询固定条件。声明 `params.query.dimensions:[{"id":"is-valid","dim_name":"是否有效意见","required":false}]`，在静态 main 字符串维度列写 `filterable:{"mode":"select","initialParam":"is-valid","allBehavior":"unrestricted"}`，并显式提供 enumValues“是/否”。无输入不限；保存 dim_value_list 可提供缺省；URL 重复键传多值。initialParam 与 defaultValues 互斥。allBehavior 缺省 values；unrestricted 全选省略该列条件，可包含原有 null/未知值。

声明参数不会自动给查询增加条件。参数实例打开时冻结，之后 TableSession 拥有选择，改选、清空、刷新数据、分页、Tab 和导出不重新读取 URL；页面重新打开才形成新实例。不得把同一输入再接隐藏页级筛选、固定参数绑定或 DQE 原位引用以永久控制同一查询目标。非法引用、类型、位置及字典值拒绝；显式非法输入不回退保存值。Node 的 execute(metadata) 使用已填参数，与浏览器共用初始化规则。完整限制见[Table 正文](page-metadata/components/table.md#table-header-params)，合成下钻从 `/pages/table-header-filter-param-source` 开始。
