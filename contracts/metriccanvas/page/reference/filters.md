# 筛选声明与运行状态

## 期间选择与查询消费

期间查询绑定读取已应用的 selection 和窗口：组件表达 year/quarter/month/last12Months。普通指标时间绑定默认跟随年、季、月，近一年按月，无需逐页声明 periodPolicy；显式 fixed/selection 策略、期间比较和指定字段时间绑定优先。非期间范围绑定的 precision 保留原意；它不决定期间策略的粒度。同一个期间可以同时驱动日趋势与月度数据，固定粒度通过查询 periodPolicy 声明。交互、URL恢复、公历/未来边界仍由现有筛选状态流程管理；取消草稿不改变已应用选择。默认行为与兼容边界见[查询独立期间策略](queries-and-bindings.md#查询独立期间策略)，验收入口 `quarter-query-period`。

展示条件可通过 `{filter:"statistics-period",part:"mode",op:"eq",value:"quarter"}` 读取期间模式。它来自 selection.mode，不是查询策略转换后的 period，也不是控件尚未应用的草稿。新旧期间筛选声明均可被读取；未应用时条件等待，不能经 not 转成允许。示例：`period-query-columns-demo`。

六类筛选为dimension、timeRange、timePoint、boolean、numberRange、search。声明描述输入能力，当前值由页内FilterState保存。URL只在初始化时读；普通维度的重复键表示多值，不拆逗号；IOC Header 的 Region 采用下述最后参数规则。boolean的false是显式值，不能被默认true覆盖。

<a id="region-level-url"></a>

## IOC Region 默认 URL 输入

IOC Header 默认识别 `region-dept`（地区部）与 `rep-office`（代表处）两个 URL 参数，不需要页面增加 URL 映射字段。页面继续声明原有 Region 组织树，并由 `iocHeader.filterIds` 认领：

```json
{
  "iocHeader": { "identity": { "title": "示例" }, "filterIds": ["region"] },
  "filters": [{
    "id": "region",
    "type": "dimension",
    "dimension": "地区部编码",
    "display": "tree",
    "treeSelection": "level",
    "selection": { "mode": "single" },
    "hierarchy": [
      { "id": "region-dept", "dimension": "地区部编码", "label": "地区部" },
      { "id": "office", "dimension": "代表处编码", "label": "代表处" }
    ],
    "defaultLevel": "region-dept"
  }]
}
```

`?region-dept=中国地区部` 选择地区部；`?rep-office=上海代表处` 选择代表处，参数名直接决定层级，不再额外传 `region.level`。值是候选的稳定 `value`，允许中文、编码或包含连接符的字符串；不按显示名猜测候选。新页面使用层级 ID `region-dept` / `office`，既有 IOC 示例的地区部层级 ID `department` 继续兼容。页面不必改写层级 ID；不支持的组织层级不猜测其业务含义。

同组参数按原始 URL 从左到右取最后出现的一项；交换顺序会交换生效节点，重复同名键也取最后值。最后值为空或无效时不取前一项；严格 URL 输入模式报告空输入错误，完整候选门禁继续校验权限。都未传时沿用页面初值，不自动推导用户组织。

两个标准参数名由 IOC Region 保留，不能与同页参数、其他筛选或页签输入重名。旧 value/level 输入仍兼容；任一标准参数出现时整组新输入优先于旧输入，与旧输入位置无关。树内改选后只回写当前节点对应的标准参数，并清理同组新旧键，保留无关 URL 参数。全球等其他层级保持旧 value/level；可选树显式清空时沿用 level-only 格式保存空选层级，避免刷新重新套用默认节点。

旧链接只传 `?region=上海代表处` 时，IOC Region 等待当前各层完整授权候选，按可选节点的稳定 `value` 精确匹配。唯一命中时将值和层级一起应用，并将 URL 规范化为对应组织参数。跨层同值时提示显式指定层级，无匹配时提示该值不在当前授权候选中。解析完成前阻断依赖区域的候选查询、业务查询和导出。显式层级仍优先，`defaultLevel` 继续用于无区域输入时的初始状态，存量页面无需迁移。

`levelQueryFields` 继续按选中层级决定业务查询字段。默认 URL 处理由 Header 上下文启用，候选权限、父子关系和查询绑定保持原协议；普通页面即使使用同名 region 层级筛选，也不会自动读取 IOC 组织参数。导航目标投影和示例集成应用共享状态由实际 Header 取得此上下文，不要求作者再配参数映射。撤回的 `urlParams.byLevel` 不是页面协议字段。

完整合成验收入口：`/pages/ioc-region-url-demo?region-dept=中国地区部&rep-office=上海代表处`；反向顺序显示地区部的两条记录，最后值为空或不在候选时阻断查询。该页不含 URL 映射字段，使用本地合成组织树和查询 Adapter，不证明真实组织服务或 DQE/Relay 权限已接通。此更新没有新增页面字段或 Schema 能力下限，既有合法 IOC 页面可直接使用运行时默认行为。

## 时间选择的默认上限

所有时间选择控件（含表头日期范围）默认禁止未来时间：月到本地当前月，日期到今天，精确时间到当前分钟。普通范围的结束值受同一上限约束；面板、键盘、手工提交、URL 恢复、初值和外部筛选状态写入共用边界。未来 URL 值被忽略，保留页面的合法初值；非法写入保留已应用状态，不触发查询。声明或参数提供未来初值时，运行时拒绝初始化，不静默截断查询。

Dashboard 的年、季、月按所选自然期间判断：默认可选截至当前年／季／月。声明 `default.finalizationName` 后，月模式还受定稿月上限约束。查询仍保留所选完整自然期间。近一年截至定稿月，定稿日期不可用时截至当前月，含截止月共十二个自然月。普通 timeRange 与上述期间选择的口径不同，不以范围终点检查当前自然期间。

时间点省略 `disableFuture` 按 true 处理；已有显式 `disableFuture: false` 保持放开上限的含义，min 仍有效。普通范围和 Dashboard 期间选择统一采用默认上限，不新增页面字段或协议版本。静态校验继续检查结构、公历及已有显式规则，运行时按执行环境当前时间检查所有选择值。

页面试验场统一入口：`report-date-filter-example` 覆盖单月、月份范围、日期、日期范围和精确时间范围；`dashboard-period-filter` 展示统一页头仅选年份；完整年／季／月／近一年保留于期间契约夹具。合成数据与控件验收不证明真实 DQE 接入。

## 创作期工具的评估时间与业务时区

创作期工具使用程序显式供给的 `input.evaluation = {instant, timeZone}` 检查时间敏感的页面候选；它属于工具输入，不是页面字段，不进入 `PageDocument`、筛选声明或查询定义。`instant` 是带 `Z` 或明确偏移的有效 ISO 时间，`timeZone` 是 IANA 命名时区（例如 `Asia/Shanghai`）；业务时区决定当前日期、月份和自然期间上限，不能从进程默认时区、筛选值或报告 `asOf` 推导。Relay 程序按创作轮次冻结并供给该上下文，不让模型覆盖。

`page.validate`、`page.project`、`page.upgrade` 检查开启 `disableFuture:true` 且带默认值的 `timePoint` 时，需要该上下文。`page.parameters` 的 `prepare`／`resolve` 遇到未来禁止未显式关闭的时间筛选时也要求完整上下文；`extract` 中实际受当前日期约束的时间点同样适用。非时间请求无新增必填；`page.scan` 不执行时钟求值。

缺少必需上下文返回 `EVALUATION_CONTEXT_REQUIRED`，非法时间、无偏移时间、非法／不可用 IANA 时区或未知上下文字段返回 `INVALID_EVALUATION_CONTEXT`，定位 `/evaluation`。它们是创作期输入诊断，不表示 DQE 权限或数据查询失败。时间值超过业务时区中的当前上限时，保留原有页面诊断及筛选路径，不截断、改写原值或静默放行。

例如 `instant:"2026-12-31T16:30:00Z"` 在 `Asia/Shanghai` 已是 2027-01-01，在 `America/Los_Angeles` 仍是 2026-12-31；开启未来禁止的默认日期 2027-01-01 因而分别通过或被拒绝。同一显式上下文在不同进程 `TZ` 下应产生相同有序诊断。未传上下文的既有渲染期调用保留原来按执行环境当前时间判断的行为；工具上下文不改变浏览器设备时钟或运行时筛选状态。

页面试验场入口 `/pages/authoring-evaluation-context` 使用原有 Dashboard 筛选栏、时间点和正文文本引用，日常初值为 2020 年，不含 `evaluation` 或任何查询。页面交互、工具边界复现步骤和数据／服务证据范围见该场景同目录 README；浏览器正常展示不等于真实 Relay、Java 或 DQE 接通。本次页面协议字段净增减为零。

## Dashboard 期间选择（6.27）

普通期间绑定默认跟随选择，与新旧页头及旧工具栏位置无关；显式 periodPolicy 可覆盖默认粒度，非期间范围绑定继续按原 precision 配对。同一选择可驱动不同查询粒度，具体策略见 query.period-policy 主题。

`timeRange` 可声明 `display: "period"`，在 Dashboard 通用顶部 FilterBar 中作为一个筛选器显示「年／季／月／近一年」。省略 display 仍为原有范围编辑器。`precision` 只允许 month/date，分别决定筛选状态的范围编码；查询 period 由期间策略或统一默认规则决定，is_aggregate 保持原值。季度输入显示「2026 年 Q4」，四个面板选项为 Q1—Q4。

6.41 可声明 `periodModes:["year"]`，搭配 `default:{"mode":"year"}` 只显示年份选择框。`periodModes` 是 year／quarter／month／last12Months 的非空不重复列表，省略保持四种模式；单模式隐藏切换栏，默认与参数初始化模式必须在列表内。URL、初值、程序写入共用模式限制，不允许的模式保留已应用值。自然年仍为完整 01-01 至 12-31，当前年可选、未来年禁止。它属于共享期间筛选，不属于某个页头；不要与 `display:"modes"` 的日/月/ISO周对象列表混用。完整页面复用 `dashboard-period-filter`，不新增年份演示页。

默认选择使用 `default: {mode:"month"}`（当前月），也可写 `{mode:"year",value:"2026"}`、`{mode:"quarter",value:"2026-Q4"}`、`{mode:"month",value:"2026-10"}` 或 `{mode:"last12Months"}`。年季月省略 value 时按本次初始化的当前日期选择完整自然期间。近一年截至已查得的定稿月，未配置或无法取得定稿日期时截至当前月，含截止月共十二个自然月。以截止月 2026-10 为例，显示 `25年11月~26年10月`，date 查询为 2025-11-01 至 2026-10-31，month 查询为 2025-11 至 2026-10。右侧显示计算后的范围。

初始化、显式重新选择近一年共用期间解析；长驻页面不定时刷新，导出使用已应用快照。期间控件分别记忆本次挂载中年、季、月最近已应用的完整期间。切回已访问的模式时恢复该模式自己的选择，包括当时的年份。尚未访问的模式从当前期间锚点推导。选择通过校验并应用后，才更新对应模式的记忆。重新加载只恢复当前已应用期间。合成操作入口 `/pages/ioc-header-flow-sticky`。URL 的 value 分量编码 `month:2026-10`、`quarter:2026-Q4`、`year:2026` 或 `last12Months`，使用显式 `urlParams.value` 或筛选器 ID；仅传 `last12Months` 时按目标页面的定稿日期或当前月计算，附有合法 `from` 和 `to` 时保留传入窗口。非法选择不覆盖已有合法状态。导航可显式传筛选 value 分量保留模式，也可用 from/to 将实际范围传给普通日期输入。

参数初始化改用互斥的 `initialParam` 与 `initialMode:"year"|"quarter"|"month"`，实际参数区间必须完整覆盖声明的自然期间；选择变化不反写页面参数。相对选择不提取成固定参数。新形态仅用于 Dashboard 顶部筛选，不用于报告页头、datetime 或图表独立筛选。查询使用现有 `{target:"time"}` 绑定，不能同时保存固定 start/end/param。

页面试验场的统一入口为 `dashboard-period-filter`（日期精度）。月份精度、更多筛选和只读变体仅作为完整契约夹具及本册示例保留，不再重复注册演示页面，见下方生成的完整示例入口。它们声明合成验收查询；实际 DQE 数据和部署验收另行报告。

维度display选择select、tabs或tree；层级维度显式声明层级和初始层；6.11起层级维度与timePoint筛选器也可用initialParam取页面参数作初值。时间范围支持绝对from/to和受控相对时间；timePoint限定month/date粒度。numberRange允许单边界，两边空视为无条件；search为普通文本。

urlParams 的对象形式映射该类允许的 value/from/to/level 键，不能与本页其它参数或筛选输入冲突。6.131 起维度筛选器还接受 false，见[维度筛选器关闭 URL 同步](#dimension-filter-url-opt-out)。候选值来自受控数据能力，业务维度值不是协议枚举。

6.13 的 timeRange.precision=month 使用 YYYY-MM 两端；date 使用 YYYY-MM-DD，datetime 保留 YYYY-MM-DDTHH:mm。timeRange.initialParam 与 default 互斥，接受精度匹配的必需 times 参数；timePoint 仅接受单点 times。required 日期筛选器保留已应用值，完整合法的输入才提交；页头引用只改变位置。

## 时间点下限（6.24）

`timePoint.min` 是可选的包含式下限，month 使用真实公历 `YYYY-MM`，date 使用 `YYYY-MM-DD`；未声明则保留原有无业务下限行为。timeRange 边界保持原有规则。`min` 与筛选粒度不匹配、日历无效或 default 早于 min 时拒绝页面；initialParam 实际值越界时拒绝初始化，不截断或伪造实际输入。

共享日期选择器禁用更早的年/月/日期，手工提交越界草稿显示错误并保留已应用值。筛选状态绑定页面声明后，write/writeMany 同样拒绝越界、粒度不符及必选筛选的清空。URL 初始化忽略非法/越界值，使用页面合法默认值；必选有下限筛选在 fromURL 恢复时保留当前合法值或默认值。执行回执中的越界筛选拒绝接收。下限约束筛选值，不裁剪由该值派生的查询窗口。

完整协议示例 `time-point-min-page` 同时覆盖月份和日期下限；业务页面 `business-sdt-report-monthly` 使用 `min: "2020-06"`，全部呈现查询与报告主标题、统计月份联动，3个趋势窗口含所选月共6个月。原页摘要是明确标记的2026年10月固定摘要，不作为切月后的分析结论。业务查询接入与真实数据另行验收。

<a id="禁止未来时间625"></a>

## 禁止未来时间（6.25）

`timePoint.disableFuture: true` 禁止晚于执行环境本地当前月份／日期的时间点，当前期间本身可选；省略默认启用；false 显式放开未来上限。month 以当前 `YYYY-MM` 为上限，date 以当前 `YYYY-MM-DD` 为上限。上限在打开选择器及提交时重新求值，不保存为固定日期，跨月后新月份自动可用。

月份／日期／年份面板禁用越界单元格、向未来翻页和键盘移动；手工输入越界显示错误并保留已应用值。URL恢复、筛选状态写入、执行回执和参数初始化同样检查，不能通过跳过控件写入未来值；非法初始参数拒绝初始化，不截断为当前期间。可与 `min` 同时声明；该限制只约束选中的时间点，不裁剪近N期查询窗口，省略 disableFuture 的历史页面同样采用默认上限，显式 false 仍保留原语义。

页面试验场统一在 `report-date-filter-example` 的“月份与日期禁止未来时间”分区演示；完整契约示例 `time-point-no-future` 继续覆盖独立边界，无业务查询。商务SDT终极版 `pages/business/report/sdt/commercial-sdt-efficiency-ultimate-monthly.json` 默认2026-10，月份选择不能进入未来。真实DQE接入与业务数据另行验收。

<a id="图表独立筛选629"></a>

<a id="chart-local-filter"></a>

## 独立筛选按钮组

固定单选选项由独立 `filterGroup` 组件声明（6.47 支持按钮或下拉及左右对齐），筛选状态仍归页面 filters，查询范围仍归 filterBindings。一个控件可以控制多个查询及其组件消费者，并复用统一 visibleWhen 策略。完整声明、显隐与状态语义、限制、旧图表声明迁移和验收场景见[筛选按钮组](components/filterGroup.md)。

原图表 `props.filter` 已移除；原锚点保留为本文档跳转入口，不代表旧协议继续可读。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。

<a id="business-filters"></a>

## 业务筛选（6.37）

本增量适用于页级筛选，与根iocHeader的位置声明分开。普通看板、报表和详情独立消费，不批量改已有业务页。

- dimension.selection声明mode为single/multiple；缺省保持旧多选，tabs交互继续单选。旧页未声明selection时，initialParam仍可用多值数组初始化tabs的已应用条件；后续点选替换为单值。显式selection.mode=single始终严格校验初值及后续写入。single至多一个值；required要求非空，single与required组合恰好一个值，6.46起multiple与required组合允许非空多值，缺失时相关查询等待选择，非法整组写入拒绝。options是创作期确认的穷尽枚举，稳定value与label分开，可显式disabled；有options不请求候选网关，不允许同时配置动态依赖或hierarchy。disabled值不参与选择或默认值。
- allBehavior缺省values。只有multiple+显式options可用unrestricted：选中全部有效枚举后仅省略对应动态查询谓词，UI/URL保留实际值，查询体原有静态条件仍保留。禁用项不算必须选中。boolean与枚举分别处理：勾选走whenTrue，明确false走whenFalse；省略whenFalse仍为无条件。default:false仍保留旧的不加初始化条件行为；需要确定的否值谓词时，使用显式false输入或用户取消勾选，并声明whenFalse。
- display:tree带treeSelection:level为结构树，必须有hierarchy。候选显式提供level和parent，不从业务码拆斜杠；不同层可使用相同value。`selection.mode:"single"` 且省略 `hierarchyPicker` 时，默认仅呈现一个树形下拉，不附加地区部／代表处按钮或返回按钮。在树内直接选择任意有效层级的节点，原子提交该节点的level与原始业务值，替换旧选择并关闭弹层；父节点只选择自身，不批量选择子节点。清空保留当前level，不写入UI内部节点标识。各层完整候选均就绪且一致后才展示可选树，失败／拒绝／未配置不降级为部分树；重复同码以level区分，禁用节点不可选。普通维度的显式 `hierarchyPicker:"tabs"` 保留层级按钮，`"hidden"` 保留由地图等交互切层及原有返回入口；多选结构树仍只选择当前层级，其他层只展开。旧tree不带该字段仍按父节点批量选择叶子。

层级维度只要声明 `hierarchy`、`selection.mode:"single"`，且 `display` 省略或为 `select`／`tree`，省略 `hierarchyPicker` 就默认使用单个树形下拉。旧候选端口仅提供各层平面值时，按已声明的层级展示不可选择的分组节点；各业务节点直接提交所属层级与原始值，不虚构跨层父子归属，也不强制旧页切换到V2候选端口。普通维度的显式 `hierarchyPicker`、多选和 `display:"tabs"` 保留既有行为。IOC 业务 Region 另受[页头约束](page.md)限制：必须显式声明单选结构树，不允许旧切层写法。`ioc-opportunity-list`、`contract-maturity-score` 与 `ioc-project-overview` 的 Region 均已迁移为页头内单个组织树。

IOC 业务 Region 必须采用单选树形下拉：`{id:"region",type:"dimension",dimension:"地区部编码",display:"tree",treeSelection:"level",selection:{mode:"single"},hierarchy:[{id:"region-dept",dimension:"地区部编码",label:"地区部"},{id:"office",dimension:"代表处编码",label:"代表处"}],defaultLevel:"region-dept"}`。字段名及业务值须按实际数据契约替换，候选必须由集成应用提供显式父子关系；不因需要树形外观伪造归属，不把 `hierarchyPicker:"hidden"` 当作单树替代。完整联动验收入口为 `ioc-header-standard`；同码样例为 `ioc-header-business-tree-demo`。`table-hierarchy-selection` 补充验证同一个树形下拉内选择代表处后，通过独立父级定位查询联动父子表格；其候选父子关系来自明确标注的合成夹具。普通维度继续支持显式层级按钮、地图切层及多选；这些写法不适用于 IOC Region。
- candidateContext用filterIds列出维度/单点时间/范围时间依赖，reconcile为clear/intersection。与旧dependsOn、clearOnChangeOf合图查重、检环；旧dependsOn仍只支持单个维度上游。clear在上游变化时递归清值，确认遵循[联动清空与确认](#unrestricted-filter-clear)；intersection保留摘要，等新完整可信候选到达后取交集。空交集、未就绪、失败、拒绝和未配置不能自动查询全部。上游被阻断时，候选依赖后代同样阻断。
- 共用hint为TextValue，可引用不可变参数或已应用筛选，缺值省略；clearOnChangeOf是明确失效关系，不伪装成候选请求约束。普通只读不清合法条件。

V2 fetchFilterCandidates由集成应用Adapter提供，与旧fetchDimensionValues并存。请求包含filterId/dimension/level和完整维度、时间约束；timePoint按原精度投影为同值from/to，timeRange保留已应用范围，绝不截成详情单月。新结构树或candidateContext缺V2时明确unavailable，不丢约束调用旧端口。结果保留ready/empty/unavailable/error并区分denied和unconfigured；失败重试当前依赖。首批要求完整候选，最多10000项，不接受部分列表做全选或交集。按语言组合网关存在多个不同V2 Adapter时返回unconfigured，不合并授权域。

浏览器协调器与SourceProgram使用同一无框架请求投影及结构校验。SourceProgram在复用seeds/initial或查询前校验绑定筛选和祖先；同步initialSnapshots对尚未核验的新动态候选返回loading。每个运行实例复用完整候选回执，重试失效旧代次，不跨实例/可信身份复用。独立源继续执行；相关导出使用同一门禁。

实际页面：ioc-header-business-options-demo（封闭单选、全选不限、boolean），ioc-header-business-tree-demo（新结构树、旧树及时间/区域交集），ioc-header-business-detail-demo（详情私有枚举与单月）。本地HTTP合成Adapter不代表真实DQE、CloudIOC、Relay或门户接线；Playground未接V2时应显示不可用。新字段不包括仍待审的Condition/displayInputs，复杂期间/latest/calendarWindow仍保留后续规划。

<a id="amount-range"></a>

## 金额范围（6.38）

numberRange可声明constraints的min/max（基本单位）和bounds:strict（双边from必须小于to）。单边允许；普通旧范围仍允许相等。全部是无端点的显式清空，不是无限大数字；拒绝负数约束冲突、NaN/Infinity及比例溢出。

units为`{filterId,cases:{RMB:{currency:"CNY",label:"万元",scale:10000},USD:{currency:"USD",label:"万美元",scale:10000}}}`，控制筛选必须为required单选options并穷尽有效枚举。scale为正安全整数。必须用clearOnChangeOf引用该币种，换币与清金额在同一事务；自动清空按页面版本应用[联动清空与确认](#unrestricted-filter-clear)。

presets为`{id,label,range:{from?,to?}}[]`，输入和预设使用显示单位，确定时乘一次scale。default、URL、restore、执行回执和FilterValue已经是基本单位，查询绑定不再次换算。新面板有草稿/取消/确定，预设只修改草稿；切币种、只读或页头折叠会关闭旧草稿。币种尚未选择时金额等待选择，不隐式按人民币处理。

范围绑定互斥metric与metricByFilter：`{target:"numberRange",metricByFilter:{filterId:"currency",cases:{RMB:"ioc_amount_base_cny",USD:"ioc_amount_base_usd"}}}`。每个case必须指向该源显式queryField映射的money字段，并与units同case货币相符。币种是查询隐式依赖，即使没有独立currency绑定也参与重查、默认初始数据复用与执行门禁。SourceProgram在seed/initial复用前校验范围和控制币种。

验收页[ioc-header-currency-demo](examples/currency-selection-page.json)使用两种独立静态货币字段、本地合成HTTP与已有XLSX出口。没有真实USD或汇率证据，不声称生产换币可用，不做前端汇率换算。

## 6.39 复杂时间与候选

`timeRange.display:"modes"` 声明 `required:true`、`defaultMode` 和 `modes:[{id:"day"|"month"|"isoWeek",default:TimeRangeValue|RelativeTimeExpression}]`。普通 default/precision、period、initialParam/initialMode 与 modes 互斥。日为 YYYY-MM-DD，月为 YYYY-MM，ISO周保存同周周一至周日并计算ISO所属年。模式、from、to原子提交，每个模式记忆最近合法范围；失效时尝试合法默认值，不能沿用旧查询。URL使用 `<id>.mode`、`<id>.from`、`<id>.to` 完整整组；未知/缺项/重复/错周拒绝。

`timeRange.presets:[{id,label,range:RelativeTimeExpression}]` 点击才提交。近N天含锚点日、起点减N-1；月份按日历月计算，includeCurrent明确，显式anchor同时控制起止。`display:"period"` 的近一年按自身的定稿月份规则计算。

`timePoint/timeRange` 可声明 min/max、blockedRanges 和 `availability:{fact,initial?:"latest"|"latestComplete",max:"latest"|"latestComplete",blockMissing?:true}`。initial与普通default/initialParam互斥，合法URL优先；max始终独立校验。latest不是完成状态；缺complete不回退latest。完整年/季/周越界拒绝，不截短自然期。缺数默认可查询空，仅显式blockMissing才禁选。所有边界取交集，输入错误不提交。disableFuture默认沿旧行为，可显式false。

动态平面 dimension 的 `candidateWindow:{unit:"month",n:12,includeCurrent:boolean,anchorFact?:string}` 通过V2候选接口传 `calendarWindow:{granularity:"month",from,to}`；anchorFact消费可信latest，省略按同次时钟。不能与options/hierarchy混用。V2缺失、事实未就绪或结果失败时阻断相关查询，不降级旧端口。真实年月值按维度集合绑定，选1/3月不补2月；仅dtime的多区间查询不在本批支持范围。candidateContext时间/模式/维度及窗口/事实上下文共同决定缓存键；intersection等待当前完整候选后才取交集。

场景：time-modes-page、time-presets-page、availability-page、calendar-window-page；对应 `pages/ioc-header-*-demo.json` 可交互验收。
6.35新增的就地条件与层级状态语义见[条件显隐与动作资格](conditions.md)，旧页面原有行为保持。


## 下拉搜索与普通树（6.43）

`dimension.selection`沿用对象`{mode:"single"|"multiple",required?,allBehavior?}`；不可写字符串。已完整加载的维度候选在本地即时搜索，`searchable:false`关闭。名称、稳定代码及完整祖先路径参与过滤，搜索和展开不提交筛选。

分页候选在停输 300 毫秒后用最终关键词自动请求首批匹配项，无需按回车。中文输入法组词期间暂缓搜索，关闭下拉会取消尚未发出的搜索。打开下拉和滚动续页按原有规则执行，搜索候选不更改当前选值。页面文本筛选器（`type:"search"`）同样在停输后自动应用关键词。验收入口为 `/pages/filter-source-query-pagination` 与 `/pages/ioc-content-navigation`。

`treeSelection:"level"`继续使用6.37的显式层级树、`hierarchy`和候选`parent:{level,value}`；单选默认在树内提交节点层级，显式切层器及多选仅当前层级候选可选。不改变其必选、权限、回执或联动校验。普通同维树另有`descendants`（父选后代，默认存量行为）、`independent`（父子独立）、`leaf`（仅叶子）三种规则；仅用于`display:"tree"`。普通树候选可提供`parentValue`，引用同一完整批次内的稳定value；重复、缺失父或循环显示层级错误。未提供父关系保留旧`/`路径约定，不从显示名生成业务代码。

单选值替换后关闭；多选保持32px单行标签并横向滚动。未知已选值保留代码，可移除；required仍恰好一个，不提供清空。树内容左侧16px、带框加减号及浅灰连接线使用冻结OpenTiny样式。

维度下拉未选择时，`emptyLabel` 作为输入框占位文案。候选面板只显示候选、搜索及适用的全选操作。选中后可用输入框清空按钮或标签移除操作。

IOC 页头中，声明固定 `options`、采用平面多选下拉（`display:"select"` 或省略）且有 `label` 的维度筛选器，空选默认显示「请选择」加 `label`，显式 `emptyLabel` 优先。收起时若全部可选项均已选中，显示「全部」加 `label`，部分选中仍显示标签。禁用项不参与全选判断；至少存在一个可选项才会显示全选摘要。展开可查看和调整勾选，搜索结果不会改变全选的判断范围。该规则适用于运行时可读取的页面版本，筛选值仍为实际候选值，查询继续按 `selection.allBehavior` 执行。

合成验收 `/pages/ioc-header-demo` 使用 `label:"客户分类"`，覆盖空选、部分选中、全选、撤选、清空及搜索无匹配。`/pages/chart-customer-series` 核对显式 `emptyLabel` 的优先级。

验收场景：[ioc-header-selection](examples/dimension-selection-page.json)，仅本地合成候选与表格查询；不代表真实服务验收。


<a id="ioc-业务批量场景与必选多选646"></a>

## IOC 业务批量场景与必选多选（6.46）

`selection.mode` 与 `required` 分别约束基数上限和是否允许空值。`{mode:"multiple",required:true}` 允许一个或多个合法且不重复的候选；控件保留多选和单项移除，最后一项不能移除。程序写入、URL恢复、默认值、查询门禁均使用相同规则；不存在默认值时只阻断相关查询。6.45及更早文档不能声明这一组合。`single` 原有最多一个值的规则保持，单选必选仍只允许一个。月份使用普通维度与重复 URL 键保存离散 YYYYMM 集合，不能补齐中间月或改成连续期间。

主线迁移示例统一使用 `iocHeader.identity`、`selection.mode`、`candidateContext`、`clearOnChangeOf` 和 `FilterCandidatesGateway` / `DisplayInputs`，不接受旧的 `inputResources`、`multiple` 或 `presetGroups` 页面字段。地区部和代表处显式 single，结构树逐级绑定各自 queryField；它们的生产谓词和权限含义需 Adapter 确认。模型候选只依赖 range，重试读取当前日期，其他筛选不进入候选约束。

[币种档位页](examples/ioc-header-currency.json)复用单个 numberRange 与主线 units.cases / metricByFilter；每个单位 case 可声明 presets，分别冻结 RMB 五档和 USD 四档，金额 clearOnChangeOf currency。按币种预设必须覆盖全部单位case，且与公共presets互斥；每个case的范围按其自己的scale与约束校验。币种变化在同一事务清除旧范围；自动清空继续沿主线等待用户确认的门禁，选择新档位或“全部”并确定后继续。RangePicker 预设填入草稿，确定才应用，取消保留已应用值；自定义双边严格递增。不换汇，不把两个币种的业务字段当作已接通。

[业务组合](examples/ioc-header-business.json)、[模型联动](examples/ioc-header-models.json)、[协同小组](examples/ioc-header-groups.json)、[激励策略](examples/ioc-header-incentives.json)、[币种金额](examples/ioc-header-currency.json)、[最近月份](examples/ioc-header-months.json)、[缺配置](examples/ioc-header-unconfigured.json)均可从 Playground `/ioc-header-review` 打开。协同小组只加工明确完整的组织权限输入；不完整在 Adapter 归一为 unconfigured，不提供全量授权兜底。激励候选固定演示日历月2026-10，正文选择月2026-08变化不重取；是否改变生产行为待定。月份固定锚点2026-10，清空回退10/12个月的生产差异仍未裁决。

正常/慢请求/失败重试/空/拒绝/缺配置/不完整/只读均为本地合成输入。只读使用主线 `filterEditing` 统一限制编辑，没有恢复旧版每个筛选器的 readOnly 字段。局部查询门禁不影响无关 inline。真实候选字典、组织 payload、逐源查询字段、金额单位、导出及 IOC/DQE/Relay 尚未接通或验收。

6.46起 `candidateContext:{filterIds:[],reconcile:"clear"}` 显式声明无筛选依赖的外部候选，仍走完整 `FilterCandidatesGateway` 状态、重试及门禁。适用于权限组织加工、日历月预拉等；月份选择或无关筛选变化不重取。未声明 candidateContext 的旧页面继续既有候选端口，不自动改变路由。

可选维度在空选且没有 `candidates`、`candidateContext` 或 `candidateWindow` 时，不要求候选回执；包括 `treeSelection:"level"` 的 IOC Region。首屏立即执行查询，省略该筛选的谓词，也允许复用既有合法嵌入初始行。候选加载中、空结果、不可用或失败均不阻断这一空选查询；一旦有动态选值，仍须通过当前完整候选校验。必选维度空选、自动联动清空后待确认、显式数据源候选 `candidates`、`candidateContext`（含无依赖上下文）及窗口要求继续遵循原门禁，不能借初始行绕过。

可搜索的候选弹层只在候选列表内滚动，搜索框固定在弹层顶部；组织树展开和搜索后仍受可用视口高度限制。验收入口 `/pages/region-authorization-norms`：不传 Region 时首屏发起地区部、代表处和趋势查询；选择全球时继续不附加 Region 谓词，选择其他节点后下推对应层级字段。Playground 使用合成组织候选；业务响应由实际 DQE 网关提供，自动浏览器回归使用拦截响应验证正常、空结果和失败状态，不代表真实服务验收。


<a id="boolean-filter-overrides"></a>

## 异步条件准备（6.120）

合法页面结构先呈现，等待完整条件的组件保持静态占位。重点名单准备兼容旧版页面。旧页符合下述绑定条件且数据网关提供能处理重点名单的 `fetchFilterCandidates` 时，直接启用异步名单，无需升版或修改 JSON。只提供普通维度、Region 或页面数据源候选的内置适配器不会触发旧页名单准备。6.120 及以后的页面继续保留原生名单语义，缺少名单能力时按配置错误处理。定稿默认值非阻塞初始化及成功结果缓存由 6.120 页面版本启用，旧版本沿用原初始化规则。

IOC 页头认领的 `key-national-only`（新页面标准）、`key-office`、`key-rep-only`（既有标识） 勾选后，引擎为消费 Region、且缺少该重点筛选显式绑定的查询准备完整授权名单，沿 `fetchFilterCandidates` 请求 `dimension:"rep-office-name"`、原始 `filterId` 和对应 boolean true；请求不携带当前 Region。已有明确布尔查询绑定原样执行，不按标签猜测或覆盖。普通 boolean 不适用此规则。不根据标签或业务私有 ID 推断此能力；`key-account-only` 不属于标准标识，需由创作方迁移声明、页头引用及 URL，或采用普通 boolean 的显式绑定。

缺失绑定的范围覆盖查询静态分支，执行时按当前选中分支判断是否需要名单。名单只进入页面会话的执行副本，生成 `queryField:"代表处"` 和 `whenTrue:[中文名列表]`，不修改输入文档、不调用 update。未勾选不获取名单；勾选时，名单未就绪前不消费相关初始快照、捕获查询或旧展示数据，屏幕、组合查询、候选与完整导出使用同一解析规则。成功空名单为空结果且不发主查询；失败、无权限和未配置均保留错误，不作为空名单或清空筛选处理。Region、时间、客户、权限及固定查询限制继续取交集。

页面数据源候选会在内部补足推导出的重点筛选依赖，使候选请求携带相应 boolean；父级定位也将该筛选纳入依赖身份。上述执行投影不回写页面 JSON，防止业务数据已收窄而候选或定位仍复用旧宽范围。

需要 `default.finalizationName` 且没有合法明确时间输入的筛选先保持待初始化状态，不以今天作为临时查询条件。名单准备和定稿查询并行，无关查询继续执行。声明定稿名称的 Dashboard 期间筛选若收到明确月份（含 URL 或可信执行快照），仍等待定稿日期校验后才应用。其他合法明确的 URL/参数输入与可信执行快照可立即驱动查询。表格中依赖期间模式的列按用户选定的年、季、月或近一年即时呈现，首次打开也使用页面声明或 URL 中已知的模式。年、季的明确选择可在定稿日期返回前取数。需要定稿日期的月或近一年可先切换模式，日期控件及相关查询等日期确认后再生效。迟到的定稿结果保留用户随后选定的年或季。普通失败、缺记录、无有效日期与超时沿6.104当前日期回退语义，在回退值通过校验后才查询；取消和身份失效不回退。

6.120 及以后的页面复用当前自然日已完整返回的定稿名称与日期。内置 DQE 网关能识别端点和登录身份时，按身份与固定查询配置隔离，浏览器同源页面、刷新和重新挂载可复用。自定义请求传输可通过网关配置提供稳定的认证上下文，缺少可信身份或浏览器存储不可用时，同一数据网关会话在内存复用。跨日后的首次请求按需重新读取，已打开页面的月份维持当前选择。并发未命中各自请求并独立取消。失败、回退日期、不完整或含无效记录的表不会写入缓存，缺少所需名称会重新请求。HTTP 登录失效清除当前缓存。身份切换使用新的认证上下文。页面 JSON 无需缓存声明，旧版本仍沿用原初始化规则。

集成应用升级完整引擎产物并接通名单候选端口后，可直接传旧文档与现有数据网关。已经通过前置桥接写入的显式绑定继续生效。候选 Adapter、finalizationSource、身份和请求取消接线继续保留。不支持6.120的旧引擎应在查询前拒绝6.120页面。

旧版合成页 [旧版 IOC 重点国代](examples/ioc-legacy-key-office.json)，入口 `/pages/ioc-legacy-key-office`。6.102 根级页头原样运行，勾选后等名单再查询，取消后恢复；`?state=empty` 与 `?state=error` 可验证空名单或失败路径。

合成完整页：[异步条件准备](examples/ioc-async-preparation.json)，入口 `/pages/ioc-async-preparation`。名单和定稿各延迟1秒，页头、表头及无关查询先出现，首个相关请求同时包含完整名单与最终期间。`?key-national-only=false&mtime=month:2026-04` 跳过名单查询，等定稿校验后使用明确月份；`?state=empty|error|date-error` 分别演示空名单、名单失败与定稿回退。该场景不证明真实授权名单或生产 DQE 接入。

## 布尔筛选覆盖（6.84）

IOC 重点国代统一与 Region 取交集。标准 boolean 筛选标识 `key-office` / `key-national-only` / `key-rep-only` 勾选后，同时保留当前 Region 和授权重点国代名单；取消勾选只移除重点条件。Region 未选或选择规范值 `全球` 时不附加区域限制；选择地区部时仅查询其范围内的重点代表处，选择非重点代表处时返回空结果。时间、客户级别、权限与固定查询限制继续生效。历史 `overridesFilters:["region"]` 保持可读但不再覆盖 Region；其他显式覆盖目标保持原语义。本次统一执行语义不增加字段、开关或版本分支，旧页面也采用交集。

旧 ID `key-rep-only` 按同一重点国代能力识别，页面声明、页头引用、URL 和候选请求均保留原 ID；集成应用的授权名单 Adapter 需识别它。无需改名或补写 `overridesFilters`。名单桥接、Region 交集、候选、初始快照失效与完整导出共用现有执行规则。业务回归页 `/pages/governance-compliance` 保留该旧 ID，合成授权名单浏览器验收通过 `/preview` 装载同一页面，覆盖全球及具体地区部勾选后全部六条请求与取消恢复。

普通 boolean 仍可用 `overridesFilters` 显式指定覆盖目标；数组必须非空且引用同作用域内已声明的维度筛选，不可重复。覆盖只在明确 boolean true 时生效，false 与缺席均不覆盖。它只影响页面筛选的执行投影，不会移除查询体中的固定限制、页面参数约束、权限、表头筛选或客户/时间等其他条件。

最小声明（完整页见合成示例）：

```json
{
  "filters": [
    {"id":"region","type":"dimension","dimension":"region-dept-name","display":"tree","treeSelection":"level","selection":{"mode":"single"},"hierarchy":[{"id":"region-dept","dimension":"region-dept-name"},{"id":"office","dimension":"rep-office-name"}]},
    {"id":"key-office","type":"boolean","label":"仅看重点国代"}
  ],
  "sections":[{"id":"main","components":[{"id":"header","type":"iocHeader","layout":{"span":12},"props":{"identity":{"title":"IOC"},"filterIds":["key-office","region"]}}]}]
}
```

以下覆盖规则仅适用于仍有生效覆盖目标的 boolean。每条消费被覆盖维度的查询都必须绑定覆盖它的 boolean 及真实 `whenTrue` 条件；集成应用可在装载前补齐名单绑定；勾选时缺少替代条件则拒绝执行，不能只删除 Region 后查询全部数据。覆盖不修改 Region 的存储值或 URL；可继续改选 Region，取消勾选后使用最新选择并重新通过候选校验。被覆盖维度自身的必选、候选失败及其阻断传播不阻断当前替代查询；其他生效筛选的门禁保留。依赖 Region 的候选查询不再携带被覆盖的 Region 约束，缓存按生效候选上下文隔离。被覆盖维度不能同时依赖覆盖它的 boolean，避免勾选触发交集调和而丢失原选择。

中文名称必须由集成应用在候选 `value` 中提供，并保持 `parent.value`、URL 输入与业务查询一致；`label` 仅用于显示，不自动替代编码。`dimension` 是 ASCII 维度标识，业务查询的 `queryField` 则可使用中文。IOC 页面地区部/代表处分别绑定名称字段 `地区部`、`代表处`；IOC Header 认领的平面客户类型筛选（`customer-category`、`customer-type`、`na-type`）由组件查询规则固定使用 `客户级别`，实际 DQE `dim_name` 不随页面 `filterBindings.queryField` 或显示文案改变；旧页面误写 `客户类型` 等名称时执行层统一纠正，不修改原文档。查询仍须显式绑定该筛选，未绑定不会自动订阅；未被 IOC Header 认领的普通筛选及层级筛选保持显式字段语义。推荐新页面继续将绑定写为 `queryField:"客户级别"`。合成验收 `/pages/ioc-customer-query-field?customer-category=战略` 故意使用旧字段名，屏幕、表头候选与完整导出共用固定规则。IOC Header 认领的 `region` 仅在单选节点的规范值为 `全球` 时不生成 Region 查询条件，URL 和界面仍保留该选择；中国/海外等其他 geo 节点继续按原有字段契约过滤。上游全球编码须由 Adapter 归一为 `value:"全球"`，相关 `parent.value` 同步；可复制的 `normalizeIocRegionCandidates` 示例只按 `label:"全球"` 转换该节点，不改中国/海外。未归一的全球候选编码在业务查询前以 `DQE_CONFIG_ERROR` 阻断。该执行规则覆盖屏幕、候选约束、初始快照和完整导出，不移除权限、固定条件、客户或时间；普通组织树不受影响，不新增页面字段。

重点国代 checkbox 只有 boolean 值，没有内置真实名单。集成应用须提供完整、当前授权范围内的重点名单；上游 payload 结构由 Adapter 转换，不要求新增重点标记字段。集成应用的名单桥接 在装载前通过现有候选端口获取完整平面成员列表，再为各查询绑定 `queryField:"代表处"` 与 `whenTrue:[中文名列表]`，不读取当前 Region。引擎保留 Region 条件并与名单按 AND 合并；同为 `代表处` 字段时先求名单交集，空交集不发主查询 HTTP。屏幕、列候选和完整导出使用同一范围；重点条件启用时不复用无法证明当前名单范围的内嵌初始行或旧查询快照。6.84 的 `whenTrue:[]` 表示成功取得的完整名单为空，勾选后查询、列候选和导出为空且不发主查询 HTTP，不能按清空筛选处理。失败、无权限、未配置或取消均不能用空数组代替；固定查询限制和其他筛选继续取交集。桥接是集成应用可复制的示例，不属于 embed 公共对象上的 API。

完整合成页：[交集来源页](examples/key-office-priority-demo.json)、[目标页](examples/key-office-priority-target.json)。选择南京代表处后勾选，结果为空；改选华东地区部后仅显示上海；取消后显示上海及南京。还覆盖 Region 改选、中文 URL、刷新、跨页及完整 XLSX 导出。合成 `重点国代=true` 字段不是生产字段承诺。`key-office-filter-demo/target` 演示地区 A 交集为 A1，选择普通代表处 A2 时为空。所有重点国代示例遵循相同交集行为。

<a id="boolean-candidate-context"></a>

## 布尔候选依赖与条件启用（6.75）

boolean 筛选器可声明 enabledWhen，使用既有 Condition，例如 `{filter:"region",part:"values",op:"isNotEmpty"}`。条件在统一运行时集中求值；允许时可用，拒绝、未知或错误时禁止鼠标和键盘操作，全页只读仍优先。省略时保持原行为。禁用不清除已有值，不撤销查询谓词；需要清值时另行声明业务状态规则，不能从启用条件推导。visibleWhen 继续只控制显隐。

维度筛选器的 candidateContext.filterIds 从 6.75 起可引用 boolean。候选网关请求 constraints.booleans 使用筛选器 id 为键，传递明确 true/false，只收集声明及传递依赖，不包含其他页面筛选。default:false 保持既有不生成初始化筛选值的兼容行为；缺席和 false 不在引擎中混同。普通布尔候选依赖可由集成应用的 Adapter 按 true/false 提供不同候选；重点国代查询与 Region 取交集，无需用这种依赖收窄 Region 树。候选上下文及缓存区分 true、false 与缺席，旧回执不得覆盖新条件。

reconcile:intersection 等完整候选就绪后保留交集。原本没有选择的可选维度，在候选有效且非空后保持不限，不额外要求确认；已有选择全部失效时进入确认状态，只有显式选择或清空才能解除，继续变化上游不能绕过确认。空候选、加载失败、不可用、拒绝或无配置均不能当作“不限”。已有 required 选择限制继续适用。

集成应用跨页共享值通过 initialSearch 和 filter-change 示例 Adapter 接入，不共享整份 FilterState。只向目标公共筛选器投影，显式 URL 输入优先于共享值，再由页面默认值补足；字段映射、维度和时间精度不匹配时不自动继承。清空表示取消该共享值的继承，目标页仍遵守自身默认值；示例地区部和月份不设默认值。执行快照模式不合并这层输入。示例按一个活动页面设计，不提供多实例实时互控或外部持续推送。

IOC 业务 Region 只允许 iocHeader 内的单个组织树，树内选择地区部或代表处，不另设 rep-office 下拉；其他 IOC Region 形态在校验阶段拒绝。标准重点国代场景保留 Region 的完整组织候选和原选择，交集由查询执行层处理。重点国代不依赖 Region 是否已选，作者无需增加 enabledWhen。其他普通维度失效后的确认规则继续适用。普通维度的平面、多选及显式切层能力保留。

完整声明：[来源页](examples/key-office-filter-demo.json)、[目标页](examples/key-office-filter-target.json)。两页使用合成地区与代表处；浏览器操作、集成应用示例和数据环境见仓库 pages/capabilities/filters/README.md 的重点国代场景。真实字段名、取值编码、权限和重点名单须由集成应用确认。

## 期间筛选驱动同比环比（6.77）

已有年、季度、月、近一年四种期间选择可通过查询 `filterBindings.periodComparison` 自动派生本期和比较期。近一年上期与去年同期均前移一年。相同统计进度来自集成应用可信期间事实，而非筛选值或机器时钟。完整声明、完整结果排序及错误边界见[查询与绑定](queries-and-bindings.md)，操作场景 `/pages/period-comparison-demo`。

<a id="unrestricted-filter-clear"></a>

### 联动清空与确认（6.124）

页面声明 `schemaVersion: "6.124"` 时，`candidateContext.reconcile: "clear"` 或 `clearOnChangeOf` 引起的联动清空，若可选平面维度或金额范围在变更前已归一为不限，更新候选上下文并在新范围校验通过后自动继续。金额上下限都未设置才属于不限。已有实际选择或任一金额端点被清掉时，仍须重新选择或确认不限。6.123 及以前的可读版本继续在联动清空后要求显式确认，可选条件原本为空时也一样。

已进入待确认的条件仍须显式处理。必选、层级选择、全选语义及 `intersection` 的交集流程沿用原规则。候选或权限失败、空候选、执行条件准备未完成及不可验证的范围继续阻断相关查询。查看图表工具栏、IOC 页头或普通筛选栏中的状态，候选就绪后可重选或对可选条件点「确认不限」。

复用现有声明，字段净增减为零。示例中 `service.candidateContext` 仍是 `{"filterIds":["service-scope"],"reconcile":"clear"}`，由页面版本选择确认规则。页面作者显式升级后应回放相关筛选操作。完整合成场景见[查询分页候选](examples/filter-source-query-pagination.json)。

<a id="independent-exclusion-candidates"></a>

## 动态排除候选独立加载（6.125）

页面声明 `schemaVersion: "6.125"` 时，引擎从现有查询绑定推导动态排除条件，无新增页面字段。可选平面维度由 `candidates` 或 `candidateContext` 提供候选，且其所有查询消费及所有查询分支均仅使用 `target:"dimension", operator:"!="`，则候选回执不再作为该条件的业务查询前置门禁。未选时省略排除谓词；已有选值时继续携带完整排除集合，不因候选加载中、失败、为空或新范围不含这些值而自动删值。

`candidateContext.reconcile:"clear"` 在此类排除条件上更新候选上下文但保留原选择。候选仍按其声明的全部依赖重新加载，分页、搜索、取消、重试和旧回执隔离不变。候选暂未返回与候选中不存在某值不等价，但两种状态都不改变已明确选择的排除谓词。业务查询本身的上游条件准备、权限、期间和参数校验继续执行；候选成功不授权更大的业务数据范围。

组件沿用标准选中项、移除、清空、下拉加载及重试交互，不额外显示范围状态标签或确认文案。用户取消排除项时才移除对应谓词。包含式消费、混合包含/排除消费、必选、层级或树选择、固定枚举、显式 `clearOnChangeOf` 以及 `intersection` 保持既有规则，不自动套用本行为。6.124 及以前的页面保持原候选门禁和联动清空规则，读取规范化不会替旧页面启用新语义。

完整合成场景见仓库 `/pages/filter-exclusion-candidates`；`?state=candidate-pending`、`?state=candidate-error` 和 `?state=empty` 分别验证候选挂起、失败和空结果时业务图表独立显示。选择甲云服务后切换到乙，原排除选择及谓词保留，乙候选正常加载，用户通过标准移除按钮取消。

<a id="conditional-exclusion-defaults"></a>

## 排除项联动默认值（6.130）

在已符合动态排除候选独立加载规则、显式声明 `selection.mode:"multiple"` 的页级可选维度上，可以为现有 `default` 名单配置 `defaultWhen`。条件只支持引用同页的独立显式单选维度，包括按层单选的树。比较对象是稳定值，`values` 须由非空且互不重复的值组成。

```json
{
  "default": ["甲云服务01", "预设专属服务"],
  "defaultWhen": {
    "filter": "service-scope",
    "part": "values",
    "op": "containsAny",
    "values": ["甲", "乙"]
  }
}
```

初始化使用单选维度实际生效的值，包括合法的 URL 覆盖。排除项的合法显式 URL 选值优先于联动默认值，`?service=` 表示显式清空。用户实际切换单选值或层级时，引擎在同一筛选更新内应用整份名单或清空；即使两个值都命中条件，也重新应用名单。同一选择下可手动编辑，重复选择当前值保留手动结果。

默认值与手动选值共用原排除谓词规则。控件右侧固定用于展开；「清空」位于下拉面板内。面板以筛选器名称为标题，例如「云服务排除项」，优先显示已选项，搜索框提示「搜索」。加载、空结果及失败由辅助技术读取，失败后可通过重试图标再次查询。加载、失败或未返回该项时，仍可在下拉中逐项取消。同一稳定值在下拉中只显示一次，取消后从排除谓词移除。名单中的值即使不在候选中也参与查询，`defaultWhen` 不构成候选请求依赖。候选范围仍由候选来源和 `candidateContext` 决定。

完整合成场景见[联动默认值页面](examples/filter-conditional-exclusion-default.json)。Playground 入口为 `/pages/filter-conditional-exclusion-default`，可依次切换「甲」「乙」「丙」检查名单的重置与清空，并用 `?state=candidate-pending` 检查候选挂起时的图表查询。

<a id="source-candidates"></a>

## 页面数据源候选（6.90）

维度筛选可通过 `candidates` 引用页面数据源的结果字段；静态候选使用 `inline`，动态候选使用 `query`。它与固定 `options`、`dependsOn`、`candidateWindow` 互斥。与 `hierarchy` 同用时须按下文声明内联层级候选。筛选生效范围由业务查询的 `filterBindings` 决定。

```json
{
  "id": "organization", "type": "dimension", "dimension": "organization",
  "label": "组织", "display": "tree", "treeSelection": "independent",
  "selection": { "mode": "multiple" },
  "candidates": {
    "dataSource": "organization-options", "valueField": "code",
    "labelField": "name", "parentField": "parent"
  }
}
```

`dataSource` 引用 `page.dataSources` 的键；`valueField`、`labelField`、`parentField` 引用已声明的标量输出字段 ID，不引用原始 DQE 字段。`valueField` 必填，`labelField` 省略时显示稳定值。`parentField` 仅用于 `display:"tree"` 且树展示必须提供；根节点父值为 null、缺失或空字符串。树节点都拥有自身稳定值，父节点和子节点独立选择；省略 `treeSelection` 或显式 `independent` 均按独立值选择，不自动展开后代，不从业务值中的 `/` 推导层级。单多选、必选、默认值与搜索继续使用既有 `selection`、`default`、`searchable`；IOC Region 的专属组织树规则保持。

引擎先读取完整结果，再按稳定值去重，顺序取第一次出现的顺序。字符串、有限数字和 boolean 归一为筛选使用的字符串；null、缺失及空字符串值不进入候选。同值的显示名或父关系冲突、找不到父节点、循环父关系均报候选错误，不任取一条。完整取数复用已有查询、结果映射与受控计算；查询分页会读齐所有页，业务 TopN 仍属于查询本身的范围。不能把当前屏幕页、query.initial 的初始行或失败前取得的部分行当作完整候选。完整读取沿用10,000行及5分钟预算，DQE 单次请求与引擎读取超时至少180秒；总数缺失且未声明完整结果、总数变化、超限、失败和取消均不发布部分候选。

候选查询不能直接或通过结果依赖消费自身筛选，防止选择后候选越筛越少。若候选来源受其他筛选影响，必须在 `candidateContext.filterIds` 显式声明这些筛选，依赖循环继续拒绝；条件变化使用现有候选失效、clear/intersection、取消和迟到回执规则。无依赖来源不因自身选择变化重取。候选错误、加载中、空结果、重试、只读及查询门禁保持可观察状态。

图表卡内用省略 `props.options` 的 `filterGroup` 引用此筛选器，并显式声明 `props.display:"select"`。页面通用筛选栏也消费同一声明。静态导出冻结已选稳定值及其显示名，不查询或建立交互控件。既有固定 options 按钮及下拉保持原必选单选语义。

完整合成场景：`/pages/filter-source-candidates`，包含 JSON 内联组织树、跨三个查询分页的渠道去重，以及共同消费两项筛选的图表。`?state=error`、`?state=incomplete`、`?state=empty` 分别演示失败、不完整和空候选；操作及证据边界见页面目录 README。仅验证本地合成 Adapter，未验证真实 DQE、Relay 或组织权限服务。

<a id="source-candidate-levels"></a>

<a id="dimension-filter-url-opt-out"></a>

## 维度筛选器关闭 URL 同步（6.131）

在 `filters[]` 中给 `type: "dimension"` 的筛选器设置 `"urlParams": false`。省略时继续按筛选器 ID 派生参数名，对象形式继续映射参数名。

```json
{
  "id": "cloud-service",
  "type": "dimension",
  "dimension": "cloud-service",
  "label": "云服务排除项",
  "selection": { "mode": "multiple", "allBehavior": "values" },
  "urlParams": false
}
```

打开页面时采用原有筛选初值规则。旧链接里的同名筛选键不参与初始化，页面成功初始化后从地址清理。页内选择继续更新筛选状态、联动和查询，刷新或分享链接按初值规则重新初始化。其他筛选器、页面参数和已声明页签按各自的 URL 契约处理。该字段控制本页筛选 URL，显式跨页导航的 query 仍由导航目标声明决定。

Playground 入口 `/pages/business-result-metrics?region=&mtime=month:2026-10&cloud-service=旧链接服务`。地址清理后保留期间，云服务排除继续使用页面的联动默认值。勾选一项服务可在本地合成 DQE 请求中观察排除条件变化。用支持 6.131 的引擎部署该页面。

## 内联层级候选（6.122）

单选结构树可在 `candidates` 增加 `levelField`，引用内联候选数据源的字符串输出字段。筛选器声明 `hierarchy`、`display:"tree"`、`treeSelection:"level"`、`selection.mode:"single"` 和 `candidates.parentField`，省略 `hierarchyPicker`。例如候选行 `{"code":"beijing","name":"北京","level":"office","parent":"north"}` 的 `level` 必须等于某个 `hierarchy[].id`。首层的父值为空；其他层通过 `parentField` 指向紧邻上一层的业务值。

引擎完整读取候选，按层级和值组成节点身份。同值可出现在不同层；未知层级、缺失父节点、错误归属或同层同值的冲突行使整批候选失败。树内搜索按显示名、编码和祖先路径查找节点，选择时提交该节点的层级和原始业务值。每个消费查询使用现有的 `levelQueryFields` 声明各层目标字段。工具栏沿用 `filterGroup.props:{filterId,display:"select",align:"right"}`，静态导出按选中层级解析显示名。

合成入口 `/pages/filter-source-candidate-levels` 显示区域和城市分别使用不同查询字段。业务入口 `/pages/business-result-metrics` 的「净商务折扣执行情况」使用 `业务类型编码` 与 `子业务类型编码`。右侧「云服务排除项」沿用平面候选滚动分页。

<a id="source-candidate-query-pagination"></a>

## 候选查询分页

平面维度下拉继续用 `candidates.dataSource` 引用普通 DQE 查询。按需加载使用查询项已有的 `order`，例如 `{"order_by_field":"云服务","type":"asc","offset":0,"limit":10}`。每批条数由 `limit` 决定，示例用 10。页面 Schema 字段和版本不变。

引擎只对平面下拉的单字符串维度查询启用按需加载。唯一输出维度必须是候选稳定值对应的 `queryField`，显示名省略或使用同一字段，按该字段升序或降序，并显式声明 `offset:0` 和正整数 `limit`。`output_metrics` 可为空，也可声明额外返回的指标，每个指标须在 `fields` 中显式映射。下拉只消费候选维度，指标不参与候选展示、去重或排序。完整结果、计算、查询分支、期间聚合、结果绑定、树形候选和交集校准走原完整读取路径。只声明 `limit` 的业务 TopN 仍按原查询范围处理。

打开下拉时读取首批，滚动列表到底后加载下一批。使用 `defaultWhen` 的分页排除下拉在候选依赖就绪后利用浏览器空闲时间预加载首批，沿用查询的 `limit`。下拉打开时复用进行中的请求或已有结果。候选范围或权限变更时重新按当前范围读取，业务查询独立执行。排除项下拉的加载、空结果和错误状态供辅助技术读取，失败时提供重试图标，已选项仍可编辑。业务结果指标页每批 20 条，请求使用集成方提供并已生效的 Region 及统计期间的 `period/start/end`。URL 显式清空 Region（`region=`）时同样预加载首批，候选请求省略 Region 条件。

搜索由 DQE 在分页前执行，从 offset 0 开始。已选值走原有候选核验规则，业务查询和导出共用该核验；独立排除不增加核验门禁。相关筛选变化时沿用 `candidateContext` 的清空行为。空选若仍受候选门禁约束，最多用一条结果确认候选可用。未搜索且所有候选值已返回后才显示全选控件，排除项下拉以复选框呈现，名称供辅助技术读取。

同一页面运行实例在筛选条件和权限上下文相同时复用候选读取与已通过的上游筛选核验。完整候选、分页和已选值核验共享执行准备，应用重点国代授权名单和 Region 等来源条件。名单为空时返回空范围，失败时保留门禁。不同搜索和窗口各自复用，分页结果用于对应窗口。筛选或权限变化后重新核验，失败或取消的核验不能供后续请求复用。

每批必须返回匹配候选的准确总数，且同一稳定值只出现一次。失败、总数矛盾或稳定值重复时保留前面成功的候选，重试同一窗口。查询诊断以页面数据源 ID、筛选器 ID、读取原因、offset、limit、返回条数及匹配总数定位批次。稳定排序无法给实时数据提供跨请求快照。上线前应核验实际 DQE 在当前权限和条件下的去重、排序、总数及单字段包含搜索。合成入口为 `/pages/filter-source-query-pagination`；查询额外返回指标的降序场景见 `/pages/filter-conditional-exclusion-default`。

## 定稿日期默认值（6.104）

页面的主时间筛选器在 `default.finalizationName` 声明统一截止表中的定稿名称。单个名称使用非空字符串，可使用中文，首尾空白忽略，其余精确匹配；它表示默认日期的查询键。页面只声明名称与时间选择形态，固定 DQE 查询定义由集成应用配置，引擎负责执行。能力下限为6.104，5.x只读兼容也不能使用。首版支持自然期间、普通日/月范围和 timePoint，不支持 datetime 或 display:modes。

```json
{
  "id": "statistics-period",
  "type": "timeRange",
  "display": "period",
  "precision": "month",
  "required": true,
  "default": {"mode": "month", "finalizationName": "经营数据"}
}
```

自然期间的 mode 可为 year、quarter、month、last12Months；与固定 value 互斥。timePoint 的日/月精度及普通 timeRange 使用 `default:{"finalizationName":"经营数据"}`，按 granularity/precision 初始化为单日或单月。default 与 initialParam、availability.initial 继续互斥；已有显式上限、禁选范围及未来限制参与校验。

Dashboard 的 `display:"period"` 声明定稿名称后，月模式默认禁选定稿月之后的月份，打开月份面板时直接置灰。成功解析时，上限取定稿月与本地当前月中较早者，并与已有显式约束取交集。面板、手工输入、URL、站内导航和程序写入使用同一规则。越界的明确月份在初始化时应用合法默认期间，页内越界写入保留已应用值。从其他模式切换到月时，晚于上限的推导月份使用定稿上限月并通过其余边界校验。年、季、近一年、普通日/月范围和时间点沿用各自规则。定稿日期不可用时回到原有当前日期规则。存量页面使用新引擎时自动生效，页面字段与 Schema 版本沿用现有声明。

引擎通过已有数据网关取得定稿日期。页面支持月模式或近一年且配置了定稿名称时，即使已有明确期间，也会准备定稿日期供后续切换使用。返回整组数据后按名称选取日期，同页所有声明共用结果，不逐指标重复查询。查询无需绑定页面时间，避免初始化循环。无配置、超时、上游失败、名称缺失、非法日期、同名不同日期、结果不完整均回退当前日期；相同重复记录可去重。日期必须为真实 YYYY-MM-DD 公历日期，不按 UTC 时间戳换日。结果上限为少于10000行，达到上限视为完整性无法保证。

日期 2026-10-18 映射为：日 2026-10-18、月 2026-10、季度 2026-Q4、年 2026。年季月保留完整自然期间，不裁剪到18日。如果查得该定稿日期，近一年为 2025-11 至 2026-10。没有定稿日期时，纳入当前月并向前取十一个自然月。

默认选择近一年和仅传模式的 URL 等待定稿日期解析后再应用。手动切换近一年使用本次页面实例已准备的定稿月，无可用定稿日期时取操作当时的当前月。切换年、季、月、切 Tab 或刷新指标不改变已解析的定稿月。查询及导出读取已应用的精确起止。默认期间越界时尝试当前日期；回退值仍须满足定稿月上限和显式约束，否则报告初始化错误。

所有相关指标通过已有 filterBindings 消费同一主时间筛选；趋势、累计、同比和环比继续使用自己的查询时间规则，不自动写入 periodComparison.fact。IOC Header 只引用筛选器。跨页传递「近一年」的选择模式时只绑定 `value`，目标页按自己的定稿月计算窗口。业务明确需要传递固定起止窗口时，显式绑定 `value`、`from`、`to` 三个分量。独立打开下钻页时使用目标页自己的默认值。

缓存限于单页实例：并发消费者共用一次查询，刷新数据复用当前期间，完整重载重新查询；页面销毁取消在途请求并清理实例状态，6.120 及以后版本可按异步条件准备的缓存规则复用同一网关会话的成功查询结果。缺少条件证明的预取 initial 不复用；可信执行快照中的月份同样先经定稿月校验。一次性服务端取数与浏览器使用相同的定稿查询和日期适配模块。

合成入口为 `/pages/finalization-default-time` 与 `/pages/finalization-default-time-detail`，`?period-filter=month:2026-11` 验证晚于定稿月时回到 2026-10，`?state=error|missing|invalid|conflict|timeout` 验证回退。集成应用通过数据网关的finalizationSource提供固定DQE请求体、nameField与dateField映射，页面作者不填写端点、凭据或表结构。这些场景不证明真实截止表或生产DQE已接入。

<a id="multiple-finalization-names"></a>

## 多个定稿名称（6.140）

Dashboard 的 `display:"period"` 可在同一 `default.finalizationName` 传入非空数组，例如 `default:{"mode":"month","finalizationName":["合同数据","经营数据"]}`。数组每项使用原有定稿名称的匹配规则，与固定 `value` 互斥。单个字符串沿用 6.104 的声明和行为。

引擎在同一次定稿查询的结果中，按当前本地日历年取最早的有效定稿日期。数组顺序不影响结果。缺失、无效、同名不同日期以及不属于当年的日期跳过。若合同数据定稿日期为 2026-11-08，经营数据为 2026-10-18，则 2026 年的定稿月是 10 月；若其中一个名称缺失，则采用剩余有效日期中最早的月份。全组无可用日期时沿用当前日期回退。定稿月用于初始化自然期间、限制月模式可选月份，以及确定「近一年」的截止月。

合成入口 `/pages/finalization-default-time` 演示最早月份；`?state=partial` 仅返回合同数据的 2026-09-30，定稿月为 9 月；`?state=missing` 演示回退。


页面协议 6.142。结构真源为本册[schema.json](schema.json)，SHA256 `bcc2ecce60d25c5745cdc50babd2472597eed15ad873c3b70c8e928a6d620d05`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c746572"></a>

### `@dimensionFilter`

Schema位置：`#/definitions/dimensionFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type","dimension"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f68696e74"></a>

### `@dimensionFilter.hint`

Schema位置：`#/definitions/dimensionFilter/properties/hint`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | TextValue筛选提示，可引用参数和已应用筛选，缺值省略。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f68696e742f616c6c4f662f30"></a>

### `@dimensionFilter.hint · allOf[0]`

Schema位置：`#/definitions/dimensionFilter/properties/hint/allOf/0`。目标：[#/definitions/textValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f66"></a>

### `@dimensionFilter.clearOnChangeOf`

Schema位置：`#/definitions/dimensionFilter/properties/clearOnChangeOf`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 依赖变化的原子失效清理；不添加候选端口约束。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f662f6974656d73"></a>

### `@dimensionFilter.clearOnChangeOf[]`

Schema位置：`#/definitions/dimensionFilter/properties/clearOnChangeOf/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6964"></a>

### `@dimensionFilter.id`

Schema位置：`#/definitions/dimensionFilter/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f75726c506172616d73"></a>

### `@dimensionFilter.urlParams`

Schema位置：`#/definitions/dimensionFilter/properties/urlParams`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.131 起 false 关闭维度筛选器的本页 URL 读写。对象映射 URL 键，省略按筛选器 ID 派生。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f75726c506172616d732f616e794f662f30"></a>

### `@dimensionFilter.urlParams · anyOf[0]`

Schema位置：`#/definitions/dimensionFilter/properties/urlParams/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f75726c506172616d732f616e794f662f302f70726f706572746965732f76616c7565"></a>

### `@dimensionFilter.urlParams · anyOf[0].value`

Schema位置：`#/definitions/dimensionFilter/properties/urlParams/anyOf/0/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f75726c506172616d732f616e794f662f302f70726f706572746965732f66726f6d"></a>

### `@dimensionFilter.urlParams · anyOf[0].from`

Schema位置：`#/definitions/dimensionFilter/properties/urlParams/anyOf/0/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f75726c506172616d732f616e794f662f302f70726f706572746965732f746f"></a>

### `@dimensionFilter.urlParams · anyOf[0].to`

Schema位置：`#/definitions/dimensionFilter/properties/urlParams/anyOf/0/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f75726c506172616d732f616e794f662f302f70726f706572746965732f6c6576656c"></a>

### `@dimensionFilter.urlParams · anyOf[0].level`

Schema位置：`#/definitions/dimensionFilter/properties/urlParams/anyOf/0/properties/level`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前层级或层级绑定部分。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f75726c506172616d732f616e794f662f31"></a>

### `@dimensionFilter.urlParams · anyOf[1]`

Schema位置：`#/definitions/dimensionFilter/properties/urlParams/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 独立分支（不合并required） | const=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| false | 用于选择@dimensionFilter.urlParams · anyOf[1]分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f74797065"></a>

### `@dimensionFilter.type`

Schema位置：`#/definitions/dimensionFilter/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="dimension" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "dimension" | 分类维度或维度目标；不是数值度量。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64696d656e73696f6e"></a>

### `@dimensionFilter.dimension`

Schema位置：`#/definitions/dimensionFilter/properties/dimension`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 筛选维度语义或维度字段绑定；不隐式等于queryField。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6c6162656c"></a>

### `@dimensionFilter.label`

Schema位置：`#/definitions/dimensionFilter/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f656d7074794c6162656c"></a>

### `@dimensionFilter.emptyLabel`

Schema位置：`#/definitions/dimensionFilter/properties/emptyLabel`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 空值状态的展示文案。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6869657261726368795069636b6572"></a>

### `@dimensionFilter.hierarchyPicker`

Schema位置：`#/definitions/dimensionFilter/properties/hierarchyPicker`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["tabs","hidden"] | Schema未设默认；装配/运行时默认见语义说明 | 层级选择器显示方式；隐藏时须有地图承担下钻。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "tabs" | 平铺Tab选项。 |
| "hidden" | 隐藏统一工具栏，适用于页面已有自有页头。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f646973706c6179"></a>

### `@dimensionFilter.display`

Schema位置：`#/definitions/dimensionFilter/properties/display`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["select","tabs","tree","search"] | Schema未设默认；装配/运行时默认见语义说明 | 当前筛选器的受控输入显示方式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "select" | 下拉候选选择。 |
| "tabs" | 平铺Tab选项。 |
| "tree" | 层级树选择。 |
| "search" | 普通文本搜索输入。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f76697369626c65"></a>

### `@dimensionFilter.visible`

Schema位置：`#/definitions/dimensionFilter/properties/visible`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示状态声明。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f76697369626c655768656e"></a>

### `@dimensionFilter.visibleWhen`

Schema位置：`#/definitions/dimensionFilter/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@dimensionFilter.visibleWhen · allOf[0]`

Schema位置：`#/definitions/dimensionFilter/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c74"></a>

### `@dimensionFilter.default`

Schema位置：`#/definitions/dimensionFilter/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c742f6974656d73"></a>

### `@dimensionFilter.default[]`

Schema位置：`#/definitions/dimensionFilter/properties/default/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c745768656e"></a>

### `@dimensionFilter.defaultWhen`

Schema位置：`#/definitions/dimensionFilter/properties/defaultWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["filter","part","op","values"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 6.130 可选动态多选排除项的联动条件。按页级独立单选维度的稳定值匹配，初始化和实际切换时决定是否应用 default。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c745768656e2f70726f706572746965732f66696c746572"></a>

### `@dimensionFilter.defaultWhen.filter`

Schema位置：`#/definitions/dimensionFilter/properties/defaultWhen/properties/filter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面已声明筛选器ID；part决定读取值或层级。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c745768656e2f70726f706572746965732f70617274"></a>

### `@dimensionFilter.defaultWhen.part`

Schema位置：`#/definitions/dimensionFilter/properties/defaultWhen/properties/part`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="values" | Schema未设默认；装配/运行时默认见语义说明 | 引用分量；导航支持value/from/to/level及modes的mode，期间事实只接受固定事实part并按kind校验。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "values" | 维度多选值集合。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c745768656e2f70726f706572746965732f6f70"></a>

### `@dimensionFilter.defaultWhen.op`

Schema位置：`#/definitions/dimensionFilter/properties/defaultWhen/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="containsAny" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "containsAny" | 来源集合至少包含一个给定值。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c745768656e2f70726f706572746965732f76616c756573"></a>

### `@dimensionFilter.defaultWhen.values`

Schema位置：`#/definitions/dimensionFilter/properties/defaultWhen/properties/values`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; maxItems=1000 | Schema未设默认；装配/运行时默认见语义说明 | 集合比较的同类型字面量，不能与单值value混用。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c745768656e2f70726f706572746965732f76616c7565732f6974656d73"></a>

### `@dimensionFilter.defaultWhen.values[]`

Schema位置：`#/definitions/dimensionFilter/properties/defaultWhen/properties/values/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f696e697469616c506172616d"></a>

### `@dimensionFilter.initialParam`

Schema位置：`#/definitions/dimensionFilter/properties/initialParam`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只初始化筛选状态的维度参数id。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f686965726172636879"></a>

### `@dimensionFilter.hierarchy`

Schema位置：`#/definitions/dimensionFilter/properties/hierarchy`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=2 | Schema未设默认；装配/运行时默认见语义说明 | 显式层级维度定义。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6869657261726368792f6974656d73"></a>

### `@dimensionFilter.hierarchy[]`

Schema位置：`#/definitions/dimensionFilter/properties/hierarchy/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","dimension"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6869657261726368792f6974656d732f70726f706572746965732f6964"></a>

### `@dimensionFilter.hierarchy[].id`

Schema位置：`#/definitions/dimensionFilter/properties/hierarchy/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6869657261726368792f6974656d732f70726f706572746965732f64696d656e73696f6e"></a>

### `@dimensionFilter.hierarchy[].dimension`

Schema位置：`#/definitions/dimensionFilter/properties/hierarchy/items/properties/dimension`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 筛选维度语义或维度字段绑定；不隐式等于queryField。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6869657261726368792f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@dimensionFilter.hierarchy[].label`

Schema位置：`#/definitions/dimensionFilter/properties/hierarchy/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f64656661756c744c6576656c"></a>

### `@dimensionFilter.defaultLevel`

Schema位置：`#/definitions/dimensionFilter/properties/defaultLevel`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 初始层级id，须存在于hierarchy。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f646570656e64734f6e"></a>

### `@dimensionFilter.dependsOn`

Schema位置：`#/definitions/dimensionFilter/properties/dependsOn`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 级联依赖的维度筛选器id，不能形成环。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f73656c656374696f6e"></a>

### `@dimensionFilter.selection`

Schema位置：`#/definitions/dimensionFilter/properties/selection`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["mode"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 单/多选及必选基数；required恰好一个值。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f73656c656374696f6e2f70726f706572746965732f6d6f6465"></a>

### `@dimensionFilter.selection.mode`

Schema位置：`#/definitions/dimensionFilter/properties/selection/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["single","multiple"] | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "single" | 至多选择一个值。 |
| "multiple" | 保留多个显式值，required仍要求恰好一个。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f73656c656374696f6e2f70726f706572746965732f7265717569726564"></a>

### `@dimensionFilter.selection.required`

Schema位置：`#/definitions/dimensionFilter/properties/selection/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f73656c656374696f6e2f70726f706572746965732f616c6c4265686176696f72"></a>

### `@dimensionFilter.selection.allBehavior`

Schema位置：`#/definitions/dimensionFilter/properties/selection/properties/allBehavior`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["values","unrestricted"] | Schema未设默认；装配/运行时默认见语义说明 | 全选保留实际选择；仅穷尽封闭多选枚举可省动态谓词。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "values" | 完整传递已选值集合。 |
| "unrestricted" | 穷尽有效封闭枚举全部选中时省略动态维度谓词。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e64696461746573"></a>

### `@dimensionFilter.candidates`

Schema位置：`#/definitions/dimensionFilter/properties/candidates`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["dataSource","valueField"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 6.90：从页面数据源完整结果读取候选，与固定 options 互斥。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465732f70726f706572746965732f64617461536f75726365"></a>

### `@dimensionFilter.candidates.dataSource`

Schema位置：`#/definitions/dimensionFilter/properties/candidates/properties/dataSource`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 候选来源的页面数据源 ID，支持 inline/query，不能消费自身筛选。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465732f70726f706572746965732f76616c75654669656c64"></a>

### `@dimensionFilter.candidates.valueField`

Schema位置：`#/definitions/dimensionFilter/properties/candidates/properties/valueField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定值引用的已声明标量输出字段 ID；完整读取后去重。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465732f70726f706572746965732f6c6162656c4669656c64"></a>

### `@dimensionFilter.candidates.labelField`

Schema位置：`#/definitions/dimensionFilter/properties/candidates/properties/labelField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 可选显示名输出字段 ID，省略时显示稳定值。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465732f70726f706572746965732f706172656e744669656c64"></a>

### `@dimensionFilter.candidates.parentField`

Schema位置：`#/definitions/dimensionFilter/properties/candidates/properties/parentField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | tree 必填的父节点值输出字段 ID；根节点为空。声明 levelField 时父节点必须位于紧邻上一层。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465732f70726f706572746965732f6c6576656c4669656c64"></a>

### `@dimensionFilter.candidates.levelField`

Schema位置：`#/definitions/dimensionFilter/properties/candidates/properties/levelField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 内联候选行中保存 hierarchy 层级 ID 的字符串输出字段。仅用于单选结构树，查询以相同层级 ID 查找 levelQueryFields。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6f7074696f6e73"></a>

### `@dimensionFilter.options`

Schema位置：`#/definitions/dimensionFilter/properties/options`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1; maxItems=1000 | Schema未设默认；装配/运行时默认见语义说明 | 创作期确认的穷尽枚举；不请求候选网关，不作权限失败回退。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6f7074696f6e732f6974656d73"></a>

### `@dimensionFilter.options[]`

Schema位置：`#/definitions/dimensionFilter/properties/options/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["value","label"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f76616c7565"></a>

### `@dimensionFilter.options[].value`

Schema位置：`#/definitions/dimensionFilter/properties/options/items/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@dimensionFilter.options[].label`

Schema位置：`#/definitions/dimensionFilter/properties/options/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f64697361626c6564"></a>

### `@dimensionFilter.options[].disabled`

Schema位置：`#/definitions/dimensionFilter/properties/options/items/properties/disabled`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 不可选且不能作为默认值，不计入全选集合。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f7472656553656c656374696f6e"></a>

### `@dimensionFilter.treeSelection`

Schema位置：`#/definitions/dimensionFilter/properties/treeSelection`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["level","descendants","independent","leaf"] | Schema未设默认；装配/运行时默认见语义说明 | level保留6.37层级树；6.43普通树支持descendants、independent、leaf。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "level" | 层级维度的层级部分。 |
| "descendants" | 普通树父节点选择自身及可选后代；保留旧路径树默认行为。 |
| "independent" | 普通树父子分别选择，单选替换一个稳定值。 |
| "leaf" | 普通树只选择叶子；多选父节点批量作用于叶子。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f73656172636861626c65"></a>

### `@dimensionFilter.searchable`

Schema位置：`#/definitions/dimensionFilter/properties/searchable`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.43本地搜索开关，默认true；不提交筛选。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e64696461746557696e646f77"></a>

### `@dimensionFilter.candidateWindow`

Schema位置：`#/definitions/dimensionFilter/properties/candidateWindow`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["unit","n","includeCurrent"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | V2候选必须携带12个日历月闭区间及完整上下文，不能降级旧维度端口。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e64696461746557696e646f772f70726f706572746965732f756e6974"></a>

### `@dimensionFilter.candidateWindow.unit`

Schema位置：`#/definitions/dimensionFilter/properties/candidateWindow/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="month" | Schema未设默认；装配/运行时默认见语义说明 | 展示单位，不自动改变数值刻度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e64696461746557696e646f772f70726f706572746965732f6e"></a>

### `@dimensionFilter.candidateWindow.n`

Schema位置：`#/definitions/dimensionFilter/properties/candidateWindow/properties/n`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支必填 | const=12 | Schema未设默认；装配/运行时默认见语义说明 | 相对时间的周期数量。 |

| 允许值 | 解释与适用条件 |
|---|---|
| 12 | 用于选择@dimensionFilter.candidateWindow.n分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e64696461746557696e646f772f70726f706572746965732f696e636c75646543757272656e74"></a>

### `@dimensionFilter.candidateWindow.includeCurrent`

Schema位置：`#/definitions/dimensionFilter/properties/candidateWindow/properties/includeCurrent`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 相对时间范围是否包含当前周期。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e64696461746557696e646f772f70726f706572746965732f616e63686f7246616374"></a>

### `@dimensionFilter.candidateWindow.anchorFact`

Schema位置：`#/definitions/dimensionFilter/properties/candidateWindow/properties/anchorFact`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 可信具名期间事实的latest作为月份锚点；省略使用同次时钟。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465436f6e74657874"></a>

### `@dimensionFilter.candidateContext`

Schema位置：`#/definitions/dimensionFilter/properties/candidateContext`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["filterIds","reconcile"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 候选依赖与可信候选到达后的协调策略。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465436f6e746578742f70726f706572746965732f66696c746572496473"></a>

### `@dimensionFilter.candidateContext.filterIds`

Schema位置：`#/definitions/dimensionFilter/properties/candidateContext/properties/filterIds`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 维度及已应用期间依赖，合并旧dependsOn后检环。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465436f6e746578742f70726f706572746965732f66696c7465724964732f6974656d73"></a>

### `@dimensionFilter.candidateContext.filterIds[]`

Schema位置：`#/definitions/dimensionFilter/properties/candidateContext/properties/filterIds/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c7465722f70726f706572746965732f63616e646964617465436f6e746578742f70726f706572746965732f7265636f6e63696c65"></a>

### `@dimensionFilter.candidateContext.reconcile`

Schema位置：`#/definitions/dimensionFilter/properties/candidateContext/properties/reconcile`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["clear","intersection"] | Schema未设默认；装配/运行时默认见语义说明 | clear递归清理；6.125 起仅排除消费的可选动态条件保留选值。intersection等待完整可信候选取交集。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "clear" | 上游变化清值并遵循确认规则；6.125 起仅排除消费的可选动态条件更新候选但保留选择。 |
| "intersection" | 新完整可信候选就绪后保留交集；空交集保持门禁。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c746572"></a>

### `@timeRangeFilter`

Schema位置：`#/definitions/timeRangeFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f68696e74"></a>

### `@timeRangeFilter.hint`

Schema位置：`#/definitions/timeRangeFilter/properties/hint`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | TextValue筛选提示，可引用参数和已应用筛选，缺值省略。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f68696e742f616c6c4f662f30"></a>

### `@timeRangeFilter.hint · allOf[0]`

Schema位置：`#/definitions/timeRangeFilter/properties/hint/allOf/0`。目标：[#/definitions/textValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f66"></a>

### `@timeRangeFilter.clearOnChangeOf`

Schema位置：`#/definitions/timeRangeFilter/properties/clearOnChangeOf`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 依赖变化的原子失效清理；不添加候选端口约束。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f662f6974656d73"></a>

### `@timeRangeFilter.clearOnChangeOf[]`

Schema位置：`#/definitions/timeRangeFilter/properties/clearOnChangeOf/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6964"></a>

### `@timeRangeFilter.id`

Schema位置：`#/definitions/timeRangeFilter/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f75726c506172616d73"></a>

### `@timeRangeFilter.urlParams`

Schema位置：`#/definitions/timeRangeFilter/properties/urlParams`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 页面参数/筛选输入对应的公开URL键映射。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f76616c7565"></a>

### `@timeRangeFilter.urlParams.value`

Schema位置：`#/definitions/timeRangeFilter/properties/urlParams/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f66726f6d"></a>

### `@timeRangeFilter.urlParams.from`

Schema位置：`#/definitions/timeRangeFilter/properties/urlParams/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f746f"></a>

### `@timeRangeFilter.urlParams.to`

Schema位置：`#/definitions/timeRangeFilter/properties/urlParams/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f6c6576656c"></a>

### `@timeRangeFilter.urlParams.level`

Schema位置：`#/definitions/timeRangeFilter/properties/urlParams/properties/level`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前层级或层级绑定部分。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f74797065"></a>

### `@timeRangeFilter.type`

Schema位置：`#/definitions/timeRangeFilter/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="timeRange" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "timeRange" | 用于选择@timeRangeFilter.type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d696e"></a>

### `@timeRangeFilter.min`

Schema位置：`#/definitions/timeRangeFilter/properties/min`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 量表下界。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6178"></a>

### `@timeRangeFilter.max`

Schema位置：`#/definitions/timeRangeFilter/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f626c6f636b656452616e676573"></a>

### `@timeRangeFilter.blockedRanges`

Schema位置：`#/definitions/timeRangeFilter/properties/blockedRanges`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 完整范围与任一禁选区间相交即拒绝，不静默截断。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f626c6f636b656452616e6765732f6974656d73"></a>

### `@timeRangeFilter.blockedRanges[]`

Schema位置：`#/definitions/timeRangeFilter/properties/blockedRanges/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["from","to"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f626c6f636b656452616e6765732f6974656d732f70726f706572746965732f66726f6d"></a>

### `@timeRangeFilter.blockedRanges[].from`

Schema位置：`#/definitions/timeRangeFilter/properties/blockedRanges/items/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f626c6f636b656452616e6765732f6974656d732f70726f706572746965732f746f"></a>

### `@timeRangeFilter.blockedRanges[].to`

Schema位置：`#/definitions/timeRangeFilter/properties/blockedRanges/items/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f617661696c6162696c697479"></a>

### `@timeRangeFilter.availability`

Schema位置：`#/definitions/timeRangeFilter/properties/availability`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["fact","max"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 具名可信期间事实；initial与default/initialParam互斥，max独立校验。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f66616374"></a>

### `@timeRangeFilter.availability.fact`

Schema位置：`#/definitions/timeRangeFilter/properties/availability/properties/fact`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只用于IOC facts.value及availability；从可信displayInputs源读取，不从URL或Page数据推断。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f696e697469616c"></a>

### `@timeRangeFilter.availability.initial`

Schema位置：`#/definitions/timeRangeFilter/properties/availability/properties/initial`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 与声明查询条件匹配的内嵌初始行。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f6d6178"></a>

### `@timeRangeFilter.availability.max`

Schema位置：`#/definitions/timeRangeFilter/properties/availability/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f626c6f636b4d697373696e67"></a>

### `@timeRangeFilter.availability.blockMissing`

Schema位置：`#/definitions/timeRangeFilter/properties/availability/properties/blockMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | const=true | Schema未设默认；装配/运行时默认见语义说明 | 仅显式true时禁选missingRanges；缺数默认仍可查询空结果。 |

| 允许值 | 解释与适用条件 |
|---|---|
| true | 用于选择@timeRangeFilter.availability.blockMissing分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64697361626c65467574757265"></a>

### `@timeRangeFilter.disableFuture`

Schema位置：`#/definitions/timeRangeFilter/properties/disableFuture`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 默认保持禁止未来期间；显式false取消该项限制，仍受min/max/可信期间及禁选范围约束。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f646973706c6179"></a>

### `@timeRangeFilter.display`

Schema位置：`#/definitions/timeRangeFilter/properties/display`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["period","modes"] | Schema未设默认；装配/运行时默认见语义说明 | 当前筛选器的受控输入显示方式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "period" | 时间窗口：基准所在完整周期；offset按指定unit移动周期。 |
| "modes" | 显式日/月/ISO周模式范围，不与period或initialParam混用。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f706572696f644d6f646573"></a>

### `@timeRangeFilter.periodModes`

Schema位置：`#/definitions/timeRangeFilter/properties/periodModes`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 6.41：自然期间可选模式，非空且不重复；默认和参数初始模式须在列表内；单模式隐藏切换栏。与 display=modes 的日/月/ISO周列表无关。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f706572696f644d6f6465732f6974656d73"></a>

### `@timeRangeFilter.periodModes[]`

Schema位置：`#/definitions/timeRangeFilter/properties/periodModes/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | enum=["year","quarter","month","last12Months"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "year" | 年粒度。 |
| "quarter" | 季度粒度。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "last12Months" | 当前月之前十二个完整月份，显示只读范围。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f646573"></a>

### `@timeRangeFilter.modes`

Schema位置：`#/definitions/timeRangeFilter/properties/modes`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1; maxItems=3 | Schema未设默认；装配/运行时默认见语义说明 | day/month/isoWeek有序闭集，各模式必须有合法默认范围，运行时原子保存mode/from/to。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f6465732f6974656d73"></a>

### `@timeRangeFilter.modes[]`

Schema位置：`#/definitions/timeRangeFilter/properties/modes/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","default"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f6465732f6974656d732f70726f706572746965732f6964"></a>

### `@timeRangeFilter.modes[].id`

Schema位置：`#/definitions/timeRangeFilter/properties/modes/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["day","month","isoWeek"] | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "day" | YYYY-MM-DD日范围及匹配静态day查询。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "isoWeek" | 同一ISO周的周一至周日，ISO所属年由日历计算；未知私有周码拒绝。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f6465732f6974656d732f70726f706572746965732f64656661756c74"></a>

### `@timeRangeFilter.modes[].default`

Schema位置：`#/definitions/timeRangeFilter/properties/modes/items/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f6465732f6974656d732f70726f706572746965732f64656661756c742f616e794f662f30"></a>

### `@timeRangeFilter.modes[].default · anyOf[0]`

Schema位置：`#/definitions/timeRangeFilter/properties/modes/items/properties/default/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["from","to"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f6465732f6974656d732f70726f706572746965732f64656661756c742f616e794f662f302f70726f706572746965732f66726f6d"></a>

### `@timeRangeFilter.modes[].default · anyOf[0].from`

Schema位置：`#/definitions/timeRangeFilter/properties/modes/items/properties/default/anyOf/0/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f6465732f6974656d732f70726f706572746965732f64656661756c742f616e794f662f302f70726f706572746965732f746f"></a>

### `@timeRangeFilter.modes[].default · anyOf[0].to`

Schema位置：`#/definitions/timeRangeFilter/properties/modes/items/properties/default/anyOf/0/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6d6f6465732f6974656d732f70726f706572746965732f64656661756c742f616e794f662f31"></a>

### `@timeRangeFilter.modes[].default · anyOf[1]`

Schema位置：`#/definitions/timeRangeFilter/properties/modes/items/properties/default/anyOf/1`。目标：[#/definitions/relativeTimeExpression](filters.md#schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/relativeTimeExpression | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e"></a>

### `@relativeTimeExpression`

Schema位置：`#/definitions/relativeTimeExpression`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["unit","range","includeCurrent"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f756e6974"></a>

### `@relativeTimeExpression.unit`

Schema位置：`#/definitions/relativeTimeExpression/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["day","week","month","quarter","year"] | Schema未设默认；装配/运行时默认见语义说明 | 展示单位，不自动改变数值刻度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "day" | YYYY-MM-DD日范围及匹配静态day查询。 |
| "week" | 周粒度。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "quarter" | 季度粒度。 |
| "year" | 年粒度。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e6765"></a>

### `@relativeTimeExpression.range`

Schema位置：`#/definitions/relativeTimeExpression/properties/range`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控范围结构。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e67652f6f6e654f662f30"></a>

### `@relativeTimeExpression.range · oneOf[0]`

Schema位置：`#/definitions/relativeTimeExpression/properties/range/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind","n"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e67652f6f6e654f662f302f70726f706572746965732f6b696e64"></a>

### `@relativeTimeExpression.range · oneOf[0].kind`

Schema位置：`#/definitions/relativeTimeExpression/properties/range/oneOf/0/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="lastN" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "lastN" | 含基准期的最近N期；时间参数窗口按自身日期/月精度计数。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e67652f6f6e654f662f302f70726f706572746965732f6e"></a>

### `@relativeTimeExpression.range · oneOf[0].n`

Schema位置：`#/definitions/relativeTimeExpression/properties/range/oneOf/0/properties/n`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "integer" | 本分支必填 | minimum=1; maximum=9007199254740991 | Schema未设默认；装配/运行时默认见语义说明 | 相对时间的周期数量。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e67652f6f6e654f662f31"></a>

### `@relativeTimeExpression.range · oneOf[1]`

Schema位置：`#/definitions/relativeTimeExpression/properties/range/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e67652f6f6e654f662f312f70726f706572746965732f6b696e64"></a>

### `@relativeTimeExpression.range · oneOf[1].kind`

Schema位置：`#/definitions/relativeTimeExpression/properties/range/oneOf/1/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="previousComplete" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "previousComplete" | 用于选择@relativeTimeExpression.range · oneOf[1].kind分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e67652f6f6e654f662f32"></a>

### `@relativeTimeExpression.range · oneOf[2]`

Schema位置：`#/definitions/relativeTimeExpression/properties/range/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["kind"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f72616e67652f6f6e654f662f322f70726f706572746965732f6b696e64"></a>

### `@relativeTimeExpression.range · oneOf[2].kind`

Schema位置：`#/definitions/relativeTimeExpression/properties/range/oneOf/2/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="currentToDate" | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "currentToDate" | 用于选择@relativeTimeExpression.range · oneOf[2].kind分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f696e636c75646543757272656e74"></a>

### `@relativeTimeExpression.includeCurrent`

Schema位置：`#/definitions/relativeTimeExpression/properties/includeCurrent`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 相对时间范围是否包含当前周期。 |

<a id="schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e2f70726f706572746965732f616e63686f72"></a>

### `@relativeTimeExpression.anchor`

Schema位置：`#/definitions/relativeTimeExpression/properties/anchor`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 相对时间计算所用的日历锚点。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c744d6f6465"></a>

### `@timeRangeFilter.defaultMode`

Schema位置：`#/definitions/timeRangeFilter/properties/defaultMode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["day","month","isoWeek"] | Schema未设默认；装配/运行时默认见语义说明 | 首次无URL输入时使用的已配置模式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "day" | YYYY-MM-DD日范围及匹配静态day查询。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "isoWeek" | 同一ISO周的周一至周日，ISO所属年由日历计算；未知私有周码拒绝。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f70726573657473"></a>

### `@timeRangeFilter.presets`

Schema位置：`#/definitions/timeRangeFilter/properties/presets`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 快捷范围按同次时钟或显式anchor解析，不改变已应用值直至合法提交。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f707265736574732f6974656d73"></a>

### `@timeRangeFilter.presets[]`

Schema位置：`#/definitions/timeRangeFilter/properties/presets/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","label","range"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f6964"></a>

### `@timeRangeFilter.presets[].id`

Schema位置：`#/definitions/timeRangeFilter/properties/presets/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@timeRangeFilter.presets[].label`

Schema位置：`#/definitions/timeRangeFilter/properties/presets/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f72616e6765"></a>

### `@timeRangeFilter.presets[].range`

Schema位置：`#/definitions/timeRangeFilter/properties/presets/items/properties/range`。目标：[#/definitions/relativeTimeExpression](filters.md#schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/relativeTimeExpression | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控范围结构。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f696e697469616c4d6f6465"></a>

### `@timeRangeFilter.initialMode`

Schema位置：`#/definitions/timeRangeFilter/properties/initialMode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["year","quarter","month"] | Schema未设默认；装配/运行时默认见语义说明 | 参数初始化期间筛选时显式选择自然年、自然季度或自然月；参数区间必须恰好覆盖该完整期间。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "year" | 年粒度。 |
| "quarter" | 季度粒度。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f6c6162656c"></a>

### `@timeRangeFilter.label`

Schema位置：`#/definitions/timeRangeFilter/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f707265636973696f6e"></a>

### `@timeRangeFilter.precision`

Schema位置：`#/definitions/timeRangeFilter/properties/precision`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["month","date","datetime"] | Schema未设默认；装配/运行时默认见语义说明 | 显示精度，不改原始数据。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |
| "datetime" | 带时间部分的日期时间字段。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f696e697469616c506172616d"></a>

### `@timeRangeFilter.initialParam`

Schema位置：`#/definitions/timeRangeFilter/properties/initialParam`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只初始化筛选状态的维度参数id。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f7265717569726564"></a>

### `@timeRangeFilter.required`

Schema位置：`#/definitions/timeRangeFilter/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f76697369626c65"></a>

### `@timeRangeFilter.visible`

Schema位置：`#/definitions/timeRangeFilter/properties/visible`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示状态声明。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f76697369626c655768656e"></a>

### `@timeRangeFilter.visibleWhen`

Schema位置：`#/definitions/timeRangeFilter/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@timeRangeFilter.visibleWhen · allOf[0]`

Schema位置：`#/definitions/timeRangeFilter/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c74"></a>

### `@timeRangeFilter.default`

Schema位置：`#/definitions/timeRangeFilter/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f30"></a>

### `@timeRangeFilter.default · anyOf[0]`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | enum=["today","last7d","last30d","last90d"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "today" | 以当前日为锚的今天范围。 |
| "last7d" | 受控最近7日快捷范围。 |
| "last30d" | 受控最近30日快捷范围。 |
| "last90d" | 受控最近90日快捷范围。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f31"></a>

### `@timeRangeFilter.default · anyOf[1]`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["from","to"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f312f70726f706572746965732f66726f6d"></a>

### `@timeRangeFilter.default · anyOf[1].from`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/1/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f312f70726f706572746965732f746f"></a>

### `@timeRangeFilter.default · anyOf[1].to`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/1/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f32"></a>

### `@timeRangeFilter.default · anyOf[2]`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/2`。目标：[#/definitions/relativeTimeExpression](filters.md#schema-232f646566696e6974696f6e732f72656c617469766554696d6545787072657373696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/relativeTimeExpression | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f33"></a>

### `@timeRangeFilter.default · anyOf[3]`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/3`。目标：[#/definitions/periodSelection](filters.md#schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/periodSelection | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e"></a>

### `@periodSelection`

Schema位置：`#/definitions/periodSelection`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f30"></a>

### `@periodSelection · anyOf[0]`

Schema位置：`#/definitions/periodSelection/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["mode"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f302f70726f706572746965732f6d6f6465"></a>

### `@periodSelection · anyOf[0].mode`

Schema位置：`#/definitions/periodSelection/anyOf/0/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["year","quarter","month"] | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "year" | 年粒度。 |
| "quarter" | 季度粒度。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f302f70726f706572746965732f76616c7565"></a>

### `@periodSelection · anyOf[0].value`

Schema位置：`#/definitions/periodSelection/anyOf/0/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f31"></a>

### `@periodSelection · anyOf[1]`

Schema位置：`#/definitions/periodSelection/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["mode"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f312f70726f706572746965732f6d6f6465"></a>

### `@periodSelection · anyOf[1].mode`

Schema位置：`#/definitions/periodSelection/anyOf/1/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="last12Months" | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "last12Months" | 用于选择@periodSelection · anyOf[1].mode分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f32"></a>

### `@periodSelection · anyOf[2]`

Schema位置：`#/definitions/periodSelection/anyOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["mode","finalizationName"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f322f70726f706572746965732f6d6f6465"></a>

### `@periodSelection · anyOf[2].mode`

Schema位置：`#/definitions/periodSelection/anyOf/2/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["year","quarter","month","last12Months"] | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "year" | 年粒度。 |
| "quarter" | 季度粒度。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "last12Months" | 定稿日期所在月及之前共十二个完整月，保留已应用窗口。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f322f70726f706572746965732f66696e616c697a6174696f6e4e616d65"></a>

### `@periodSelection · anyOf[2].finalizationName`

Schema位置：`#/definitions/periodSelection/anyOf/2/properties/finalizationName`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 按名称查询默认日期；失败用当前日期，用户可改。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f322f70726f706572746965732f66696e616c697a6174696f6e4e616d652f616e794f662f30"></a>

### `@periodSelection · anyOf[2].finalizationName · anyOf[0]`

Schema位置：`#/definitions/periodSelection/anyOf/2/properties/finalizationName/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | minLength=1; pattern="\\S" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f322f70726f706572746965732f66696e616c697a6174696f6e4e616d652f616e794f662f31"></a>

### `@periodSelection · anyOf[2].finalizationName · anyOf[1]`

Schema位置：`#/definitions/periodSelection/anyOf/2/properties/finalizationName/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 独立分支（不合并required） | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e2f616e794f662f322f70726f706572746965732f66696e616c697a6174696f6e4e616d652f616e794f662f312f6974656d73"></a>

### `@periodSelection · anyOf[2].finalizationName · anyOf[1][]`

Schema位置：`#/definitions/periodSelection/anyOf/2/properties/finalizationName/anyOf/1/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | minLength=1; pattern="\\S" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f34"></a>

### `@timeRangeFilter.default · anyOf[4]`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/4`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["finalizationName"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d6552616e676546696c7465722f70726f706572746965732f64656661756c742f616e794f662f342f70726f706572746965732f66696e616c697a6174696f6e4e616d65"></a>

### `@timeRangeFilter.default · anyOf[4].finalizationName`

Schema位置：`#/definitions/timeRangeFilter/properties/default/anyOf/4/properties/finalizationName`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1; pattern="\\S" | Schema未设默认；装配/运行时默认见语义说明 | 按名称查询默认日期；失败用当前日期，用户可改。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c746572"></a>

### `@timePointFilter`

Schema位置：`#/definitions/timePointFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type","granularity"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f68696e74"></a>

### `@timePointFilter.hint`

Schema位置：`#/definitions/timePointFilter/properties/hint`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | TextValue筛选提示，可引用参数和已应用筛选，缺值省略。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f68696e742f616c6c4f662f30"></a>

### `@timePointFilter.hint · allOf[0]`

Schema位置：`#/definitions/timePointFilter/properties/hint/allOf/0`。目标：[#/definitions/textValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f66"></a>

### `@timePointFilter.clearOnChangeOf`

Schema位置：`#/definitions/timePointFilter/properties/clearOnChangeOf`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 依赖变化的原子失效清理；不添加候选端口约束。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f662f6974656d73"></a>

### `@timePointFilter.clearOnChangeOf[]`

Schema位置：`#/definitions/timePointFilter/properties/clearOnChangeOf/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f6964"></a>

### `@timePointFilter.id`

Schema位置：`#/definitions/timePointFilter/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f75726c506172616d73"></a>

### `@timePointFilter.urlParams`

Schema位置：`#/definitions/timePointFilter/properties/urlParams`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 页面参数/筛选输入对应的公开URL键映射。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f76616c7565"></a>

### `@timePointFilter.urlParams.value`

Schema位置：`#/definitions/timePointFilter/properties/urlParams/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f66726f6d"></a>

### `@timePointFilter.urlParams.from`

Schema位置：`#/definitions/timePointFilter/properties/urlParams/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f746f"></a>

### `@timePointFilter.urlParams.to`

Schema位置：`#/definitions/timePointFilter/properties/urlParams/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f6c6576656c"></a>

### `@timePointFilter.urlParams.level`

Schema位置：`#/definitions/timePointFilter/properties/urlParams/properties/level`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前层级或层级绑定部分。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f74797065"></a>

### `@timePointFilter.type`

Schema位置：`#/definitions/timePointFilter/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="timePoint" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "timePoint" | 用于选择@timePointFilter.type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f6c6162656c"></a>

### `@timePointFilter.label`

Schema位置：`#/definitions/timePointFilter/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f76697369626c65"></a>

### `@timePointFilter.visible`

Schema位置：`#/definitions/timePointFilter/properties/visible`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示状态声明。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f6d696e"></a>

### `@timePointFilter.min`

Schema位置：`#/definitions/timePointFilter/properties/min`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 量表下界。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f6d6178"></a>

### `@timePointFilter.max`

Schema位置：`#/definitions/timePointFilter/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f626c6f636b656452616e676573"></a>

### `@timePointFilter.blockedRanges`

Schema位置：`#/definitions/timePointFilter/properties/blockedRanges`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 完整范围与任一禁选区间相交即拒绝，不静默截断。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f626c6f636b656452616e6765732f6974656d73"></a>

### `@timePointFilter.blockedRanges[]`

Schema位置：`#/definitions/timePointFilter/properties/blockedRanges/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["from","to"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f626c6f636b656452616e6765732f6974656d732f70726f706572746965732f66726f6d"></a>

### `@timePointFilter.blockedRanges[].from`

Schema位置：`#/definitions/timePointFilter/properties/blockedRanges/items/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f626c6f636b656452616e6765732f6974656d732f70726f706572746965732f746f"></a>

### `@timePointFilter.blockedRanges[].to`

Schema位置：`#/definitions/timePointFilter/properties/blockedRanges/items/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f617661696c6162696c697479"></a>

### `@timePointFilter.availability`

Schema位置：`#/definitions/timePointFilter/properties/availability`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["fact","max"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 具名可信期间事实；initial与default/initialParam互斥，max独立校验。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f66616374"></a>

### `@timePointFilter.availability.fact`

Schema位置：`#/definitions/timePointFilter/properties/availability/properties/fact`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只用于IOC facts.value及availability；从可信displayInputs源读取，不从URL或Page数据推断。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f696e697469616c"></a>

### `@timePointFilter.availability.initial`

Schema位置：`#/definitions/timePointFilter/properties/availability/properties/initial`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 与声明查询条件匹配的内嵌初始行。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f6d6178"></a>

### `@timePointFilter.availability.max`

Schema位置：`#/definitions/timePointFilter/properties/availability/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f626c6f636b4d697373696e67"></a>

### `@timePointFilter.availability.blockMissing`

Schema位置：`#/definitions/timePointFilter/properties/availability/properties/blockMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | const=true | Schema未设默认；装配/运行时默认见语义说明 | 仅显式true时禁选missingRanges；缺数默认仍可查询空结果。 |

| 允许值 | 解释与适用条件 |
|---|---|
| true | 用于选择@timePointFilter.availability.blockMissing分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f76697369626c655768656e"></a>

### `@timePointFilter.visibleWhen`

Schema位置：`#/definitions/timePointFilter/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@timePointFilter.visibleWhen · allOf[0]`

Schema位置：`#/definitions/timePointFilter/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f6772616e756c6172697479"></a>

### `@timePointFilter.granularity`

Schema位置：`#/definitions/timePointFilter/properties/granularity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["month","date"] | Schema未设默认；装配/运行时默认见语义说明 | 时间值的粒度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f64697361626c65467574757265"></a>

### `@timePointFilter.disableFuture`

Schema位置：`#/definitions/timePointFilter/properties/disableFuture`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 为true时，按本地当前月份／日期限制选择、输入及初始化；当前期间包含在内。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f7265717569726564"></a>

### `@timePointFilter.required`

Schema位置：`#/definitions/timePointFilter/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f64656661756c74"></a>

### `@timePointFilter.default`

Schema位置：`#/definitions/timePointFilter/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f64656661756c742f616e794f662f30"></a>

### `@timePointFilter.default · anyOf[0]`

Schema位置：`#/definitions/timePointFilter/properties/default/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f64656661756c742f616e794f662f31"></a>

### `@timePointFilter.default · anyOf[1]`

Schema位置：`#/definitions/timePointFilter/properties/default/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["finalizationName"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f64656661756c742f616e794f662f312f70726f706572746965732f66696e616c697a6174696f6e4e616d65"></a>

### `@timePointFilter.default · anyOf[1].finalizationName`

Schema位置：`#/definitions/timePointFilter/properties/default/anyOf/1/properties/finalizationName`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1; pattern="\\S" | Schema未设默认；装配/运行时默认见语义说明 | 按名称查询默认日期；失败用当前日期，用户可改。 |

<a id="schema-232f646566696e6974696f6e732f74696d65506f696e7446696c7465722f70726f706572746965732f696e697469616c506172616d"></a>

### `@timePointFilter.initialParam`

Schema位置：`#/definitions/timePointFilter/properties/initialParam`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 初值取自一个单点 times 参数；与 default 互斥，打开后仍可在页内改。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c746572"></a>

### `@booleanFilter`

Schema位置：`#/definitions/booleanFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f68696e74"></a>

### `@booleanFilter.hint`

Schema位置：`#/definitions/booleanFilter/properties/hint`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | TextValue筛选提示，可引用参数和已应用筛选，缺值省略。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f68696e742f616c6c4f662f30"></a>

### `@booleanFilter.hint · allOf[0]`

Schema位置：`#/definitions/booleanFilter/properties/hint/allOf/0`。目标：[#/definitions/textValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f66"></a>

### `@booleanFilter.clearOnChangeOf`

Schema位置：`#/definitions/booleanFilter/properties/clearOnChangeOf`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 依赖变化的原子失效清理；不添加候选端口约束。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f662f6974656d73"></a>

### `@booleanFilter.clearOnChangeOf[]`

Schema位置：`#/definitions/booleanFilter/properties/clearOnChangeOf/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f6964"></a>

### `@booleanFilter.id`

Schema位置：`#/definitions/booleanFilter/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f75726c506172616d73"></a>

### `@booleanFilter.urlParams`

Schema位置：`#/definitions/booleanFilter/properties/urlParams`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 页面参数/筛选输入对应的公开URL键映射。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f76616c7565"></a>

### `@booleanFilter.urlParams.value`

Schema位置：`#/definitions/booleanFilter/properties/urlParams/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f66726f6d"></a>

### `@booleanFilter.urlParams.from`

Schema位置：`#/definitions/booleanFilter/properties/urlParams/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f746f"></a>

### `@booleanFilter.urlParams.to`

Schema位置：`#/definitions/booleanFilter/properties/urlParams/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f6c6576656c"></a>

### `@booleanFilter.urlParams.level`

Schema位置：`#/definitions/booleanFilter/properties/urlParams/properties/level`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前层级或层级绑定部分。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f74797065"></a>

### `@booleanFilter.type`

Schema位置：`#/definitions/booleanFilter/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="boolean" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "boolean" | 布尔值；false是显式取值。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f6f766572726964657346696c74657273"></a>

### `@booleanFilter.overridesFilters`

Schema位置：`#/definitions/booleanFilter/properties/overridesFilters`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 6.84：勾选时以替代条件覆盖这些维度筛选的执行投影，保留原选择供取消后恢复。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f6f766572726964657346696c746572732f6974656d73"></a>

### `@booleanFilter.overridesFilters[]`

Schema位置：`#/definitions/booleanFilter/properties/overridesFilters/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f6c6162656c"></a>

### `@booleanFilter.label`

Schema位置：`#/definitions/booleanFilter/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f76697369626c65"></a>

### `@booleanFilter.visible`

Schema位置：`#/definitions/booleanFilter/properties/visible`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示状态声明。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f76697369626c655768656e"></a>

### `@booleanFilter.visibleWhen`

Schema位置：`#/definitions/booleanFilter/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@booleanFilter.visibleWhen · allOf[0]`

Schema位置：`#/definitions/booleanFilter/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f656e61626c65645768656e"></a>

### `@booleanFilter.enabledWhen`

Schema位置：`#/definitions/booleanFilter/properties/enabledWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 可见入口的执行条件；执行时重新判定。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f656e61626c65645768656e2f616c6c4f662f30"></a>

### `@booleanFilter.enabledWhen · allOf[0]`

Schema位置：`#/definitions/booleanFilter/properties/enabledWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f626f6f6c65616e46696c7465722f70726f706572746965732f64656661756c74"></a>

### `@booleanFilter.default`

Schema位置：`#/definitions/booleanFilter/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c746572"></a>

### `@numberRangeFilter`

Schema位置：`#/definitions/numberRangeFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f68696e74"></a>

### `@numberRangeFilter.hint`

Schema位置：`#/definitions/numberRangeFilter/properties/hint`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | TextValue筛选提示，可引用参数和已应用筛选，缺值省略。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f68696e742f616c6c4f662f30"></a>

### `@numberRangeFilter.hint · allOf[0]`

Schema位置：`#/definitions/numberRangeFilter/properties/hint/allOf/0`。目标：[#/definitions/textValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f66"></a>

### `@numberRangeFilter.clearOnChangeOf`

Schema位置：`#/definitions/numberRangeFilter/properties/clearOnChangeOf`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 依赖变化的原子失效清理；不添加候选端口约束。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f662f6974656d73"></a>

### `@numberRangeFilter.clearOnChangeOf[]`

Schema位置：`#/definitions/numberRangeFilter/properties/clearOnChangeOf/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f6964"></a>

### `@numberRangeFilter.id`

Schema位置：`#/definitions/numberRangeFilter/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f75726c506172616d73"></a>

### `@numberRangeFilter.urlParams`

Schema位置：`#/definitions/numberRangeFilter/properties/urlParams`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 页面参数/筛选输入对应的公开URL键映射。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f76616c7565"></a>

### `@numberRangeFilter.urlParams.value`

Schema位置：`#/definitions/numberRangeFilter/properties/urlParams/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f66726f6d"></a>

### `@numberRangeFilter.urlParams.from`

Schema位置：`#/definitions/numberRangeFilter/properties/urlParams/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f746f"></a>

### `@numberRangeFilter.urlParams.to`

Schema位置：`#/definitions/numberRangeFilter/properties/urlParams/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f6c6576656c"></a>

### `@numberRangeFilter.urlParams.level`

Schema位置：`#/definitions/numberRangeFilter/properties/urlParams/properties/level`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前层级或层级绑定部分。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f74797065"></a>

### `@numberRangeFilter.type`

Schema位置：`#/definitions/numberRangeFilter/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="numberRange" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "numberRange" | 数值度量的包含端点范围；按原始单位比较，一端可缺省。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f6c6162656c"></a>

### `@numberRangeFilter.label`

Schema位置：`#/definitions/numberRangeFilter/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f76697369626c65"></a>

### `@numberRangeFilter.visible`

Schema位置：`#/definitions/numberRangeFilter/properties/visible`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示状态声明。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f76697369626c655768656e"></a>

### `@numberRangeFilter.visibleWhen`

Schema位置：`#/definitions/numberRangeFilter/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@numberRangeFilter.visibleWhen · allOf[0]`

Schema位置：`#/definitions/numberRangeFilter/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f64656661756c74"></a>

### `@numberRangeFilter.default`

Schema位置：`#/definitions/numberRangeFilter/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f64656661756c742f70726f706572746965732f66726f6d"></a>

### `@numberRangeFilter.default.from`

Schema位置：`#/definitions/numberRangeFilter/properties/default/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f64656661756c742f70726f706572746965732f746f"></a>

### `@numberRangeFilter.default.to`

Schema位置：`#/definitions/numberRangeFilter/properties/default/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f636f6e73747261696e7473"></a>

### `@numberRangeFilter.constraints`

Schema位置：`#/definitions/numberRangeFilter/properties/constraints`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 基本单位上下限及双边严格/允许相等规则。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f636f6e73747261696e74732f70726f706572746965732f6d696e"></a>

### `@numberRangeFilter.constraints.min`

Schema位置：`#/definitions/numberRangeFilter/properties/constraints/properties/min`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 量表下界。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f636f6e73747261696e74732f70726f706572746965732f6d6178"></a>

### `@numberRangeFilter.constraints.max`

Schema位置：`#/definitions/numberRangeFilter/properties/constraints/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f636f6e73747261696e74732f70726f706572746965732f626f756e6473"></a>

### `@numberRangeFilter.constraints.bounds`

Schema位置：`#/definitions/numberRangeFilter/properties/constraints/properties/bounds`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["strict","inclusive"] | Schema未设默认；装配/运行时默认见语义说明 | strict拒绝双边相等，inclusive允许相等；新金额units/presets缺省严格，旧范围缺省兼容。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "strict" | 双边范围必须from<to，不改变下推>=/<=语义。 |
| "inclusive" | 双边范围允许相等，仍校验上下限。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e697473"></a>

### `@numberRangeFilter.units`

Schema位置：`#/definitions/numberRangeFilter/properties/units`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["filterId","cases"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 币种required单选穷尽case；显示单位按scale换算一次，状态与URL为基本单位。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f66696c7465724964"></a>

### `@numberRangeFilter.units.filterId`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/filterId`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 引用required单选封闭枚举，金额clearOnChangeOf必须包含该选择器。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f6361736573"></a>

### `@numberRangeFilter.units.cases`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 穷尽启用枚举项，每项声明静态货币、显示单位与正安全整数scale；状态始终为基本单位。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f70657274696573"></a>

### `@numberRangeFilter.units.cases{key}`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 动态键的值 | required=["currency","label","scale"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f63757272656e6379"></a>

### `@numberRangeFilter.units.cases{key}.currency`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/currency`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["CNY","USD"] | Schema未设默认；装配/运行时默认见语义说明 | 货币语义声明，不负责汇率换算。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "CNY" | 静态人民币金额，基本单位元。 |
| "USD" | 静态美元金额，基本单位美元；没有隐式汇率换算。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f6c6162656c"></a>

### `@numberRangeFilter.units.cases{key}.label`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f7363616c65"></a>

### `@numberRangeFilter.units.cases{key}.scale`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/scale`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "integer" | 本分支必填 | exclusiveMinimum=0; maximum=9007199254740991 | Schema未设默认；装配/运行时默认见语义说明 | ratio输出刻度；显式100转换为百分刻度。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f70726573657473"></a>

### `@numberRangeFilter.units.cases{key}.presets`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/presets`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 6.46按该币种显示单位定义预设；全部case必须声明，不能与公共presets混用。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f707265736574732f6974656d73"></a>

### `@numberRangeFilter.units.cases{key}.presets[]`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/presets/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","label","range"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f6964"></a>

### `@numberRangeFilter.units.cases{key}.presets[].id`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/presets/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@numberRangeFilter.units.cases{key}.presets[].label`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/presets/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f72616e6765"></a>

### `@numberRangeFilter.units.cases{key}.presets[].range`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/presets/items/properties/range`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 受控范围结构。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f72616e67652f70726f706572746965732f66726f6d"></a>

### `@numberRangeFilter.units.cases{key}.presets[].range.from`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/presets/items/properties/range/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f6164646974696f6e616c50726f706572746965732f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f72616e67652f70726f706572746965732f746f"></a>

### `@numberRangeFilter.units.cases{key}.presets[].range.to`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/additionalProperties/properties/presets/items/properties/range/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f756e6974732f70726f706572746965732f63617365732f70726f70657274794e616d6573"></a>

### `@numberRangeFilter.units.cases · propertyNames`

Schema位置：`#/definitions/numberRangeFilter/properties/units/properties/cases/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f70726573657473"></a>

### `@numberRangeFilter.presets`

Schema位置：`#/definitions/numberRangeFilter/properties/presets`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 显示单位范围草稿；确定时换算，全部为空范围。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f707265736574732f6974656d73"></a>

### `@numberRangeFilter.presets[]`

Schema位置：`#/definitions/numberRangeFilter/properties/presets/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","label","range"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f6964"></a>

### `@numberRangeFilter.presets[].id`

Schema位置：`#/definitions/numberRangeFilter/properties/presets/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@numberRangeFilter.presets[].label`

Schema位置：`#/definitions/numberRangeFilter/properties/presets/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f72616e6765"></a>

### `@numberRangeFilter.presets[].range`

Schema位置：`#/definitions/numberRangeFilter/properties/presets/items/properties/range`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 受控范围结构。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f72616e67652f70726f706572746965732f66726f6d"></a>

### `@numberRangeFilter.presets[].range.from`

Schema位置：`#/definitions/numberRangeFilter/properties/presets/items/properties/range/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c7465722f70726f706572746965732f707265736574732f6974656d732f70726f706572746965732f72616e67652f70726f706572746965732f746f"></a>

### `@numberRangeFilter.presets[].range.to`

Schema位置：`#/definitions/numberRangeFilter/properties/presets/items/properties/range/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c746572"></a>

### `@searchFilter`

Schema位置：`#/definitions/searchFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f68696e74"></a>

### `@searchFilter.hint`

Schema位置：`#/definitions/searchFilter/properties/hint`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | TextValue筛选提示，可引用参数和已应用筛选，缺值省略。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f68696e742f616c6c4f662f30"></a>

### `@searchFilter.hint · allOf[0]`

Schema位置：`#/definitions/searchFilter/properties/hint/allOf/0`。目标：[#/definitions/textValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f66"></a>

### `@searchFilter.clearOnChangeOf`

Schema位置：`#/definitions/searchFilter/properties/clearOnChangeOf`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 依赖变化的原子失效清理；不添加候选端口约束。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f636c6561724f6e4368616e67654f662f6974656d73"></a>

### `@searchFilter.clearOnChangeOf[]`

Schema位置：`#/definitions/searchFilter/properties/clearOnChangeOf/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f6964"></a>

### `@searchFilter.id`

Schema位置：`#/definitions/searchFilter/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f75726c506172616d73"></a>

### `@searchFilter.urlParams`

Schema位置：`#/definitions/searchFilter/properties/urlParams`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 页面参数/筛选输入对应的公开URL键映射。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f76616c7565"></a>

### `@searchFilter.urlParams.value`

Schema位置：`#/definitions/searchFilter/properties/urlParams/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f66726f6d"></a>

### `@searchFilter.urlParams.from`

Schema位置：`#/definitions/searchFilter/properties/urlParams/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f746f"></a>

### `@searchFilter.urlParams.to`

Schema位置：`#/definitions/searchFilter/properties/urlParams/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f75726c506172616d732f70726f706572746965732f6c6576656c"></a>

### `@searchFilter.urlParams.level`

Schema位置：`#/definitions/searchFilter/properties/urlParams/properties/level`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前层级或层级绑定部分。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f74797065"></a>

### `@searchFilter.type`

Schema位置：`#/definitions/searchFilter/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="search" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "search" | 普通文本搜索输入。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f6c6162656c"></a>

### `@searchFilter.label`

Schema位置：`#/definitions/searchFilter/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f76697369626c65"></a>

### `@searchFilter.visible`

Schema位置：`#/definitions/searchFilter/properties/visible`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示状态声明。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f76697369626c655768656e"></a>

### `@searchFilter.visibleWhen`

Schema位置：`#/definitions/searchFilter/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@searchFilter.visibleWhen · allOf[0]`

Schema位置：`#/definitions/searchFilter/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f73656172636846696c7465722f70726f706572746965732f64656661756c74"></a>

### `@searchFilter.default`

Schema位置：`#/definitions/searchFilter/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

## 语义规则与反例（生成）

- `unrestricted-filter-clear`：6.124 可选筛选原本不限时联动免确认。反例：[unrestricted-filter-clear-version-ahead](errors/unrestricted-filter-clear-version-ahead.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-id-unique`：筛选器 id 唯一。反例：[duplicate-filter-id](errors/duplicate-filter-id.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-range-default-calendar`：timeRange 绝对默认值须为合法公历值、精度一致且 from 不晚于 to。反例：[time-range-from-format](errors/time-range-from-format.json)、[time-range-to-calendar](errors/time-range-to-calendar.json)、[time-range-datetime-without-precision](errors/time-range-datetime-without-precision.json)、[time-range-from-after-to](errors/time-range-from-after-to.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `relative-time-anchor`：结构化相对时间的 anchor 须为合法公历日期。反例：[relative-time-anchor-invalid](errors/relative-time-anchor-invalid.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-point-default`：timePoint 默认值符合其粒度的格式与日历。反例：[time-point-month-format](errors/time-point-month-format.json)、[time-point-month-range](errors/time-point-month-range.json)、[time-point-date-format](errors/time-point-date-format.json)、[time-point-date-calendar](errors/time-point-date-calendar.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `number-range-default`：numberRange 默认值至少有一端且 from 不大于 to。反例：[number-range-empty](errors/number-range-empty.json)、[number-range-inverted](errors/number-range-inverted.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `hierarchy-level-id-unique`：层级 id 在同一筛选器内唯一。反例：[duplicate-hierarchy-level-id](errors/duplicate-hierarchy-level-id.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `default-level-declared`：defaultLevel 只能用于声明了 hierarchy 的筛选器并引用已声明层级。反例：[default-level-without-hierarchy](errors/default-level-without-hierarchy.json)、[default-level-unknown](errors/default-level-unknown.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `hierarchy-picker-requires-hierarchy`：hierarchyPicker 只能用于声明了 hierarchy 的维度筛选器。反例：[hierarchy-picker-without-hierarchy](errors/hierarchy-picker-without-hierarchy.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-depends-on`：级联只能依赖另一个已声明的 dimension 筛选器且不成环。反例：[depends-on-self](errors/depends-on-self.json)、[depends-on-undeclared](errors/depends-on-undeclared.json)、[depends-on-non-dimension](errors/depends-on-non-dimension.json)、[depends-on-cycle](errors/depends-on-cycle.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `hidden-hierarchy-picker-needs-map`：隐藏层级切换器时必须有地图通过 hierarchyFilter 承担下钻。反例：[hidden-hierarchy-picker-without-map](errors/hidden-hierarchy-picker-without-map.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-point-min`：6.24 时间点下限与默认值日历语义。反例：[time-point-min-before-6.24](errors/time-point-min-before-6.24.json)、[time-point-min-invalid-month](errors/time-point-min-invalid-month.json)、[time-point-min-wrong-precision](errors/time-point-min-wrong-precision.json)、[time-point-min-default-before](errors/time-point-min-default-before.json)、[time-point-min-invalid-date](errors/time-point-min-invalid-date.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-point-disable-future`：6.25 时间点禁止未来月份与日期。反例：[time-point-disable-future-before-6.25](errors/time-point-disable-future-before-6.25.json)、[time-point-disable-future-default-month](errors/time-point-disable-future-default-month.json)、[time-point-disable-future-default-date](errors/time-point-disable-future-default-date.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `period-filter`：6.27 Dashboard 年季月与近一年期间筛选。反例：[period-filter-before-6.27](errors/period-filter-before-6.27.json)、[period-filter-quarter-invalid](errors/period-filter-quarter-invalid.json)、[period-filter-report](errors/period-filter-report.json)、[period-filter-datetime](errors/period-filter-datetime.json)、[period-filter-no-default](errors/period-filter-no-default.json)、[period-filter-static-time](errors/period-filter-static-time.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-group`：6.45 Dashboard 独立固定单选筛选按钮组、多查询与统一显隐。反例：[filter-group-version](errors/filter-group-version.json)、[filter-group-report](errors/filter-group-report.json)、[filter-group-detail](errors/filter-group-detail.json)、[filter-group-invalid-default](errors/filter-group-invalid-default.json)、[filter-group-duplicate-options](errors/filter-group-duplicate-options.json)、[filter-group-duplicate-control](errors/filter-group-duplicate-control.json)、[filter-group-no-binding](errors/filter-group-no-binding.json)、[filter-group-removed-chart-filter](errors/filter-group-removed-chart-filter.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `business-filters`：6.37 封闭枚举与业务选择语义。反例：[business-filter-before-6.37](errors/business-filter-before-6.37.json)、[business-filter-single-many](errors/business-filter-single-many.json)、[business-filter-disabled-default](errors/business-filter-disabled-default.json)、[business-filter-options-dependent](errors/business-filter-options-dependent.json)、[business-filter-unrestricted-without-options](errors/business-filter-unrestricted-without-options.json)、[business-filter-cycle](errors/business-filter-cycle.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `currency-selection`：6.38金额范围和静态货币字段选择。反例：[currency-before-6.38](errors/currency-before-6.38.json)、[currency-case-missing](errors/currency-case-missing.json)、[currency-metric-mismatch](errors/currency-metric-mismatch.json)、[currency-negative-default](errors/currency-negative-default.json)、[currency-equal-default](errors/currency-equal-default.json)、[currency-compute-mixed](errors/currency-compute-mixed.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-extensions`：6.39 显式时间模式、可信期间事实、快捷范围及V2月份窗口。反例：[time-before-6.39](errors/time-before-6.39.json)、[time-case-missing](errors/time-case-missing.json)、[time-query-xor](errors/time-query-xor.json)、[time-period-mismatch](errors/time-period-mismatch.json)、[time-output-mismatch](errors/time-output-mismatch.json)、[time-default-week](errors/time-default-week.json)、[time-availability-default](errors/time-availability-default.json)、[time-fact-kind](errors/time-fact-kind.json)、[time-window-static-options](errors/time-window-static-options.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `unified-page-header`：6.41 唯一页头及自然年选择。反例：[unified-header-version](errors/unified-header-version.json)、[unified-header-conflict](errors/unified-header-conflict.json)、[period-modes-empty](errors/period-modes-empty.json)、[period-modes-duplicate](errors/period-modes-duplicate.json)、[period-modes-default](errors/period-modes-default.json)、[period-modes-plain-range](errors/period-modes-plain-range.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `required-multiple-selection`：6.46必选多选保持非空离散集合。反例：[required-multiple-version](errors/required-multiple-version.json)、[required-multiple-empty](errors/required-multiple-empty.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `independent-filter-candidates`：6.46显式无依赖候选使用V2及局部门禁。反例：[independent-candidates-version](errors/independent-candidates-version.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-source-candidate-levels`：6.122 内联候选行通过层级 ID 使用不同查询字段。反例：[source-candidate-level-version](errors/source-candidate-level-version.json)、[source-candidate-level-field](errors/source-candidate-level-field.json)、[source-candidate-level-shape](errors/source-candidate-level-shape.json)、[source-candidate-level-binding](errors/source-candidate-level-binding.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `currency-range-presets`：6.46单位case内的币种预设保持单一金额状态。反例：[currency-presets-version](errors/currency-presets-version.json)、[currency-presets-missing](errors/currency-presets-missing.json)、[currency-presets-shared](errors/currency-presets-shared.json)、[currency-presets-invalid](errors/currency-presets-invalid.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `independent-exclusion-candidates`：6.125 动态排除候选独立加载并保留选择。反例：[independent-exclusion-version-ahead](errors/independent-exclusion-version-ahead.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `conditional-dimension-default`：6.130 可选动态多选排除项的联动默认值。反例：[conditional-default-version](errors/conditional-default-version.json)、[conditional-default-driver](errors/conditional-default-driver.json)、[conditional-default-required-list](errors/conditional-default-required-list.json)、[conditional-default-inclusion](errors/conditional-default-inclusion.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `dimension-filter-url-opt-out`：6.131 维度筛选器关闭本页 URL 读写。反例：[dimension-filter-url-opt-out-version](errors/dimension-filter-url-opt-out-version.json)、[dimension-filter-url-opt-out-true](errors/dimension-filter-url-opt-out-true.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [filters-page](examples/filters-page.json)：完整合法页面；查询仅为静态契约证据。
- [reference-branches-page](examples/reference-branches-page.json)：完整合法页面；查询仅为静态契约证据。
- [time-point-min-page](examples/time-point-min-page.json)：完整合法页面；查询仅为静态契约证据。
- [time-point-no-future](examples/time-point-no-future.json)：完整合法页面；查询仅为静态契约证据。
- [dashboard-period-filter](examples/dashboard-period-filter.json)：完整合法页面；查询仅为静态契约证据。
- [dashboard-period-filter-month](examples/dashboard-period-filter-month.json)：完整合法页面；查询仅为静态契约证据。
- [period-filter-year-page](examples/period-filter-year-page.json)：完整合法页面；查询仅为静态契约证据。
- [period-filter-quarter-page](examples/period-filter-quarter-page.json)：完整合法页面；查询仅为静态契约证据。
- [period-filter-last12-months-page](examples/period-filter-last12-months-page.json)：完整合法页面；查询仅为静态契约证据。
- [period-filter-parameter-page](examples/period-filter-parameter-page.json)：完整合法页面；查询仅为静态契约证据。
- [dashboard-period-filter-more](examples/dashboard-period-filter-more.json)：完整合法页面；查询仅为静态契约证据。
- [dashboard-period-filter-readonly](examples/dashboard-period-filter-readonly.json)：完整合法页面；查询仅为静态契约证据。
- [chart-local-filter-page](examples/chart-local-filter-page.json)：完整合法页面；查询仅为静态契约证据。
- [business-filter-page](examples/business-filter-page.json)：完整合法页面；查询仅为静态契约证据。
- [currency-selection-page](examples/currency-selection-page.json)：完整合法页面；查询仅为静态契约证据。
- [time-modes-page](examples/time-modes-page.json)：完整合法页面；查询仅为静态契约证据。
- [time-presets-page](examples/time-presets-page.json)：完整合法页面；查询仅为静态契约证据。
- [availability-page](examples/availability-page.json)：完整合法页面；查询仅为静态契约证据。
- [calendar-window-page](examples/calendar-window-page.json)：完整合法页面；查询仅为静态契约证据。
- [unified-year-header](examples/unified-year-header.json)：完整合法页面；查询仅为静态契约证据。
- [dimension-selection-page](examples/dimension-selection-page.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-business](examples/ioc-header-business.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-currency](examples/ioc-header-currency.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-groups](examples/ioc-header-groups.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-incentives](examples/ioc-header-incentives.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-models](examples/ioc-header-models.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-months](examples/ioc-header-months.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-unconfigured](examples/ioc-header-unconfigured.json)：完整合法页面；查询仅为静态契约证据。
- [period-query-columns-demo](examples/period-query-columns-demo.json)：完整合法页面；查询仅为静态契约证据。
- [key-office-filter-demo](examples/key-office-filter-demo.json)：完整合法页面；查询仅为静态契约证据。
- [key-office-filter-target](examples/key-office-filter-target.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-region-url-demo](examples/ioc-region-url-demo.json)：完整合法页面；查询仅为静态契约证据。
- [authoring-evaluation-context](examples/authoring-evaluation-context.json)：完整合法页面；查询仅为静态契约证据。
- [key-office-priority-demo](examples/key-office-priority-demo.json)：完整合法页面；查询仅为静态契约证据。
- [key-office-priority-target](examples/key-office-priority-target.json)：完整合法页面；查询仅为静态契约证据。
- [filter-source-candidates](examples/filter-source-candidates.json)：完整合法页面；查询仅为静态契约证据。
- [filter-source-candidate-levels](examples/filter-source-candidate-levels.json)：完整合法页面；查询仅为静态契约证据。
- [filter-source-query-pagination](examples/filter-source-query-pagination.json)：完整合法页面；查询仅为静态契约证据。
- [finalization-default-time](examples/finalization-default-time.json)：完整合法页面；查询仅为静态契约证据。
- [finalization-default-time-detail](examples/finalization-default-time-detail.json)：完整合法页面；查询仅为静态契约证据。
- [finalization-date-defaults](examples/finalization-date-defaults.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-async-preparation](examples/ioc-async-preparation.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-legacy-key-office](examples/ioc-legacy-key-office.json)：完整合法页面；查询仅为静态契约证据。
- [filter-exclusion-candidates](examples/filter-exclusion-candidates.json)：完整合法页面；查询仅为静态契约证据。
- [filter-conditional-exclusion-default](examples/filter-conditional-exclusion-default.json)：完整合法页面；查询仅为静态契约证据。
- [business-result-metrics](examples/business-result-metrics.json)：完整合法页面；查询仅为静态契约证据。
- 源码/验证定位：`packages/page/src/validate.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/schema/filter.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`tools/scripts/page-conformance-vectors.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/period-filter.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/report-date-filters.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/filter-group.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/schema/components/filter-group.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/time-filter-boundary.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/filter-dependencies.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/amount-filter.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/amount-validation.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/field-selection.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/time-mode.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/period-facts.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/time-extension-validation.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/filter-url.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/source-candidates.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/finalization-default.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/data-execution/src/finalization.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/native-ioc.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/version.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/layout-compatibility.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/engine/runtime/src/filter-state.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/data-execution/src/native-ioc-preparation.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/data-execution/src/finalization-preparation.ts`（仓库路径，非分发依赖）。
- 源码/验证定位：`packages/page/src/exclusion-filters.ts`（仓库路径，非分发依赖）。

## 联合分支见证（生成）

- `#/definitions/dimensionFilter/properties/urlParams/anyOf/0`：[合法完整页面](examples/ioc-header-business.json)，JSON Pointer `#/filters/0/urlParams`。
- `#/definitions/dimensionFilter/properties/urlParams/anyOf/1`：[合法完整页面](examples/business-result-metrics.json)，JSON Pointer `#/filters/9/urlParams`。
- `#/definitions/timeRangeFilter/properties/modes/items/properties/default/anyOf/0`：[合法完整页面](examples/time-modes-page.json)，JSON Pointer `#/filters/0/modes/1/default`。
- `#/definitions/timeRangeFilter/properties/modes/items/properties/default/anyOf/1`：[合法完整页面](examples/time-modes-page.json)，JSON Pointer `#/filters/0/modes/0/default`。
- `#/definitions/relativeTimeExpression/properties/range/oneOf/0`：[合法完整页面](examples/time-modes-page.json)，JSON Pointer `#/filters/0/modes/0/default/range`。
- `#/definitions/relativeTimeExpression/properties/range/oneOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/filters/2/default/range`。
- `#/definitions/relativeTimeExpression/properties/range/oneOf/2`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/filters/3/default/range`。
- `#/definitions/timeRangeFilter/properties/default/anyOf/0`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/filters/1/default`。
- `#/definitions/timeRangeFilter/properties/default/anyOf/1`：[合法完整页面](examples/time-presets-page.json)，JSON Pointer `#/filters/0/default`。
- `#/definitions/timeRangeFilter/properties/default/anyOf/2`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/filters/2/default`。
- `#/definitions/timeRangeFilter/properties/default/anyOf/3`：[合法完整页面](examples/ioc-header-page.json)，JSON Pointer `#/filters/0/default`。
- `#/definitions/periodSelection/anyOf/0`：[合法完整页面](examples/ioc-header-page.json)，JSON Pointer `#/filters/0/default`。
- `#/definitions/periodSelection/anyOf/1`：[合法完整页面](examples/sdt-period-aggregation.json)，JSON Pointer `#/filters/0/default`。
- `#/definitions/periodSelection/anyOf/2`：[合法完整页面](examples/finalization-default-time.json)，JSON Pointer `#/filters/0/default`。
- `#/definitions/periodSelection/anyOf/2/properties/finalizationName/anyOf/0`：[合法完整页面](examples/finalization-default-time-detail.json)，JSON Pointer `#/filters/0/default/finalizationName`。
- `#/definitions/periodSelection/anyOf/2/properties/finalizationName/anyOf/1`：[合法完整页面](examples/finalization-default-time.json)，JSON Pointer `#/filters/0/default/finalizationName`。
- `#/definitions/timeRangeFilter/properties/default/anyOf/4`：[合法完整页面](examples/finalization-date-defaults.json)，JSON Pointer `#/filters/2/default`。
- `#/definitions/timePointFilter/properties/default/anyOf/0`：[合法完整页面](examples/ioc-header-incentives.json)，JSON Pointer `#/filters/0/default`。
- `#/definitions/timePointFilter/properties/default/anyOf/1`：[合法完整页面](examples/finalization-date-defaults.json)，JSON Pointer `#/filters/0/default`。
