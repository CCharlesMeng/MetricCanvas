# 页面参数与文本取值

当前创作使用分层参数：params.query 定义查询输入，params.display 定义呈现输入；无值模板与填值实例共用页面协议。作者版本与能力下限见[页面、版本与布局](page.md)，本模块维护参数和文本取值的字段语义，使用流程由仓库根目录 `PAGE-PARAMETERS.md` 维护。

旧数组参数：页面参数是一次初始化的不可变取值；筛选器是页内可变状态。标量参数保留string/number/boolean；6.2的dimension单值使用非空string，multiple:true使用非空、无重复string[]。URL多值用重复键，不拆逗号。标量/维度参数的非法URL输入回退唯一default；必需参数缺值不阻止页面呈现；仅依赖这些输入的查询及其组合、计算结果呈现空态，不发送请求。

文本取值引用为{param:id}，由声明取值并按可选format格式化；必需文本不能引用可能缺失的参数。initialParam只把实际参数用于筛选初值，不能与filter.default双默认；6.11起timePoint筛选器与层级维度筛选器同样可用，前者引用单点times参数，后者的初值落在defaultLevel那一层；paramBindings显式指定查询目标，后续筛选清空不会复活原值。受筛选控制的目标不同时写静态参数条件。

执行回执的appliedInputs/filterValues是初始化权威；浏览器不再次用URL或模板默认覆盖。服务权限优先级不由Schema证明。

<a id="url-缺参的页面呈现"></a>

## URL 缺参的页面呈现

统一运行时在页面文档合法时始终呈现页头、筛选、表头与静态内容。URL 缺少必需页面参数或参数显式无效时，依赖这些输入的页面数据源及其组合、结果绑定和计算消费者使用本次实例的空数据投影；不发送相关请求，不复用旧 initial，不把缺参解释为不限条件。无关数据源继续正常工作，翻页、排序、候选读取和完整导出共用该投影。重新加载并补齐合法输入后从原始声明恢复查询。无需新增页面字段或修改 required。

缺失的必需参数在动态文字中显示“—”，parts 的固定文字保留。原本可选且未传的参数仍按原规则移除整个文本属性，不改变其查询不限语义。占位文字只用于呈现，不写入查询、页面参数值或保存的页面文档。服务端 resolvePageParams 与执行准备入口继续拒绝必需输入不全的执行；可呈现不等于可执行。strictURLInputs 仍拒绝显式无效输入的取数和默认值回退，目标导航输入校验不改变。

合成入口 `/pages/missing-url-inputs`：无 entity 时相关表格为空且静态内容可见；带 `?entity=合成对象` 后按查询声明读取。该场景与业务页 `/pages/rep-business-result-account-detail` 覆盖缺参及补参；合成请求和浏览器空态不证明真实 DQE 已接通。

## Embed 的 URL 输入

Embed 的 `mount` 和完整 `update` 在省略 `initialSearch` 时自动读取当前 window 的 URL：合并 `location.search` 与 `#/...?...` / `#!/...?...` 路由查询串，同名键由 hash 路由整组覆盖，重复值保留；普通锚点不作为参数。显式 `initialSearch`（包括空串）优先且不再合并 URL，空串用于隔离集成应用 URL。只在挂载/更新时读取，不监听地址变化、不读取父窗口。初始化通过后自动清理未声明的 URL 参数；地址回写与 Angular 适配规则见[URL 参数清理](actions-and-navigation.md#url-参数清理与地址同步)。参数解析、必需/单值校验与执行回执输入的权威性沿现行规则；直接使用 RuntimeView 时仍由集成应用传入 initialSearch。合成入口 `/pages/embed-url-params?account-name=合成账号甲` 及 embed 的 `examples/url-params.html`，不访问真实账号或 DQE。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。

可选参数缺失时，文本引用所在属性整体移除，数组位置按已有解析规则移除；必填文本只能引用必需参数。每个声明参数必须有消费者，6.2的查询初始化/筛选初值绑定也计入消费，既有conformance规则标识名保持兼容。参数格式要与类型相容；导航的`source:param`也是显式读取途径。


## 确定性时间参数

本节描述兼容的旧数组 `type:"time"` 与 `paramBindings` 分支；当前分层参数的声明与原位引用见下文“分层参数与查询侧时间窗口”。两者共用窗口日历算术。

时间参数声明 `type: "time"`、`granularity: "month" | "date"`，值分别为真实日历的 YYYY-MM / YYYY-MM-DD（0001—9999年）。仅未提供URL键时使用default；显式非法、空串或重复时间键阻止初始化，不回退默认月份。时间文本引用可显示原值，6.15起可显式使用period格式，不接受数值格式。

查询通过 `paramBindings.<参数id> = {target:"time",window:...}` 引用必需时间参数。每个查询只有一个时间参数来源，不与时间filterBindings共同控制；query.body内必须保留filter.time，不能同时声明start/end。month参数要求period=month，date参数要求period=day；这只是第一版接入限制，不是把输入精度与指标统计周期等同。

窗口：`{kind:"period",unit:"day"|"month"|"year",offset?:整数}` 表示完整周期（offset缺省0）；`{kind:"lastN",unit:"day"|"month",n:正整数}` 表示含基准期的最近N期；6.4新增 `{kind:"monthToDate"}` / `{kind:"yearToDate"}` 表示自然月/年起点至基准期，不读取系统今天，无需unit。旧 `{kind:"toDate",unit:"month"|"year"}` 保持兼容。月参数不能推断某一天；lastN单位须与输入精度一致（month→month、date→day）。日期计算为确定性日历算术，不读取时钟，不受进程时区影响；起止包含。生成窗口越出0001—9999年时报错。

运行时仅改副本中的查询起止，保留period、is_aggregate及指标；无数据呈现空结果，不回退最新期。时间绑定查询不消费没有参数执行凭据的source.initial旧行；经过prepareExecution核验的执行回执仍是权威。累计、同比/环比、历史预测版本、结果按小时分组与物理分区路由不由此规则计算。

## 分层参数与查询侧时间窗口

params 增加对象分支，按消费位置分两层：params.query.{dimensions,times} 落进 DQE 请求体，params.display 只被文本取值与导航消费。三个数组均为可选非空数组，至少声明一个参数。dimensions 每项为 id、dim_name、可选 dim_value_list；times 每项为 id、granularity、可选且成对的 start/end；display 每项为 id、type 与可选 value。两层 ID 全局唯一，required 缺省 true，label 可选；新结构不接受 default。

维度统一非空去重字符串数组。时间精度 month/date，校验真实日历及起止顺序。一个 times 项就是一个包含区间，单点写成 start 与 end 相同；多个 times 是独立输入，查询显式按 ID 选择；period 与 is_aggregate 留在查询侧。未填值模板允许校验与保存，但必需输入不全不能执行。

原位引用限于 DQE filter.dims[].dim_value_list 的 {param:id} 和 filter.time 的 {period,is_aggregate?,param,window?}。时间引用不写 window 时原样取参数起止，写 window 时以参数值为基准点派生，此时被引用输入必须是单点——已填值的在声明期判，未填值模板留到取值代入时报。window 的取值与语义同上一节，单位须与输入精度相容。引用的参数必须声明在 params.query 下；引用不得与筛选/旧参数绑定双控、不得与查询体字面量起止并存、不得出现在其他请求位置。执行前在副本解析，带引用的查询不消费未经核验的 initial 旧行。

文本区间显示 start 至 end，相同起止显示一次，维度多值用顿号连接。URL 维度用重复键；时间是纯文本，单点写 2026-03，区间写 2026-01..2026-06，未传使用保存实际值，显式非法不回退。旧数组/default/time-window 保持兼容，规范化保存不把分层结构改写为数组。

审批人等仅供下钻的固定输入可直接声明为可选的 query.dimensions 参数，由适用查询的 paramBindings 指定目标。参数不等同于维度筛选器，不会请求候选值。记录模式组合源允许各成员独立消费参数；非记录模式仍要求全员消费同组参数。声明与运行边界见[记录模式](data-sources.md)，合成入口 `/pages/record-join-query-params?approver-name=合成审批人甲`。参数缺值时不增加条件；文本 parts 中的可选参数缺值会使整个标题属性省略。

## 筛选文本取值（6.15）

文本取值增加 `{filter: "筛选器id", format?: "格式预设"}` 分支，与 `{param: "参数id", format?: ...}` 互斥。这两个分支均为整值替换；6.23 可用下述 parts 分支显式组合片段，不接受模板表达式。筛选引用允许在所有既有文本取值位置声明，包括页头、副标题、内容分区标题、普通文本与嵌套组件；dataSources 内的请求体和业务数据不参与文本解析。

filter 读取当前已应用筛选状态，初次从 default/initialParam/URL 或执行回执初始化，随后随筛选变化更新；param 在打开时确定，页内筛选不能修改它。静态字面量不被筛选覆盖；控件位置和文本引用分别声明。未应用的输入草稿不改变期间。

统一格式 `period` 只用于 time/timeRange 参数和 timePoint/timeRange 筛选器：月份/日期单点原样显示，区间为“开始 至 结束”，两端相同只显示一个值，清空 period 筛选引用显示“全部期间”。其他筛选文本缺值显示“—”；维度多值以“、”连接，布尔为 true/false，数值范围可对两端应用既有数值格式，单端范围使用 ≥/≤。不提供 period-compact 或 rangeSeparator。

```json
"asOf": {
  "label": "报告期间",
  "value": { "filter": "report-period-filter", "format": "period" }
}
```

参数提取确认后，原子增加筛选器、查询绑定、页头位置以及显式期间引用；保留已有静态文字或已声明引用，只有对应日期字面量可以改为期间引用。导出捕获当前已解析的文字和筛选状态，在等待完整数据期间不会跟随后续筛选变化。

<a id="文本片段组合623"></a>

## 文本片段组合（6.23）

所有既有文本取值位置增加 `{parts: [...]}`，包括报告主标题、说明、期间、内容分区标题、普通文本与嵌套组件。parts 是 1—64 个片段的有序数组，每项仅允许字符串、`{param, format?}` 或 `{filter, format?}`；不允许嵌套组合、脚本、模板表达式或额外字段。各片段按原顺序连接，空格和标点由作者在字符串片段中明确写出；不增加隐式分隔符或时间格式。必需文本的最终字符串仍须非空。

```json
{"title":{"parts":[{"filter":"report-month","format":"period"}," 经营分析报告"]}}
```

参数片段只读取打开时实际值；筛选片段读取当前已应用状态，输入草稿不参与投影。日期继续使用 period：单点显示规范月份/日期，区间显示“开始 至 结束”，同起止折叠为单点，清空为“全部期间”。任一可选参数片段缺值时整个文本属性（或该数组项）移除，不能留下半句；因此必需标题不能依赖可选参数片段。引用存在性与格式相容性在连接前逐项校验，dataSources 内的请求体与业务数据不参与文本解析。

物化后组件只接收字符串；渲染期按整个文本位置重新投影组合，不重新初始化参数或查询。导出捕获已解析文字，准备期间的后续筛选不会改变本次导出标题。保存与规范化保留 parts 声明。存量字符串与整值引用继续按原语义读取，parts 能力下限为6.23。

时间选择统一使用验收页面 `report-date-filter-example`：单月与范围文字联动分区覆盖月份主标题、独立范围、同起止、清空、多筛选组合和参数文字；范围明细分区保留 DQE 仿真查询联动，禁止未来时间分区覆盖月份／日期边界。文字和受限时间控件不驱动明细查询。日期型、非法输入、可选参数、版本和导出捕获另由行为测试覆盖；仿真不代表真实 DQE 集成。

6.35新增的就地条件与层级状态语义见[条件显隐与动作资格](conditions.md)，旧页面原有行为保持。

## 表头参数消费者（6.85）

表头 select 叶子列的 initialParam 引用 params.query.dimensions 字符串维度参数，作为实例初值，与 defaultValues 互斥；不要求固定 paramBindings，不得重复永久控制目标。参数保存值提供缺省，URL 重复键提供多值；缺席可选参数不限，非法值拒绝。初值只在新实例消费，TableSession 拥有之后的已提交选择，清空、分页、刷新、Tab、恢复空视图与导出不补回 URL。allBehavior 的全选规则、静态 main 范围和查询限制见[Table 正文](components/table.md#table-header-params)。


页面协议 6.142。结构真源为本册[schema.json](schema.json)，SHA256 `bcc2ecce60d25c5745cdc50babd2472597eed15ad873c3b70c8e928a6d620d05`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565"></a>

### `@nonEmptyTextValue`

Schema位置：`#/definitions/nonEmptyTextValue`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c75652f616e794f662f30"></a>

### `@nonEmptyTextValue · anyOf[0]`

Schema位置：`#/definitions/nonEmptyTextValue/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c75652f616e794f662f31"></a>

### `@nonEmptyTextValue · anyOf[1]`

Schema位置：`#/definitions/nonEmptyTextValue/anyOf/1`。目标：[#/definitions/textValueReference](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c75655265666572656e6365)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValueReference | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c75655265666572656e6365"></a>

### `@textValueReference`

Schema位置：`#/definitions/textValueReference`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["param"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 对一个页面参数的整值引用；不是模板插值，不参与拼接 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c75655265666572656e63652f70726f706572746965732f706172616d"></a>

### `@textValueReference.param`

Schema位置：`#/definitions/textValueReference/properties/param`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 已声明页面参数id，整值替换，不插值拼接。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c75655265666572656e63652f70726f706572746965732f666f726d6174"></a>

### `@textValueReference.format`

Schema位置：`#/definitions/textValueReference/properties/format`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["text","number","number-0","number-1","number-signed","number-1-signed","number-2-signed","number-3-signed","number-4-signed","number-5-signed","number-grouped-signed","number-2","number-3","number-4","number-5","number-grouped","number-ungrouped","number-0-ungrouped","number-1-ungrouped","number-2-ungrouped","number-3-ungrouped","number-4-ungrouped","number-5-ungrouped","number-ungrouped-signed","number-1-ungrouped-signed","number-2-ungrouped-signed","number-3-ungrouped-signed","number-4-ungrouped-signed","number-5-ungrouped-signed","compact-wan-0","compact-wan-1","compact-million-0","compact-million-1","compact-million-2","compact-yi-1","cny-adaptive","usd-adaptive","cny-adaptive-trimmed","cny-adaptive-trimmed-no-yuan","usd-adaptive-km","count-adaptive","resource-adaptive","bytes-adaptive","minutes-adaptive","messages-adaptive","billing-hours","percent-adaptive","percent-adaptive-signed","percent-0","percent-1","percent-2","percent-raw","points-1-signed","yoy-p-signed","percent-2-signed","date","date-month-day","period"] | Schema未设默认；装配/运行时默认见语义说明 | 引用处的展示格式；复用组件字段绑定的同一套封闭闭集 |

| 允许值 | 解释与适用条件 |
|---|---|
| "text" | 普通文本格式，不能执行HTML。 |
| "number" | 数值标量或原数值格式，按所在字段解释。 |
| "number-0" | 6.113新增：四舍五入为默认千分位整数，半值远离零，舍入零为0，不缩放，不改变原值。 |
| "number-1" | 保留1位小数。 |
| "number-signed" | 保留普通数值精度，正数加正号，负数保留负号，零无符号；6.17新增。 |
| "number-1-signed" | 保留一位小数，舍入后零无符号；表格正负颜色与指标卡变化箭头按展示方向判断；6.17新增。 |
| "number-2-signed" | 保留两位小数，正数加正号，舍入后零无符号；方向与展示精度一致；6.18新增。 |
| "number-3-signed" | 最多保留3位小数并去尾零，正数加+、舍入零无符号，颜色及箭头按展示方向；6.107新增。 |
| "number-4-signed" | 最多保留4位小数并去尾零，正数加+、舍入零无符号，颜色及箭头按展示方向；6.107新增。 |
| "number-5-signed" | 最多保留5位小数并去尾零，正数加+、舍入零无符号，颜色及箭头按展示方向；6.107新增。 |
| "number-grouped-signed" | 沿用number-grouped千分位与默认小数精度，正数加正号，舍入后零无符号；6.18新增。 |
| "number-2" | 保留2位小数。 |
| "number-3" | 最多保留3位小数并去尾零，默认千分位；6.107新增。 |
| "number-4" | 最多保留4位小数并去尾零，默认千分位；6.107新增。 |
| "number-5" | 最多保留5位小数并去尾零，默认千分位；6.107新增。 |
| "number-grouped" | 千分位数值展示。 |
| "number-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-0-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-1-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-2-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-3-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-4-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-5-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-1-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-2-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-3-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-4-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-5-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "compact-wan-0" | 按万缩放，0位小数。 |
| "compact-wan-1" | 按万缩放，1位小数。 |
| "compact-million-0" | 按百万缩放，0位小数，附加百万后缀。 |
| "compact-million-1" | 按百万缩放，1位小数，附加百万后缀。 |
| "compact-million-2" | 按百万缩放，2位小数，附加百万后缀。 |
| "compact-yi-1" | 按亿缩放，1位小数。 |
| "cny-adaptive" | 按金额量级使用元/万/亿自适应展示。 |
| "usd-adaptive" | 美元按原始绝对值切换美元/K/M，小额取整，1万至100万按K最多1位小数，100万至1亿按K取整，1亿起按M取整。 |
| "cny-adaptive-trimmed" | 6.88：人民币元/万/亿去尾零；原始绝对值选档、对称舍入，小额带元。 |
| "cny-adaptive-trimmed-no-yuan" | 6.88：人民币去尾零，小额不带元，其余与 cny-adaptive-trimmed 一致。 |
| "usd-adaptive-km" | 6.88：美元按原始绝对值分 $/K/M，去尾零、千分位及对称舍入。 |
| "count-adaptive" | 人数等计数按万缩放：小于1万取整，1万至10万最多1位小数，10万起取整；保留声明单位。 |
| "resource-adaptive" | 资源量按原单位、万、亿选档，缩放后最多2位小数；同为TB时可显式区别于存储容量。 |
| "bytes-adaptive" | 从声明的Bytes/KB至YB或bit单位按1024换算，保留bit/byte及每秒维度；最多2位小数。 |
| "minutes-adaptive" | 分钟按分钟、千分钟、万分钟选档，缩放后最多2位小数。 |
| "messages-adaptive" | 条数小于1万取整，1万起按万条显示且最多2位小数。 |
| "billing-hours" | 原始秒数除以3600显示小时，四舍五入至最多2位小数，不改写原值。 |
| "percent-adaptive" | 百分数刻度按量级选精度，保留微小非零值。原始绝对值严格超过500时，正值显示>500%，负值显示<-500%。 |
| "percent-adaptive-signed" | 自适应百分比在阈值内的正值带+、负值带-、零无符号。超限文案沿用同一规则。 |
| "percent-0" | 原数值加百分号，0位小数。 |
| "percent-1" | 原数值加百分号，1位小数。 |
| "percent-2" | 原数值加百分号，2位小数。 |
| "percent-raw" | 个性化百分比在±500%以内保留原值精度并附加百分号，不乘100、不按量级舍入；用于SLO/SLA与微小比率。 |
| "points-1-signed" | 百分点原值大于500显示>500P，小于-500显示<-500P；阈值内保留一位小数和符号，追加P，不乘100。 |
| "yoy-p-signed" | 同比原值大于5显示>500P，小于-5显示<-500P；阈值内先舍入至两位小数，再乘100显示整数P。正值带+，舍入零中性；6.87新增。 |
| "percent-2-signed" | 原数值百分比，2位小数并显示正负号。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |
| "date-month-day" | 只展示月日的日期格式。 |
| "period" | 日期单点原值显示，范围“开始 至 结束”；同端点折叠，空筛选为全部期间。 |

<a id="schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c75652f616e794f662f32"></a>

### `@nonEmptyTextValue · anyOf[2]`

Schema位置：`#/definitions/nonEmptyTextValue/anyOf/2`。目标：[#/definitions/filterTextValueReference](params-and-text-values.md#schema-232f646566696e6974696f6e732f66696c7465725465787456616c75655265666572656e6365)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/filterTextValueReference | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f66696c7465725465787456616c75655265666572656e6365"></a>

### `@filterTextValueReference`

Schema位置：`#/definitions/filterTextValueReference`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["filter"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 对当前已应用筛选值的整值引用；不是参数初值或模板插值 |

<a id="schema-232f646566696e6974696f6e732f66696c7465725465787456616c75655265666572656e63652f70726f706572746965732f66696c746572"></a>

### `@filterTextValueReference.filter`

Schema位置：`#/definitions/filterTextValueReference/properties/filter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 已声明的页面筛选器 id；读取当前已应用状态，不读取参数初值。 |

<a id="schema-232f646566696e6974696f6e732f66696c7465725465787456616c75655265666572656e63652f70726f706572746965732f666f726d6174"></a>

### `@filterTextValueReference.format`

Schema位置：`#/definitions/filterTextValueReference/properties/format`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["text","number","number-0","number-1","number-signed","number-1-signed","number-2-signed","number-3-signed","number-4-signed","number-5-signed","number-grouped-signed","number-2","number-3","number-4","number-5","number-grouped","number-ungrouped","number-0-ungrouped","number-1-ungrouped","number-2-ungrouped","number-3-ungrouped","number-4-ungrouped","number-5-ungrouped","number-ungrouped-signed","number-1-ungrouped-signed","number-2-ungrouped-signed","number-3-ungrouped-signed","number-4-ungrouped-signed","number-5-ungrouped-signed","compact-wan-0","compact-wan-1","compact-million-0","compact-million-1","compact-million-2","compact-yi-1","cny-adaptive","usd-adaptive","cny-adaptive-trimmed","cny-adaptive-trimmed-no-yuan","usd-adaptive-km","count-adaptive","resource-adaptive","bytes-adaptive","minutes-adaptive","messages-adaptive","billing-hours","percent-adaptive","percent-adaptive-signed","percent-0","percent-1","percent-2","percent-raw","points-1-signed","yoy-p-signed","percent-2-signed","date","date-month-day","period"] | Schema未设默认；装配/运行时默认见语义说明 | 显示格式，不修改原始数据。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "text" | 普通文本格式，不能执行HTML。 |
| "number" | 数值标量或原数值格式，按所在字段解释。 |
| "number-0" | 6.113新增：四舍五入为默认千分位整数，半值远离零，舍入零为0，不缩放，不改变原值。 |
| "number-1" | 保留1位小数。 |
| "number-signed" | 保留普通数值精度，正数加正号，负数保留负号，零无符号；6.17新增。 |
| "number-1-signed" | 保留一位小数，舍入后零无符号；表格正负颜色与指标卡变化箭头按展示方向判断；6.17新增。 |
| "number-2-signed" | 保留两位小数，正数加正号，舍入后零无符号；方向与展示精度一致；6.18新增。 |
| "number-3-signed" | 最多保留3位小数并去尾零，正数加+、舍入零无符号，颜色及箭头按展示方向；6.107新增。 |
| "number-4-signed" | 最多保留4位小数并去尾零，正数加+、舍入零无符号，颜色及箭头按展示方向；6.107新增。 |
| "number-5-signed" | 最多保留5位小数并去尾零，正数加+、舍入零无符号，颜色及箭头按展示方向；6.107新增。 |
| "number-grouped-signed" | 沿用number-grouped千分位与默认小数精度，正数加正号，舍入后零无符号；6.18新增。 |
| "number-2" | 保留2位小数。 |
| "number-3" | 最多保留3位小数并去尾零，默认千分位；6.107新增。 |
| "number-4" | 最多保留4位小数并去尾零，默认千分位；6.107新增。 |
| "number-5" | 最多保留5位小数并去尾零，默认千分位；6.107新增。 |
| "number-grouped" | 千分位数值展示。 |
| "number-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-0-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-1-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-2-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-3-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-4-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-5-ungrouped" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-1-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-2-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-3-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-4-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "number-5-ungrouped-signed" | 6.123新增：显式不加千分位，保留同名 number 的精度、去尾零与符号规则。 |
| "compact-wan-0" | 按万缩放，0位小数。 |
| "compact-wan-1" | 按万缩放，1位小数。 |
| "compact-million-0" | 按百万缩放，0位小数，附加百万后缀。 |
| "compact-million-1" | 按百万缩放，1位小数，附加百万后缀。 |
| "compact-million-2" | 按百万缩放，2位小数，附加百万后缀。 |
| "compact-yi-1" | 按亿缩放，1位小数。 |
| "cny-adaptive" | 按金额量级使用元/万/亿自适应展示。 |
| "usd-adaptive" | 美元按原始绝对值切换美元/K/M，小额取整，1万至100万按K最多1位小数，100万至1亿按K取整，1亿起按M取整。 |
| "cny-adaptive-trimmed" | 6.88：人民币元/万/亿去尾零；原始绝对值选档、对称舍入，小额带元。 |
| "cny-adaptive-trimmed-no-yuan" | 6.88：人民币去尾零，小额不带元，其余与 cny-adaptive-trimmed 一致。 |
| "usd-adaptive-km" | 6.88：美元按原始绝对值分 $/K/M，去尾零、千分位及对称舍入。 |
| "count-adaptive" | 人数等计数按万缩放：小于1万取整，1万至10万最多1位小数，10万起取整；保留声明单位。 |
| "resource-adaptive" | 资源量按原单位、万、亿选档，缩放后最多2位小数；同为TB时可显式区别于存储容量。 |
| "bytes-adaptive" | 从声明的Bytes/KB至YB或bit单位按1024换算，保留bit/byte及每秒维度；最多2位小数。 |
| "minutes-adaptive" | 分钟按分钟、千分钟、万分钟选档，缩放后最多2位小数。 |
| "messages-adaptive" | 条数小于1万取整，1万起按万条显示且最多2位小数。 |
| "billing-hours" | 原始秒数除以3600显示小时，四舍五入至最多2位小数，不改写原值。 |
| "percent-adaptive" | 百分数刻度按量级选精度，保留微小非零值。原始绝对值严格超过500时，正值显示>500%，负值显示<-500%。 |
| "percent-adaptive-signed" | 自适应百分比在阈值内的正值带+、负值带-、零无符号。超限文案沿用同一规则。 |
| "percent-0" | 原数值加百分号，0位小数。 |
| "percent-1" | 原数值加百分号，1位小数。 |
| "percent-2" | 原数值加百分号，2位小数。 |
| "percent-raw" | 个性化百分比在±500%以内保留原值精度并附加百分号，不乘100、不按量级舍入；用于SLO/SLA与微小比率。 |
| "points-1-signed" | 百分点原值大于500显示>500P，小于-500显示<-500P；阈值内保留一位小数和符号，追加P，不乘100。 |
| "yoy-p-signed" | 同比原值大于5显示>500P，小于-5显示<-500P；阈值内先舍入至两位小数，再乘100显示整数P。正值带+，舍入零中性；6.87新增。 |
| "percent-2-signed" | 原数值百分比，2位小数并显示正负号。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |
| "date-month-day" | 只展示月日的日期格式。 |
| "period" | 日期单点原值显示，范围“开始 至 结束”；同端点折叠，空筛选为全部期间。 |

<a id="schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c75652f616e794f662f33"></a>

### `@nonEmptyTextValue · anyOf[3]`

Schema位置：`#/definitions/nonEmptyTextValue/anyOf/3`。目标：[#/definitions/textValueComposition](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValueComposition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e"></a>

### `@textValueComposition`

Schema位置：`#/definitions/textValueComposition`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["parts"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 显式文本片段组合；物化后组件只接收字符串 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e2f70726f706572746965732f7061727473"></a>

### `@textValueComposition.parts`

Schema位置：`#/definitions/textValueComposition/properties/parts`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; maxItems=64 | Schema未设默认；装配/运行时默认见语义说明 | 按顺序连接的1—64个字面量、参数或筛选引用；不嵌套，不自动添加分隔符 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e2f70726f706572746965732f70617274732f6974656d73"></a>

### `@textValueComposition.parts[]`

Schema位置：`#/definitions/textValueComposition/properties/parts/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e2f70726f706572746965732f70617274732f6974656d732f616e794f662f30"></a>

### `@textValueComposition.parts[] · anyOf[0]`

Schema位置：`#/definitions/textValueComposition/properties/parts/items/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e2f70726f706572746965732f70617274732f6974656d732f616e794f662f31"></a>

### `@textValueComposition.parts[] · anyOf[1]`

Schema位置：`#/definitions/textValueComposition/properties/parts/items/anyOf/1`。目标：[#/definitions/textValueReference](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c75655265666572656e6365)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValueReference | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e2f70726f706572746965732f70617274732f6974656d732f616e794f662f32"></a>

### `@textValueComposition.parts[] · anyOf[2]`

Schema位置：`#/definitions/textValueComposition/properties/parts/items/anyOf/2`。目标：[#/definitions/filterTextValueReference](params-and-text-values.md#schema-232f646566696e6974696f6e732f66696c7465725465787456616c75655265666572656e6365)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/filterTextValueReference | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d"></a>

### `@pageParam`

Schema位置：`#/definitions/pageParam`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 页面参数：一次初始化确定的具名输入；查询参数与呈现参数按消费位置分层声明 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f30"></a>

### `@pageParam · anyOf[0]`

Schema位置：`#/definitions/pageParam/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f6964"></a>

### `@pageParam · anyOf[0].id`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f74797065"></a>

### `@pageParam · anyOf[0].type`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["string","number","boolean"] | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "string" | 字符串标量。 |
| "number" | 数值标量或原数值格式，按所在字段解释。 |
| "boolean" | 布尔值；false是显式取值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f7265717569726564"></a>

### `@pageParam · anyOf[0].required`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f6c6162656c"></a>

### `@pageParam · anyOf[0].label`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f64656661756c74"></a>

### `@pageParam · anyOf[0].default`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f64656661756c742f616e794f662f30"></a>

### `@pageParam · anyOf[0].default · anyOf[0]`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/default/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f64656661756c742f616e794f662f31"></a>

### `@pageParam · anyOf[0].default · anyOf[1]`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/default/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f64656661756c742f616e794f662f32"></a>

### `@pageParam · anyOf[0].default · anyOf[2]`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/default/anyOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f76616c7565"></a>

### `@pageParam · anyOf[0].value`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f76616c75652f616e794f662f30"></a>

### `@pageParam · anyOf[0].value · anyOf[0]`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/value/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f76616c75652f616e794f662f31"></a>

### `@pageParam · anyOf[0].value · anyOf[1]`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/value/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f302f70726f706572746965732f76616c75652f616e794f662f32"></a>

### `@pageParam · anyOf[0].value · anyOf[2]`

Schema位置：`#/definitions/pageParam/anyOf/0/properties/value/anyOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f31"></a>

### `@pageParam · anyOf[1]`

Schema位置：`#/definitions/pageParam/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f6964"></a>

### `@pageParam · anyOf[1].id`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f74797065"></a>

### `@pageParam · anyOf[1].type`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="dimension" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "dimension" | 分类维度或维度目标；不是数值度量。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f7265717569726564"></a>

### `@pageParam · anyOf[1].required`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f6c6162656c"></a>

### `@pageParam · anyOf[1].label`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f6d756c7469706c65"></a>

### `@pageParam · anyOf[1].multiple`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/multiple`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 维度参数多值开关，缺省单值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f64656661756c74"></a>

### `@pageParam · anyOf[1].default`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f64656661756c742f616e794f662f30"></a>

### `@pageParam · anyOf[1].default · anyOf[0]`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/default/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f64656661756c742f616e794f662f31"></a>

### `@pageParam · anyOf[1].default · anyOf[1]`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/default/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 独立分支（不合并required） | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f64656661756c742f616e794f662f312f6974656d73"></a>

### `@pageParam · anyOf[1].default · anyOf[1][]`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/default/anyOf/1/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f76616c7565"></a>

### `@pageParam · anyOf[1].value`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f76616c75652f616e794f662f30"></a>

### `@pageParam · anyOf[1].value · anyOf[0]`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/value/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f76616c75652f616e794f662f31"></a>

### `@pageParam · anyOf[1].value · anyOf[1]`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/value/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 独立分支（不合并required） | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f312f70726f706572746965732f76616c75652f616e794f662f312f6974656d73"></a>

### `@pageParam · anyOf[1].value · anyOf[1][]`

Schema位置：`#/definitions/pageParam/anyOf/1/properties/value/anyOf/1/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f32"></a>

### `@pageParam · anyOf[2]`

Schema位置：`#/definitions/pageParam/anyOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type","granularity"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f322f70726f706572746965732f6964"></a>

### `@pageParam · anyOf[2].id`

Schema位置：`#/definitions/pageParam/anyOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f322f70726f706572746965732f74797065"></a>

### `@pageParam · anyOf[2].type`

Schema位置：`#/definitions/pageParam/anyOf/2/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="time" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "time" | 用于选择@pageParam · anyOf[2].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f322f70726f706572746965732f6772616e756c6172697479"></a>

### `@pageParam · anyOf[2].granularity`

Schema位置：`#/definitions/pageParam/anyOf/2/properties/granularity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["month","date"] | Schema未设默认；装配/运行时默认见语义说明 | 时间值的粒度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f322f70726f706572746965732f7265717569726564"></a>

### `@pageParam · anyOf[2].required`

Schema位置：`#/definitions/pageParam/anyOf/2/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f322f70726f706572746965732f6c6162656c"></a>

### `@pageParam · anyOf[2].label`

Schema位置：`#/definitions/pageParam/anyOf/2/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f322f70726f706572746965732f64656661756c74"></a>

### `@pageParam · anyOf[2].default`

Schema位置：`#/definitions/pageParam/anyOf/2/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f322f70726f706572746965732f76616c7565"></a>

### `@pageParam · anyOf[2].value`

Schema位置：`#/definitions/pageParam/anyOf/2/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f33"></a>

### `@pageParam · anyOf[3]`

Schema位置：`#/definitions/pageParam/anyOf/3`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type","granularity"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f6964"></a>

### `@pageParam · anyOf[3].id`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f74797065"></a>

### `@pageParam · anyOf[3].type`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="timeRange" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "timeRange" | 用于选择@pageParam · anyOf[3].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f6772616e756c6172697479"></a>

### `@pageParam · anyOf[3].granularity`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/granularity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["month","date"] | Schema未设默认；装配/运行时默认见语义说明 | 时间值的粒度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f7265717569726564"></a>

### `@pageParam · anyOf[3].required`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f6c6162656c"></a>

### `@pageParam · anyOf[3].label`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f76616c7565"></a>

### `@pageParam · anyOf[3].value`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["start","end","granularity"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f76616c75652f70726f706572746965732f7374617274"></a>

### `@pageParam · anyOf[3].value.start`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/value/properties/start`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | timeRange 参数的包含起点；与 end 一起表达一次页面实例的明确时间区间。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f76616c75652f70726f706572746965732f656e64"></a>

### `@pageParam · anyOf[3].value.end`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/value/properties/end`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | timeRange 参数的包含终点；必须与 start 使用相同粒度且不早于起点。 |

<a id="schema-232f646566696e6974696f6e732f70616765506172616d2f616e794f662f332f70726f706572746965732f76616c75652f70726f706572746965732f6772616e756c6172697479"></a>

### `@pageParam · anyOf[3].value.granularity`

Schema位置：`#/definitions/pageParam/anyOf/3/properties/value/properties/granularity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["month","date"] | Schema未设默认；装配/运行时默认见语义说明 | 时间值的粒度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d73"></a>

### `@groupedPageParams`

Schema位置：`#/definitions/groupedPageParams`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 按用途分层的页面输入：params.query 落进查询，params.display 只供呈现；两层共享唯一参数 ID 空间。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f7175657279"></a>

### `@groupedPageParams.query`

Schema位置：`#/definitions/groupedPageParams/properties/query`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 落进查询请求的输入层：只有这一层下的参数可被查询体原位引用。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e73"></a>

### `@groupedPageParams.query.dimensions`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 维度输入数组，每项由唯一参数 ID 引用，dim_name 必须与被引用查询条件一致。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e732f6974656d73"></a>

### `@groupedPageParams.query.dimensions[]`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","dim_name"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e732f6974656d732f70726f706572746965732f6964"></a>

### `@groupedPageParams.query.dimensions[].id`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e732f6974656d732f70726f706572746965732f64696d5f6e616d65"></a>

### `@groupedPageParams.query.dimensions[].dim_name`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions/items/properties/dim_name`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 参数对应的业务维度字段；查询目标须与之相同。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e732f6974656d732f70726f706572746965732f64696d5f76616c75655f6c697374"></a>

### `@groupedPageParams.query.dimensions[].dim_value_list`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions/items/properties/dim_value_list`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 本次页面实例的非空、无重复维度值列表；模板可省略。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e732f6974656d732f70726f706572746965732f64696d5f76616c75655f6c6973742f6974656d73"></a>

### `@groupedPageParams.query.dimensions[].dim_value_list[]`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions/items/properties/dim_value_list/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e732f6974656d732f70726f706572746965732f7265717569726564"></a>

### `@groupedPageParams.query.dimensions[].required`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions/items/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f64696d656e73696f6e732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@groupedPageParams.query.dimensions[].label`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/dimensions/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d6573"></a>

### `@groupedPageParams.query.times`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 时间输入数组，每项是一个包含区间；单点写成 start 与 end 相同。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d65732f6974656d73"></a>

### `@groupedPageParams.query.times[]`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","granularity"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d65732f6974656d732f70726f706572746965732f6964"></a>

### `@groupedPageParams.query.times[].id`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d65732f6974656d732f70726f706572746965732f6772616e756c6172697479"></a>

### `@groupedPageParams.query.times[].granularity`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times/items/properties/granularity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["month","date"] | Schema未设默认；装配/运行时默认见语义说明 | 时间值的粒度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d65732f6974656d732f70726f706572746965732f7374617274"></a>

### `@groupedPageParams.query.times[].start`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times/items/properties/start`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 包含的区间起点，与 end 同时填写或省略。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d65732f6974656d732f70726f706572746965732f656e64"></a>

### `@groupedPageParams.query.times[].end`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times/items/properties/end`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 包含的区间终点，不早于 start。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d65732f6974656d732f70726f706572746965732f7265717569726564"></a>

### `@groupedPageParams.query.times[].required`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times/items/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f71756572792f70726f706572746965732f74696d65732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@groupedPageParams.query.times[].label`

Schema位置：`#/definitions/groupedPageParams/properties/query/properties/times/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c6179"></a>

### `@groupedPageParams.display`

Schema位置：`#/definitions/groupedPageParams/properties/display`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 只供呈现的输入层：被文本取值和导航消费，不能进入查询；实际取值用 value 保存。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d73"></a>

### `@groupedPageParams.display[]`

Schema位置：`#/definitions/groupedPageParams/properties/display/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f6964"></a>

### `@groupedPageParams.display[].id`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f74797065"></a>

### `@groupedPageParams.display[].type`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["string","number","boolean"] | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "string" | 字符串标量。 |
| "number" | 数值标量或原数值格式，按所在字段解释。 |
| "boolean" | 布尔值；false是显式取值。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f76616c7565"></a>

### `@groupedPageParams.display[].value`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f76616c75652f616e794f662f30"></a>

### `@groupedPageParams.display[].value · anyOf[0]`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/value/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f76616c75652f616e794f662f31"></a>

### `@groupedPageParams.display[].value · anyOf[1]`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/value/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f76616c75652f616e794f662f32"></a>

### `@groupedPageParams.display[].value · anyOf[2]`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/value/anyOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f7265717569726564"></a>

### `@groupedPageParams.display[].required`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d732f70726f706572746965732f646973706c61792f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@groupedPageParams.display[].label`

Schema位置：`#/definitions/groupedPageParams/properties/display/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f77"></a>

### `@timeWindow`

Schema位置：`#/definitions/timeWindow`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f30"></a>

### `@timeWindow · oneOf[0]`

Schema位置：`#/definitions/timeWindow/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind","unit"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f302f70726f706572746965732f6b696e64"></a>

### `@timeWindow · oneOf[0].kind`

Schema位置：`#/definitions/timeWindow/oneOf/0/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="period" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "period" | 时间窗口：基准所在完整周期；offset按指定unit移动周期。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f302f70726f706572746965732f756e6974"></a>

### `@timeWindow · oneOf[0].unit`

Schema位置：`#/definitions/timeWindow/oneOf/0/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["day","month","year"] | Schema未设默认；装配/运行时默认见语义说明 | 展示单位，不自动改变数值刻度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "day" | YYYY-MM-DD日范围及匹配静态day查询。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "year" | 年粒度。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f302f70726f706572746965732f6f6666736574"></a>

### `@timeWindow · oneOf[0].offset`

Schema位置：`#/definitions/timeWindow/oneOf/0/properties/offset`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "integer" | 本分支可选 | minimum=-9007199254740991; maximum=9007199254740991 | Schema未设默认；装配/运行时默认见语义说明 | 完整周期偏移量，按window.unit计数；缺省0，负数表示以前的周期。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f31"></a>

### `@timeWindow · oneOf[1]`

Schema位置：`#/definitions/timeWindow/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind","unit","n"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f312f70726f706572746965732f6b696e64"></a>

### `@timeWindow · oneOf[1].kind`

Schema位置：`#/definitions/timeWindow/oneOf/1/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="lastN" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "lastN" | 含基准期的最近N期；时间参数窗口按自身日期/月精度计数。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f312f70726f706572746965732f756e6974"></a>

### `@timeWindow · oneOf[1].unit`

Schema位置：`#/definitions/timeWindow/oneOf/1/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["day","month"] | Schema未设默认；装配/运行时默认见语义说明 | 展示单位，不自动改变数值刻度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "day" | YYYY-MM-DD日范围及匹配静态day查询。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f312f70726f706572746965732f6e"></a>

### `@timeWindow · oneOf[1].n`

Schema位置：`#/definitions/timeWindow/oneOf/1/properties/n`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "integer" | 本分支必填 | minimum=1; maximum=9007199254740991 | Schema未设默认；装配/运行时默认见语义说明 | 相对时间的周期数量。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f32"></a>

### `@timeWindow · oneOf[2]`

Schema位置：`#/definitions/timeWindow/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f322f70726f706572746965732f6b696e64"></a>

### `@timeWindow · oneOf[2].kind`

Schema位置：`#/definitions/timeWindow/oneOf/2/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="yearToDate" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "yearToDate" | 自然年起点至绑定参数的报告基准期，不读取系统今天（6.4）。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f33"></a>

### `@timeWindow · oneOf[3]`

Schema位置：`#/definitions/timeWindow/oneOf/3`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f332f70726f706572746965732f6b696e64"></a>

### `@timeWindow · oneOf[3].kind`

Schema位置：`#/definitions/timeWindow/oneOf/3/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="monthToDate" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "monthToDate" | 自然月起点至绑定参数的报告基准期，不读取系统今天（6.4）。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f34"></a>

### `@timeWindow · oneOf[4]`

Schema位置：`#/definitions/timeWindow/oneOf/4`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind","unit"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f342f70726f706572746965732f6b696e64"></a>

### `@timeWindow · oneOf[4].kind`

Schema位置：`#/definitions/timeWindow/oneOf/4/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="toDate" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "toDate" | 兼容6.3的旧写法，新文档优先使用yearToDate或monthToDate。 |

<a id="schema-232f646566696e6974696f6e732f74696d6557696e646f772f6f6e654f662f342f70726f706572746965732f756e6974"></a>

### `@timeWindow · oneOf[4].unit`

Schema位置：`#/definitions/timeWindow/oneOf/4/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["month","year"] | Schema未设默认；装配/运行时默认见语义说明 | 展示单位，不自动改变数值刻度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "year" | 年粒度。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c7565"></a>

### `@textValue`

Schema位置：`#/definitions/textValue`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c75652f616e794f662f30"></a>

### `@textValue · anyOf[0]`

Schema位置：`#/definitions/textValue/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c75652f616e794f662f31"></a>

### `@textValue · anyOf[1]`

Schema位置：`#/definitions/textValue/anyOf/1`。目标：[#/definitions/textValueReference](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c75655265666572656e6365)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValueReference | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c75652f616e794f662f32"></a>

### `@textValue · anyOf[2]`

Schema位置：`#/definitions/textValue/anyOf/2`。目标：[#/definitions/filterTextValueReference](params-and-text-values.md#schema-232f646566696e6974696f6e732f66696c7465725465787456616c75655265666572656e6365)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/filterTextValueReference | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7465787456616c75652f616e794f662f33"></a>

### `@textValue · anyOf[3]`

Schema位置：`#/definitions/textValue/anyOf/3`。目标：[#/definitions/textValueComposition](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565436f6d706f736974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValueComposition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

## 语义规则与反例（生成）

- `page-param-id-unique`：页面参数 id 唯一。反例：[duplicate-page-param-id](errors/duplicate-page-param-id.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `page-param-not-filter-name`：页面参数不得与筛选器同名。反例：[page-param-named-like-filter](errors/page-param-named-like-filter.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `page-param-default-type`：页面参数默认值符合声明类型。反例：[page-param-default-type-mismatch](errors/page-param-default-type-mismatch.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `text-value-param-declared`：文本取值只能引用已声明的页面参数。反例：[text-value-unknown-param](errors/text-value-unknown-param.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `text-value-format-compatible`：文本取值引用的展示格式与参数类型相容。反例：[text-value-format-mismatch](errors/text-value-format-mismatch.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `page-param-consumed`：每个页面参数至少被一处文本取值消费。反例：[page-param-unconsumed](errors/page-param-unconsumed.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `optional-param-not-in-required-text`：必填文本属性只能引用必需参数。反例：[required-title-references-optional-param](errors/required-title-references-optional-param.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-text-declared`：筛选文本必须引用已声明筛选器。反例：[filter-text-unknown](errors/filter-text-unknown.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-text-format-compatible`：period 只接受时间输入，禁止数值日期格式混用。反例：[filter-text-format-mismatch](errors/filter-text-format-mismatch.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-text-capability`：筛选文本引用与 period 格式需要 6.15。反例：[filter-text-before-6.15](errors/filter-text-before-6.15.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `text-value-composition`：6.23 文本片段组合；引用先校验，物化后只传递字符串。反例：[text-composition-before-6.23](errors/text-composition-before-6.23.json)、[text-composition-unknown-filter](errors/text-composition-unknown-filter.json)、[text-composition-unknown-param](errors/text-composition-unknown-param.json)、[text-composition-incompatible-format](errors/text-composition-incompatible-format.json)、[text-composition-empty-result](errors/text-composition-empty-result.json)、[text-composition-optional-required-title](errors/text-composition-optional-required-title.json)、[text-composition-empty](errors/text-composition-empty.json)、[text-composition-nested](errors/text-composition-nested.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [dimension-params-page](examples/dimension-params-page.json)：完整合法页面；查询仅为静态契约证据。
- [reference-branches-page](examples/reference-branches-page.json)：完整合法页面；查询仅为静态契约证据。
- [time-params-page](examples/time-params-page.json)：完整合法页面；查询仅为静态契约证据。
- [grouped-params-page](examples/grouped-params-page.json)：完整合法页面；查询仅为静态契约证据。
- [grouped-scalar-params-page](examples/grouped-scalar-params-page.json)：完整合法页面；查询仅为静态契约证据。
- [report-filter-text-page](examples/report-filter-text-page.json)：完整合法页面；查询仅为静态契约证据。
- [text-composition-page](examples/text-composition-page.json)：完整合法页面；查询仅为静态契约证据。
- [record-join-query-params](examples/record-join-query-params.json)：完整合法页面；查询仅为静态契约证据。
- [missing-url-inputs](examples/missing-url-inputs.json)：完整合法页面；查询仅为静态契约证据。
- 源码/验证定位：`packages/page/src/validate.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/schema/primitives.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`tools/scripts/page-conformance-vectors.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/time-param.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/param-bindings.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/filter-text-value.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/text-value.ts`（仓库路径，非分发依赖）。

## 联合分支见证（生成）

- `#/definitions/nonEmptyTextValue/anyOf/0`：[合法完整页面](examples/component-reportHeader.json)，JSON Pointer `#/sections/0/components/0/props/title`。
- `#/definitions/nonEmptyTextValue/anyOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/sections/0/components/0/props/title`。
- `#/definitions/nonEmptyTextValue/anyOf/2`：[合法完整页面](examples/ioc-header-page.json)，JSON Pointer `#/iocHeader/identity/facts/0/value`。
- `#/definitions/nonEmptyTextValue/anyOf/3`：[合法完整页面](examples/ioc-header-section-placement.json)，JSON Pointer `#/sections/0/components/0/props/identity/title`。
- `#/definitions/textValueComposition/properties/parts/items/anyOf/0`：[合法完整页面](examples/ioc-header-title-link-target.json)，JSON Pointer `#/sections/0/components/1/props/body/parts/0`。
- `#/definitions/textValueComposition/properties/parts/items/anyOf/1`：[合法完整页面](examples/ioc-header-title-link-target.json)，JSON Pointer `#/sections/0/components/1/props/body/parts/1`。
- `#/definitions/textValueComposition/properties/parts/items/anyOf/2`：[合法完整页面](examples/ioc-header-section-placement.json)，JSON Pointer `#/sections/0/components/0/props/identity/title/parts/1`。
- `#/definitions/pageParam/anyOf/0`：[合法完整页面](examples/ioc-header-title-link.json)，JSON Pointer `#/params/0`。
- `#/definitions/pageParam/anyOf/0/properties/default/anyOf/0`：[合法完整页面](examples/ioc-header-title-link.json)，JSON Pointer `#/params/0/default`。
- `#/definitions/pageParam/anyOf/0/properties/default/anyOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/3/default`。
- `#/definitions/pageParam/anyOf/0/properties/default/anyOf/2`：[合法完整页面](examples/ioc-header-title-link-target.json)，JSON Pointer `#/params/1/default`。
- `#/definitions/pageParam/anyOf/0/properties/value/anyOf/0`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/2/value`。
- `#/definitions/pageParam/anyOf/0/properties/value/anyOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/3/value`。
- `#/definitions/pageParam/anyOf/0/properties/value/anyOf/2`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/4/value`。
- `#/definitions/pageParam/anyOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/0`。
- `#/definitions/pageParam/anyOf/1/properties/default/anyOf/0`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/0/default`。
- `#/definitions/pageParam/anyOf/1/properties/default/anyOf/1`：[合法完整页面](examples/dimension-params-page.json)，JSON Pointer `#/params/0/default`。
- `#/definitions/pageParam/anyOf/1/properties/value/anyOf/0`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/0/value`。
- `#/definitions/pageParam/anyOf/1/properties/value/anyOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/1/value`。
- `#/definitions/pageParam/anyOf/2`：[合法完整页面](examples/time-params-page.json)，JSON Pointer `#/params/0`。
- `#/definitions/pageParam/anyOf/3`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/params/5`。
- `#/definitions/groupedPageParams/properties/display/items/properties/value/anyOf/0`：[合法完整页面](examples/grouped-scalar-params-page.json)，JSON Pointer `#/params/display/0/value`。
- `#/definitions/groupedPageParams/properties/display/items/properties/value/anyOf/1`：[合法完整页面](examples/grouped-scalar-params-page.json)，JSON Pointer `#/params/display/1/value`。
- `#/definitions/groupedPageParams/properties/display/items/properties/value/anyOf/2`：[合法完整页面](examples/grouped-scalar-params-page.json)，JSON Pointer `#/params/display/2/value`。
- `#/definitions/timeWindow/oneOf/0`：[合法完整页面](examples/time-params-page.json)，JSON Pointer `#/dataSources/current/source/query/paramBindings/report-month/window`。
- `#/definitions/timeWindow/oneOf/1`：[合法完整页面](examples/time-params-page.json)，JSON Pointer `#/dataSources/rolling/source/query/paramBindings/report-month/window`。
- `#/definitions/timeWindow/oneOf/2`：[合法完整页面](examples/time-params-page.json)，JSON Pointer `#/dataSources/to-date/source/query/paramBindings/report-month/window`。
- `#/definitions/timeWindow/oneOf/3`：[合法完整页面](examples/time-params-page.json)，JSON Pointer `#/dataSources/month-to-date/source/query/paramBindings/report-month/window`。
- `#/definitions/timeWindow/oneOf/4`：[合法完整页面](examples/time-params-page.json)，JSON Pointer `#/dataSources/legacy-to-date/source/query/paramBindings/report-month/window`。
- `#/definitions/textValue/anyOf/0`：[合法完整页面](examples/component-metricCard.json)，JSON Pointer `#/sections/0/components/0/props/title`。
- `#/definitions/textValue/anyOf/1`：[合法完整页面](examples/ioc-header-title-link-target.json)，JSON Pointer `#/sections/0/components/1/props/title`。
- `#/definitions/textValue/anyOf/2`：[合法完整页面](examples/report-filter-text-page.json)，JSON Pointer `#/sections/2/components/0/props/body`。
- `#/definitions/textValue/anyOf/3`：[合法完整页面](examples/ioc-header-title-link-target.json)，JSON Pointer `#/sections/0/components/1/props/body`。
