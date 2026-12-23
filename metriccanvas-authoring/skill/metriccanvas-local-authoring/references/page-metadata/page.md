# 页面、版本与布局

页面元数据是统一运行时消费的声明式文档；数据上下文、会话、修订和执行身份由集成应用管理。页面id、字段id、组件id分别属于自己的命名空间，组件id在整页唯一。

创作期装配失败的诊断属于工具回执，不写入页面元数据。输入块位置与试装候选页面位置分别通过既有 pathScope 标明；候选校验路径不能直接当作最终 partial 页面的编辑路径。独立成功项保留，非法候选不交付；真实状态存储、保存恢复和精确产物交接由 Relay 集成程序执行，不由页面声明控制。

平台云宝创作时，页面 ID 与会话 ID 是独立身份；删除会话 ID 后仍能按页面 ID 查询并渲染元数据，另建会话。每轮输入采用前端收齐并冻结的完整页面文档，包含尚未保存的布局与组件修改，不能用服务端旧文档替代。页面标题直接更新 meta.title；管理入口可直接更新标题、描述与可访问路径。会话、工作副本锁与部署访问路径不写入页面 params、筛选器或新建 meta 字段；本文档版本保持原义。flow-page 是合成内容演示，完整对话与恢复行为在 Platform 本地验收入口运行，不由统一运行时生成会话。

作者版本以本册 [index.json](index.json) 的 schemaVersion 为准，可读版本以 [schema.json](schema.json) 的 schemaVersion 分支为准。能力下限由独立校验脚本检查。历史页面先校验，再按明确需求修改；不得只改版本号假装完成迁移。5.x在读取边界转换为6.x运行态文档。6.0使用layoutForm，6.1起允许layout。双字段同时出现即拒绝；缺布局默认report。normalizePageDocument只进行已声明的兼容规范化并保留文档原始字段，不将运行时参数替换结果保存。历史修订先核验原文hash再规范化。

6.124 增加[联动清空与确认](filters.md#unrestricted-filter-clear)语义。兼容读取保留页面是否启用该规则。6.120 至 6.123 的页面可归一到 6.123，显式升级到 6.124 才启用空选免确认。

## 旧页面继续开发与显式升级

创作期升级与渲染期兼容读取分开：local-authoring的cli.mjs upgrade默认只检查，指定新输出目录后保存原始字节、SHA256、完整目标校验通过的新页面和迁移报告，保留页面id。工具接受5.0—5.4和6.0至当前版本作为候选，检查原始能力下限，仅按明确规则转换为工具当前作者版本；不支持降级，不改变运行时可读范围。目标运行时需支持写出版本。

MC 内容包也分发同一产品实现的旧页检查与升级脚本。内容包版本、页面 schemaVersion 与模板版本独立标识；读取兼容范围由 supportedVersions() 导出，能力下限由产品检查器判定，不能用升级候选范围代替可读范围。检查分别返回读取合法性、可否迁移与语义缺口；MC 提供结论，Skill 决定是否采用。后续 Schema 更新须重新生成整包、复验旧输入并另目录产出新文件，保留原字节与迁移报告；不通过修改版本字面量自动放行未来版本或未知旧语义。

规则包含旧布局、5.x导航兼容转换，以及旧图表props.filter向组合卡内独立filterGroup的显式转换。图表id、外层跨度、筛选器默认值、选项和查询绑定保持；组合卡内旧图表筛选需在原卡内显式拆分。历史修订只读，迁移产物保存为新文档或新修订。未知属性和目标校验错误仍拒绝，不能通过丢弃查询或initial获得通过。

未知/未来版本、6.5/6.6非空数组参数旧写入语义、6.13/6.14页头filterIds自动期间文字返回具体错误并保留原件，不直接改版本号。整页升级被阻止时，原页若仍通过校验且本次修改只使用原版本能力，可以保留原版本继续局部开发；只有原页无效或需要新能力时才处理相应迁移缺口。静态成功后继续原任务并预览所涉交互；静态校验不证明真实数据执行。schema-upgrade-demo场景展示旧布局升级、继续编辑标题以及原数据和排序保留。

report定宽居中，dashboard占满集成应用宽度。页面页头统一由 IocHeader 呈现。dashboardToolbar 仅兼容读取：缺省／visible 自动适配行内页头，hidden 不生成默认页头，compact 对象适配紧凑呈现及只读说明；不保留旧工具栏实现。6.81起新页面使用首分区首组件 `type:"iocHeader"`，不声明页头就不生成默认工具栏。meta.title是页面级标题，缺席时消费方可回退页头再回退页面id。

## 创作时显式选择布局形态

新页面建议显式声明 `layout: "dashboard"` 或 `layout: "report"`，便于核对用户选择；这是创作要求，读取边界继续接受省略布局并默认 report。布局形态描述外框，不按组件名称、query／inline、图表数量或是否带日期筛选自动推断。`reportHeader` 也可用于 Dashboard 对象详情；Report 专用工具带仍受其组件约束。

完整结构对照使用 `ioc-project-overview`、`ioc-opportunity-analysis`、`ioc-opportunity-list`、`ioc-project-detail`、`business-sdt-report-monthly`、`flow-analysis-report` 六个成型页面；独立本地创作 Skill 从这些页面提炼结构范式，先识别、取得明确形态确认，再分流生成。确认是创作会话行为，不新增页面字段，不由 Schema 校验器判断。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。

<a id="ioc-公共页头632"></a>

## IOC 公共页头（6.36）

页头不在筛选组件外插入额外状态说明。`note`、兼容的 `dashboardToolbar.note`、集成应用只读原因、自动生成的“筛选只读”和“等待筛选确认或可信候选”仅输出为 `console.warn`，不占据页面或静态导出的空间；不新增页面开关。控件内部的候选等待使用静态骨架，失败、期间状态、禁用和重试照常保留。用户显式声明的 `identity.description`、标题、标签和事实信息仍按声明呈现。旧声明继续可读，合成场景 `/pages/ioc-header-detail-demo` 覆盖 note 与只读原因；候选失败与重试见 `/pages/ioc-header-overview-demo`。

6.81起使用首分区首组件 `type:"iocHeader"`，业务属性写入 `props`，用于 IOC 身份与页级筛选归属。旧根级 `iocHeader` 仍兼容读取，属性含义相同。普通/密集看板和详情报表共用同一个呈现 Module；meta.title仍是目录标题。6.41 新页面声明 iocHeader 时无需同时写 dashboardToolbar；显式声明 visible/compact 与 iocHeader 仍为冲突。旧版本的显式 hidden 继续读取，没有 IOC 声明的旧页面通过同一呈现 Module 保持原布局。正文独立章节页头可保留，首个业务reportHeader或projectDetail不能重复承担页面身份。

`identity`可省略；title不声明就没有标题占位，不回退meta.title。title显式参数引用缺值显示“未命名”；code、description、tags、facts缺值整体省略。编码用label/value；标签有唯一id及显式neutral/info/success/warning/danger色调，数组决定顺序。说明为纯文本，inline或键盘可达tooltip；不接受任意HTML。facts区分queryPeriod/latestDataPeriod/refreshedAt/generatedAt；value显式TextValue，不根据kind生成当前时间。统计期间应引用已应用filter。B1尚无HeaderFactReference/displayInputs，可信时间可通过已声明参数传入。

`filterIds`依序认领已声明且静态可见的页级筛选。重复、不存在、隐藏、图表独立或详情私有筛选，以及与reportHeader重复认领均拒绝。已认领项从通用FilterBar排除，其余可见项保留。期间筛选原有Dashboard位置继续有效；report中的period须由IOC认领，期间语义和查询精度不变。详情单月仍用timePoint，不截断年季月来伪造单月；离散月份仍用dimension绑定，不能扩成连续区间。

IOC 业务页的公共 `region` 输入只允许页头中的一个组织树：`display:"tree"`、`selection.mode:"single"`、`treeSelection:"level"`，声明真实 hierarchy，并由组件 props.filterIds（旧文档为 iocHeader.filterIds）认领。树内可搜索并直接选择地区部或代表处节点，原子提交值与层级。平面 Region、hierarchyPicker 的 tabs/hidden、Region 多选、不可搜索树和拆开的地区部/代表处筛选都被拒绝；旧 schemaVersion 不绕过该规则。普通维度筛选不受此 IOC 约束。

`presentation.density`为normal/compact；`collapse`为none/firstRow，缺省normal/none。firstRow按直接容器实际换行测量，折叠保留首行，隐藏项inert并关闭弹层；展开不改值、不查询。日期复用DatePicker/PeriodFilter；月→季→年→月保留月份锚点，近一年截至定稿月或当前月，含截止月共十二个自然月。锚点与展开是实例局部状态，不写入Page。

`back:true` 声明返回意图，运行时默认调用当前窗口的 `history.back()`，无需集成应用提供路由或 `returnContext`。浏览器挂载后优先用 `window.navigation.canGoBack` 判断可否后退；不支持该 API 时回退到 `history.length>1`。无浏览器环境或判断不可后退时隐藏默认按钮。历史长度包含前进记录，旧浏览器的长度回退不能保证存在前一条记录，此时按原生行为不跳转。集成应用可选提供 `navigation.back` 覆盖默认行为，提供函数即显示按钮，`returnContext` 只用于可选来源信息及无障碍标签。未声明 back 时不显示；只读允许返回，静态导出不包含返回按钮。旧工具栏兼容路径仍需自定义返回函数，不新增默认行为。返回不维护第二套导航栈，不承诺分页、排序、滚动等完整视图恢复。合成场景 `/pages/ioc-default-back-source` → `/pages/ioc-default-back-target` 验证浏览器返回、刷新与自定义覆盖。可选actions、有限枚举/单选、条件启用、V2候选、最新期上限和全页操作分别保留B2–B6规划，6.36不接受这些尚未交付字段。

`props.back` 统一声明返回意图：`true` 启用，6.111 起可用 `false` 显式隐藏，省略同样隐藏。6.96 引入的 `"auto"` 已废弃，历史声明仍可读，运行行为与 `true` 完全一致；新页面只使用布尔值。两种启用写法均不检查下钻来源，不需要 `navigation.returnContext.entryId`，也不从 URL 的 `from` 推断来源。默认按浏览器可否后退决定显示并调用 `history.back()`；自定义覆盖统一使用 `navigation.back`，传入函数即显示。旧 `returnContext.back` 不再参与页头返回，仅保留兼容类型，`returnContext.label` 仍可设置无障碍标签。静态导出始终隐藏。

Playground 与 Platform 的 IOC 页头使用上述浏览器默认返回，不再按记录的来源 URL 覆盖后退。刷新不会新增历史条目；修改查询参数后返回哪一页遵循浏览器历史，而不是跳过同页历史回到清单。直接进入、新标签页和经过其他页面后进入均只看当前窗口实际后退能力。没有 Navigation API 时回退到 `history.length>1`，不再因来源跟踪 API 不可用而隐藏。示例 `/pages/ioc-auto-back-source?region=north` → `/pages/ioc-auto-back-detail?project=1` 已改用 `back:true`，历史 auto 由兼容夹具与浏览器用例覆盖；`/pages/ioc-back-hidden` 验证显式关闭。均为静态合成场景，无真实 DQE。

共用筛选协调对write/writeMany/控件/action/地图/URL恢复执行整组类型与边界校验；非法组整次拒绝。依赖变化一次清理所有后代，自动清空进入待确认门禁；用户显式选择或清空才解除。非空维度初值须经当前候选验证；loading/error/unavailable或不合法候选只暂停消费它的查询及下游，无关查询继续。候选重试读取当前依赖；成功和失败都检查代次，缓存按本实例、filterId、层级、完整规范化依赖隔离。只读拦截全部用户写入口，初始化/restore仍校验，静态隐藏不意味着停止查询。门禁同时约束目标表导出和整页静态准备。

验收直接加载 `ioc-header-overview-demo`、`ioc-header-dense-filter-demo`、`ioc-header-detail-demo`、`ioc-header-month-set-demo`；查询使用本地DQE仿真条件回显，明确是合成验收。真实DQE、CloudIOC权限、Relay、门户和业务字段均需单独验证。

## 可信期间事实输入（6.39）

`RuntimeView` / JS `mount` 可传稳定的 `displayInputs:{getSnapshot,subscribe}`，订阅返回unsubscribe。snapshot为 `{permissionRevision,permissions,values,timeZone,periods:{[fact]:DataPeriodFact}}`；不使用标量权限/展示事实时仍传`permissions:{},values:{}`。ready事实含granularity(month/date)、latest，可选latestComplete、missingRanges、refreshedAt/generatedAt；其他状态为loading/empty/unavailable/error。时间戳必须带时区、按集成应用timeZone显示，不替换为浏览器当前时间。依赖筛选的事实携带filterRevision，与filter-change事件返回的修订匹配；独立数据域事实可省略。具名事实不能由Page/URL参数覆盖。

同permissionRevision事实更新保留已应用选择并重验相关候选/查询/导出；事实就绪时只初始化从未提供值的availability.initial，不能覆盖用户选择或合法URL。permissionRevision改变立即停止旧实例、清除旧展示，集成应用必须destroy/remount。原输入源及所有订阅随实例销毁清理。此接口只接期间事实，不启用待审Condition。

IOC `identity.facts[].value:{fact,part}` 只允许固定part latest/latestComplete/refreshedAt/generatedAt，并与kind匹配。状态仅影响该信息项；availability引用同一事实时才影响查询。身份标题与其他无关查询可继续显示。

期间事实沿统一`displayInputs`提供：`DisplaySnapshot`保留`permissionRevision/permissions/values`，扩展可选`timeZone/periods`具名分支；期间事实不直接当作标量Condition输入。单一订阅同步更新，两种事实共用身份撤销边界；同身份只改变展示values不触发时间查询。组合场景见`ioc-header-availability-demo`的期间说明开关。

## 唯一页头（6.41）

新页面统一声明首分区首组件 `type:"iocHeader"`，布局形态不决定业务身份；本节属性均指组件 `props`。旧根级写法仅兼容读取。`presentation.layout` 为 `stacked`（缺省）或 `inline`；前者保留身份与筛选上下排，后者将标题与筛选自然顺排，不再保留固定标题列。`presentation.collapse` 为 `none`、按实际首行测量的 `firstRow` 或按数量收纳的 `overflow`：不超过五项全部常驻，密集时搜索回正文，其余前四项常驻、剩余进“更多筛选”。`density:"compact"` 不执行数量收纳；搭配 inline 时最小高度为 56px，控件不足一行时自然换行并增高。页头主体不建立横向或纵向滚动区域；候选弹层继续沿用共享控件的列表与视口约束。

页头组件自身统一提供 **16px 底部外间距**，适用于普通行内、上下排、紧凑及静态呈现。该间距位于页头外框与后续正文之间，不是页头内部padding；不需页面JSON声明。旧工具栏适配与导出正文不再叠加另一份页头间距。未渲染页头时没有此占位。当前可观察入口为 `ioc-header-demo`、`ioc-header-standard` 与旧紧凑入口 `ioc-opportunity-analysis`。

`readOnly:true` 统一限制用户筛选写入，包括更多面板与组件动作；初始化与合法恢复保持原有机制。`note` 是兼容的纯文本诊断输入，仅输出控制台。只读不阻止合法返回；显式 `back:true` 使用浏览器默认返回或集成应用可选的 `navigation.back` 覆盖。未声明 back 的新页头不接管返回，避免隐藏集成应用的返回入口。

所有筛选通过同一 FilterBar 接收候选重试、只读和时间事实；没有 IOC 专属筛选状态。 IOC Region 必须使用页头内单个可搜索的单选结构树，在同一棵树内选择地区部或代表处，不增加前置层级按钮；声明 `display:"tree"`、`treeSelection:"level"`、`selection.mode:"single"`，交互和候选契约见[结构树](filters.md#business-filters)。未认领的筛选留在内容区，已被 reportHeader 或图表认领的筛选不会再次进入页头。静态呈现复用 IocHeader，移除交互而保留身份与已应用条件。B6 的主题、全屏和附加操作仍未启用。

实际页面复用既有 `ioc-project-overview`、`ioc-opportunity-list`、`ioc-opportunity-analysis`：分别验证普通、更多筛选及紧凑呈现。`dashboard-period-filter` 使用同一页头且仅保留一个年份入口。旧文档回归使用完整兼容夹具，不再新增演示入口。筛选声明见[筛选模块](filters.md)。


所有行内页头（包括 compact、firstRow 与 overflow）按返回、标题、可选标签、筛选自然顺排，不为重点国代等可选控件保留空位；窄容器按内容换行。firstRow 保留筛选首行测量与展开收起，overflow 保留更多筛选，stacked 保留上下排。标准/密集/详情合成页不自动添加说明、编码或期间事实。返回沿用浏览器默认行为与集成应用可选覆盖。完整场景见 `ioc-header-flow-sticky`、`ioc-header-section-sticky`、`ioc-header-dense-filter-demo` 与 `/ioc-header-review`。本次仅统一运行时布局与吸顶行为，不新增 Schema 字段或迁移开关。

MC 内容投影与本地创作知识由同一产品参考生成。完整性诊断场景为 `mc-content-layout-demo`；内容身份、页面版本与实际部署身份分别核对。旧文件的可读性、能力下限、可迁移性和人工语义处理项分别返回，不能仅提升 schemaVersion 绕过迁移。


<a id="ioc-页头进入分区681"></a>

## IOC 页头进入分区（6.81）

IOC Header 使用普通组件外壳 `id/type/layout/props`，限定在 `sections[0].components[0]`，每页最多一个，`layout.span:12` 且不能作为 backdrop。始终跨满 section 当前列轨道；不要求独占 section，正文可紧随其后。不允许位于其他分区、Tab、组合卡或 detailViews，不允许与根级 iocHeader 或 dashboardToolbar 混写。业务属性复用旧页头，不新增数据槽或显示开关。

```json
{"id":"page-header","type":"iocHeader","layout":{"span":12},"props":{"identity":{"title":"经营概览"},"filterIds":["period"],"presentation":{"layout":"inline"}}}
```

页头和父 section 一起走条件显隐与分组切换；自身也可声明公共 visibleWhen。隐藏不清空页级筛选、URL、候选、只读或返回接管，不停止查询；已认领筛选不回流正文。候选阻塞仍生效，切回后显示原因和重试入口。页头隐藏期间可能没有可见返回按钮，集成应用不自动补回。

默认布局在整个首分区之后、其他分区之前放页内导航；首分区含正文时该正文也在导航之前。定制 sectionsContent 保持一次整体调用和原签名，新文档按声明分区交付，导航在整次回调之前；旧文档回调仍接收原正文，不注入虚拟兼容分区。

所有屏幕页头默认吸顶，不依赖 inline、stacked 或 compact。页头随页面滚动到可见区域顶部后，固定在视口顶部；嵌套滚动时固定在该滚动容器的可见顶部，滚回原位置后恢复文档流。独立页头分区在集成应用滚动容器允许时使用原生吸顶，连续滚动无需等待运行时回写位置。页头保留普通层叠，筛选候选弹层独立工作。位置切换使用同一个控件实例；父级隐藏、自身隐藏或布局卸载清理浮动层与弹层。恢复保留页级状态，不保证局部展开或焦点恢复。导出采用冻结输入和同一组件路径；条件隐藏不导出，分组/Tab按既有展开规则，去掉返回和吸顶交互。

旧根级页头通过内部常显兼容分区呈现，不插入可能隐藏的旧首分区，不写回原始修订。旧默认/显式 Dashboard 工具栏保留普通 Region URL 规则及不导出页头的历史行为；显示工具栏不意味着开启 IOC 模式。6.80及之前的隐式 Dashboard 缺省保持；规范化读取保留必要的旧版本边界，6.81无声明时不生成页头。

显式升级将合法旧根级 IOC 物化为常显首分区的新组件，并删除旧根字段，id确定且避冲突，重复升级不插入第二份。旧隐藏工具栏可移除。普通旧工具栏的 Region、legacyBack、导出语义不能自动等价转为正式 IOC；工具返回迁移错误且不写目标文件，原件仍可读，按迁移手册人工处理。不猜组织树、候选、返回上下文或查询映射。

可观察页面：`ioc-header-section-placement`（混排/显隐/动态文字）、`ioc-header-section-groups`（分组）、`ioc-header-flow-sticky`（无重点国代的普通页头顺排与吸顶）、`ioc-header-section-sticky`（紧凑多控件换行、无内部滚动条与吸顶）。均为静态合成示例，不证明真实DQE或集成应用接线。

### 页头组合控件（6.91）

新声明采用 `iocHeader.props.components`，支持引用普通筛选的 `filterControl` 和拥有标准 Region 的 `regionFilter`；旧 `filterIds` 保留读取，两者互斥。Region 由子控件显式引入，查询范围和筛选状态不变。完整声明及边界见[页头子控件](components/iocHeader.md#页头子控件691)，合成场景 `/pages/ioc-header-controls`。

6.135 起，组件页头可用 `props.filterRows` 将已认领的筛选排入带可选标题的独立行。见[页头筛选行](components/iocHeader.md#ioc-header-filter-rows)。

<a id="page-i18n"></a>

## 页面多语言（6.143）

6.143 新增唯一顶层可选字段 `i18n`，与现有业务节点（`meta`、`filters`、`dataSources`、`sections`）解耦。未声明 `i18n` 的存量页面继续 100% 兼容读取，无需修改版本号。集成应用仅在运行时实例级传入 `locale`（支持 `update({ locale })` 热切换且保留筛选、分页与明细状态），不在业务代码中维护运行时翻译字典。

```json
{
  "schemaVersion": "6.143",
  "i18n": {
    "defaultLocale": "zh-CN",
    "locales": {
      "en-US": {
        "messages": {
          "经营分析报告": "Operations Analysis Report",
          "{0} 经营分析报告": "Operations Analysis Report ({0})"
        },
        "overrides": {
          "/sections/overview/components/kpi-card/rows/0/label": "Active Rate"
        }
      }
    }
  }
}
```

- `defaultLocale`：页面源文本所属 BCP-47 语种编码，省略默认 `zh-CN`。
- `locales`：目标语种编码到译文集合的映射，至少声明一个目标语种；每个目标语种至少声明一条 `messages` 或 `overrides`，不可声明与 `defaultLocale` 相同的目标语种。
- `messages`：按源文本精确映射的目标语种译文，同一页面内相同展示文案只译一次。含动态筛选或参数引用的 `{ parts }` 文本按 `{0}..{n-1}` 槽位模板映射，支持中英文语序反转；译文占位符集合必须与源模板严格一致。
- `overrides`：仅用于极少数同名异义场景，键为稳定业务路径，优先于 `messages` 生效。
- 受控语义 HTML（`semanticHtml`）译文必须通过同一安全白名单，且保留标签类型、受控类名与 `<data>` 数值字面量，禁止在翻译中伪造或篡改数据值。
- 运行时渲染期优先级：`overrides` → `messages` → 引擎内置通用词表 → 源文本兜底。仅作用于展示文本与展示单位，绝不改写 `id`、`queryField`、`field`、维度筛选码值、路由目标或查询体。
- DQE 查询行、权限组织树、后端候选值与指标定义内容由后端按 `locale` 返回，统一运行时通过数据网关端口透传 `locale`。
- 完整内联可观察场景见 `/pages/page-i18n-demo`；存量业务改造对照见 `/pages/flow-analysis-report` 与 `/pages/rep-office-execution-efficiency`。英文数值缩放与单位换算规则见[英文数值单位换算与量词隐藏](field-bindings-and-formats.md#english-unit-localization)。


页面协议 6.153。结构真源为本册[schema.json](schema.json)，SHA256 `208d0818f2a938e133c48fc8434fb92c320322965d2650b934f025acac4f4de2`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-23"></a>

### `$`

Schema位置：`#`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 页面根 | required=["schemaVersion","id","dataSources","sections"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f736368656d6156657273696f6e"></a>

### `$.schemaVersion`

Schema位置：`#/properties/schemaVersion`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["5.0","5.1","5.2","5.3","5.4","6.5","6.11","6.12","6.13","6.14","6.15","6.16","6.17","6.18","6.19","6.20","6.21","6.22","6.23","6.24","6.25","6.26","6.27","6.28","6.29","6.30","6.31","6.32","6.33","6.34","6.35","6.36","6.37","6.38","6.39","6.40","6.41","6.42","6.43","6.44","6.45","6.46","6.47","6.48","6.49","6.50","6.51","6.52","6.53","6.54","6.55","6.56","6.57","6.58","6.59","6.60","6.61","6.62","6.63","6.64","6.65","6.66","6.67","6.68","6.69","6.70","6.71","6.72","6.73","6.74","6.75","6.76","6.77","6.78","6.79","6.80","6.81","6.82","6.83","6.84","6.85","6.86","6.87","6.88","6.89","6.90","6.91","6.92","6.93","6.94","6.95","6.96","6.97","6.98","6.99","6.100","6.101","6.102","6.103","6.104","6.105","6.106","6.107","6.108","6.109","6.110","6.111","6.112","6.113","6.114","6.115","6.116","6.117","6.118","6.119","6.120","6.121","6.122","6.123","6.124","6.125","6.126","6.127","6.128","6.129","6.130","6.131","6.132","6.133","6.134","6.135","6.136","6.137","6.138","6.139","6.140","6.141","6.142","6.143","6.144","6.145","6.146","6.147","6.148","6.149","6.150","6.151","6.152","6.153"] | Schema未设默认；装配/运行时默认见语义说明 | 页面文档契约版本；当前支持 5.0 / 5.1 / 5.2 / 5.3 / 5.4 / 6.5 / 6.11 / 6.12 / 6.13 / 6.14 / 6.15 / 6.16 / 6.17 / 6.18 / 6.19 / 6.20 / 6.21 / 6.22 / 6.23 / 6.24 / 6.25 / 6.26 / 6.27 / 6.28 / 6.29 / 6.30 / 6.31 / 6.32 / 6.33 / 6.34 / 6.35 / 6.36 / 6.37 / 6.38 / 6.39 / 6.40 / 6.41 / 6.42 / 6.43 / 6.44 / 6.45 / 6.46 / 6.47 / 6.48 / 6.49 / 6.50 / 6.51 / 6.52 / 6.53 / 6.54 / 6.55 / 6.56 / 6.57 / 6.58 / 6.59 / 6.60 / 6.61 / 6.62 / 6.63 / 6.64 / 6.65 / 6.66 / 6.67 / 6.68 / 6.69 / 6.70 / 6.71 / 6.72 / 6.73 / 6.74 / 6.75 / 6.76 / 6.77 / 6.78 / 6.79 / 6.80 / 6.81 / 6.82 / 6.83 / 6.84 / 6.85 / 6.86 / 6.87 / 6.88 / 6.89 / 6.90 / 6.91 / 6.92 / 6.93 / 6.94 / 6.95 / 6.96 / 6.97 / 6.98 / 6.99 / 6.100 / 6.101 / 6.102 / 6.103 / 6.104 / 6.105 / 6.106 / 6.107 / 6.108 / 6.109 / 6.110 / 6.111 / 6.112 / 6.113 / 6.114 / 6.115 / 6.116 / 6.117 / 6.118 / 6.119 / 6.120 / 6.121 / 6.122 / 6.123 / 6.124 / 6.125 / 6.126 / 6.127 / 6.128 / 6.129 / 6.130 / 6.131 / 6.132 / 6.133 / 6.134 / 6.135 / 6.136 / 6.137 / 6.138 / 6.139 / 6.140 / 6.141 / 6.142 / 6.143 / 6.144 / 6.145 / 6.146 / 6.147 / 6.148 / 6.149 / 6.150 / 6.151 / 6.152 / 6.153 |

| 允许值 | 解释与适用条件 |
|---|---|
| "5.0" | 历史5.0文档兼容读取；新创作输出当前6.x版本，能力仍按引入版本检查。 |
| "5.1" | 历史5.1文档兼容读取；新创作输出当前6.x版本，能力仍按引入版本检查。 |
| "5.2" | 历史5.2文档兼容读取；新创作输出当前6.x版本，能力仍按引入版本检查。 |
| "5.3" | 历史5.3文档兼容读取；新创作输出当前6.x版本，能力仍按引入版本检查。 |
| "5.4" | 历史5.4文档兼容读取；新创作输出当前6.x版本，能力仍按引入版本检查。 |
| "6.5" | 新增按百万呈现的0/1/2位小数格式。 |
| "6.11" | 当前作者写出版本，新增时间点与层级维度筛选器的参数初值。 |
| "6.12" | 增加跨源计算、内容导航、详情视图和展示字段；保留 6.11 读取。 |
| "6.13" | 增加页头日期筛选、月份范围、范围参数初值及时间点查询窗口。 |
| "6.14" | 增加查询结果集合绑定、多度量透视和有限主集合左关联；保留6.13读取。 |
| "6.15" | 6.15 增加显式筛选文本引用与统一 period 期间格式。 |
| "6.16" | 新增显式数字颜色、全部类别标签及常驻数值标签。 |
| "6.17" | 新增带符号普通数值格式，按展示精度统一符号、正负颜色与变化箭头。 |
| "6.18" | 补齐普通数值格式族的两位小数及千分位带符号版本；保留6.17读取。 |
| "6.19" | 新增查询结果绑定where：下游按原始字段独立筛行后提取维度集合，上游完整结果保持不变。 |
| "6.20" | 查询分页窗口可作为结果绑定输入；任意可排序列驱动依赖更新，排序回到第一页，下游仍只接收字段集合。 |
| "6.21" | 表格独立搜索与完整Excel导出工具区；查询搜索字段必须映射，搜索编码由数据网关提供。 |
| "6.22" | 组合查询源和数值表头范围；保留读取。 |
| "6.23" | 显式文本片段组合的兼容读取版本。 |
| "6.24" | 时间点包含式下限的兼容读取版本。 |
| "6.25" | 时间点禁止未来月份／日期引入版本。 |
| "6.26" | 兼容读取版本；本次分发未引入该版本专属能力，具体能力以能力表为准。 |
| "6.27" | Dashboard 年季月与近一年期间筛选引入版本。 |
| "6.28" | Report页头内置PDF下载及可配置按钮文字、文件名的兼容读取版本。 |
| "6.29" | Dashboard图表独立筛选：黑色圆角单选按钮组及自定义候选项。 |
| "6.30" | Report导出图片：独立文档、3/4倍高清、始终一张完整PNG。 |
| "6.31" | Report统一exportButtons，按按钮配置PDF/PNG格式、名称、文件名与渲染倍数，点击直接下载。 |
| "6.32" | 柱/线/饼图隐含echartsOption呈现扩展，保护数据结构，单次降级与console诊断。 |
| "6.33" | Tab 容器通过显式 URL 参数初始化活动页签。 |
| "6.34" | Dashboard 指标卡前置连接文字与双侧受控间距。 |
| "6.35" | 统一条件显隐、行投影、按钮及条件正文片段；父级约束后代，子项不反推父级。 |
| "6.36" | IOC根级页头增量；保持独立详情单月与原有页面兼容。 |
| "6.37" | 业务筛选选择规则、封闭枚举、结构树和依赖候选。 |
| "6.38" | USD、金额范围和静态货币字段选择独立能力增量。 |
| "6.39" | 复杂时间模式、可信期间事实及月份候选窗口。 |
| "6.40" | 显式跨页传值与目标输入契约校验。 |
| "6.41" | 统一页头呈现与自然期间可选模式；旧工具栏兼容读取。 |
| "6.42" | 表格静态搜索选项：每项单文本字段精确匹配、placeholder切换、切换即搜索。 |
| "6.43" | 维度下拉默认搜索、可关闭，普通树显式父子策略。 |
| "6.44" | 增加行内子表格及私有查询分页。 |
| "6.45" | Dashboard 独立固定单选筛选按钮组、一控多及统一显隐；旧图表筛选声明按明确批准的受控迁移例外移除。 |
| "6.46" | 必选多选、显式无依赖候选和单位case中的币种档位。 |
| "6.47" | 独立固定单选筛选支持下拉呈现和左右对齐。 |
| "6.48" | 普通表格和子表格支持独立的自动序号列。 |
| "6.49" | Tab 混合普通内容与组合卡、显式12列栅格、按需取数及保活恢复。 |
| "6.50" | 固定单选选择不同数据对象的完整静态DQE查询分支，共享结果字段契约与SourceProgram执行。 |
| "6.51" | Report 双模式 AI 总结、区域范围与异步会话缓存。 |
| "6.52" | AI 总结直接引用页面数据源 ID（旧拼写 relatedDataSource）。 |
| "6.53" | AI 总结数据源数组统一采用 relatedDataSources，与 relatedSections 对称。 |
| "6.54" | AI 总结按非空 body 直接展示，否则动态生成，无需 mode。 |
| "6.55" | DQE object 查询、显式字段时间绑定与共享完整结果执行。 |
| "6.56" | DQE output_dims 中的现成数值显式声明为页面度量，保留查询与结果行粒度。 |
| "6.57" | 查询分支页面响应映射，普通指标保留原名。 |
| "6.58" | AI Summary 组合卡准入、显式所在区域和顶部结构约束。 |
| "6.59" | 图表配置项支持字段或常量取值，图表级空态及独立常量仪表。 |
| "6.60" | 表格原文展示证据与独立查询置顶行。 |
| "6.61" | 当前协议版本，支持分页合并源与按行来源导航。 |
| "6.62" | 新增字段列与分组列展示条件、可见字段搜索、用户视图调和及冻结导出；旧表格规则保持。 |
| "6.63" | 组合卡显式筛选工具栏：左侧按钮组与右侧紧凑多下拉。 |
| "6.64" | 饼图表格式图例、显式数值排序与固定类别顺序，默认保留输入行序。 |
| "6.65" | 新增主指标与多行次级指标卡；既有指标卡呈现保持。 |
| "6.66" | 记录逐行保留、多对一补列、成员筛选适用性与有预算分批完整关联。 |
| "6.67" | 查询独立期间消费策略与已应用期间模式展示条件。 |
| "6.68" | 普通DQE显式时间字段绑定，下推日/月范围并保留统计时间槽行为。 |
| "6.69" | 记录关联可省略maxRows以取消行数限制；显式预算保持，字节、超时及完整性检查不变。 |
| "6.70" | 显式层级联动、私有选择输入与完整父子 Excel。 |
| "6.71" | 字段求和可按零处理缺项和全部缺项，并支持单字段分类；原有缺项策略保持。 |
| "6.72" | 分页合并成员支持多个非空原始维度组成唯一行键；旧单字段身份与分页排序保持。 |
| "6.73" | 分页合并成员显式选择前端UUID行键；不保证跨请求业务身份。 |
| "6.74" | 完整结果按稳定维度键取组织并集，再关联单项并计算分类与总分。 |
| "6.75" | 6.75：boolean 候选依赖与统一条件启用。 |
| "6.76" | 6.76：组合源显式按需分页、最后操作成员生效和表格为空条件能力边界。 |
| "6.77" | 期间比较查询、逐度量缺记录策略及百分点格式。 |
| "6.78" | 查询分页期间比较、组合投影缺记录策略与逐行计算 |
| "6.79" | 多条独立查询组成置顶行，列级固定文字。 |
| "6.80" | 表格列前端枚举展示、静态筛选及导出标签。 |
| "6.81" | IOC页头作为首分区首组件，旧根级兼容读取，新页面无隐式页头。 |
| "6.82" | 表格 select 列头固定默认选中值、统一初始化及状态恢复。 |
| "6.83" | 独立完整单行指标通过无键unique关联用于全部主行。 |
| "6.84" | 布尔勾选覆盖维度筛选，完整授权名单为空时产生空结果。 |
| "6.85" | 表头字符串维度参数初值与显式全选不限。 |
| "6.86" | 季度查询使用 quarter 与 YYYY-Qn 起止编码。 |
| "6.87" | 新增同比yoy-p-signed：先保留两位再乘100，按展示值统一符号、颜色与箭头。 |
| "6.88" | 新增人民币双呈现与美元 K/M 金额格式，旧格式语义不变。 |
| "6.89" | 图表系列展示条件与系列、图例、提示项、空闲轴的同步显隐。 |
| "6.90" | 页面数据源完整候选、稳定值去重与父子节点独立单多选。 |
| "6.91" | IOC 页头显式组合 filterControl 与内置标准 Region 的 regionFilter，旧 filterIds 继续读取。 |
| "6.92" | 期间比较可省略 fact，直接按已应用完整期间查询本期、上期和去年同期，无需集成应用截止事实；显式 fact 保持原截止进度语义。 |
| "6.93" | 语义数值格式、设备精度及相对变化基期边界；作者版本6.93。 |
| "6.94" | 柱状图、折线图系列与表格字段列可显式声明展示单位。 |
| "6.95" | 表格单元格 selection.writes 可指定目标筛选的 level，复用统一筛选状态、页头回显和逐层查询绑定。 |
| "6.96" | IOC 页头旧 back:"auto" 可读，已废弃并兼容为 back:true，不再要求下钻来源。 |
| "6.97" | 近一年业务分组及逐字段求和/平均 |
| "6.98" | 显式列头全选入口；静态和动态候选全选后该列不限。 |
| "6.99" | 表格数字列通过 arrowRule 声明固定或按正负映射的箭头；省略不显示。 |
| "6.100" | 维度查询绑定可按筛选条件暂停谓词并保留选择状态。 |
| "6.101" | 对象期间默认生成周期类型与账期，单期等值、多期闭区间，并保留自定义字段与手写查询。 |
| "6.102" | 字段绑定支持时间格式串及固定 UTC+8 转换。 |
| "6.103" | 柱状图字段系列aggregate:avg在前端求均值，原类别并排比较当前值与均值。 |
| "6.104" | 定稿名称默认日期；每页引擎查询、日级适配及失败回退当前日期。 |
| "6.105" | 只读子表可省略行键，查询显式声明默认排序，保留重复记录及完整导出。 |
| "6.106" | 详情标题按片段组合固定文字与多个当前行字段。 |
| "6.107" | 新增普通及带符号的三、四、五位小数格式，最多位数、去尾零、按展示值判断符号方向。 |
| "6.108" | 完整本地表格按最终字段声明初始排序，计算后先排序再分页。 |
| "6.109" | 精确搜索可引用补充数据槽字段，先完整查找匹配行键再约束主查询分页。 |
| "6.110" | 兼容读取版本；本批未引入该版本专属能力。 |
| "6.111" | IOC 页头支持 back:false 显式隐藏，旧 auto 废弃并兼容为 true。 |
| "6.112" | 表头候选搜索框显式配置，新页面默认隐藏，旧页兼容保留原表现。 |
| "6.113" | number-0普通数值整数展示。 |
| "6.114" | 普通及层级维度绑定显式包含与排除。 |
| "6.115" | IOC 页头标题支持普通 URL 导航及显式页面参数、筛选传参。 |
| "6.116" | 对象字段绑定省略data时固定引用main数据槽，组件数据源绑定和FieldReference约束保持。 |
| "6.117" | 记录关联单批超时允许超过120秒，最多180秒，旧版本保持120秒上限。 |
| "6.118" | 记录组合源 auto 自动选择主查询分页或保留全部条件的完整关联；旧页面执行语义不变。 |
| "6.119" | 表格数值列支持按原始绝对值展示阈值，复用颜色和箭头，保留原值。 |
| "6.120" | 标准 IOC 重点绑定通过已有名单候选端口异步准备并兼容旧页；6.120 定稿默认值非阻塞初始化，真实定稿结果按自然日缓存，具备认证上下文的 DQE 网关支持同源浏览器页面复用。 |
| "6.121" | IOC Region 选中代表处时可跨页下钻，直达时替换当前历史记录。 |
| "6.122" | 内联候选行可声明层级，图表工具栏单选结构树按层级选择查询字段。 |
| "6.123" | 普通数值默认千分位，ungrouped 显式关闭。 |
| "6.124" | 联动清空时，原本不限的可选平面维度或金额范围可在新范围校验后自动继续。 |
| "6.125" | 可选动态排除条件独立加载候选并保留选择，候选状态不阻断指标查询。 |
| "6.126" | 指标卡的主次指标行使用 action.selectTab 在当前页面独立选中指定页签。 |
| "6.127" | 指标卡可通过 tipCode 关联指标定义，显示位置为主标题或无主标题单行指标标签。 |
| "6.128" | 柱线组合图的字段折线圆点可按原始数值小于零或大于等于零着色。 |
| "6.129" | 顶层度量结果字段声明 metricCode，主次指标行通过 showDefinition 独立开启气泡。 |
| "6.130" | 可选动态多选排除项可用 defaultWhen 关联一个独立单选维度的实际取值。 |
| "6.131" | 维度筛选器可用 urlParams: false 关闭本页 URL 读写。 |
| "6.132" | 柱状图可声明 order，在前端按结果字段和方向排序类别。 |
| "6.133" | 饼图表格式图例可在字段列声明 colorRule，按正负或固定颜色显示数值。 |
| "6.134" | 柱图和折线图的字段系列可声明 tooltip.colorRule，为悬浮提示中的数值着色。 |
| "6.135" | IOC 页头可用 filterRows 为已认领的筛选声明独立行与小标题。 |
| "6.136" | 指标卡的主、次指标行可为各自的变化项声明 visibleWhen。 |
| "6.137" | 正文分区顶层表格可声明 expand，展开时占满分区整行。 |
| "6.138" | 指标卡主指标行可用 colorRule 给主值着色。 |
| "6.139" | 组织地图共享地理资料与页面级覆盖。 |
| "6.140" | Dashboard 自然期间可从多个定稿名称选取当年最早的有效定稿月。 |
| "6.141" | 地图提示可在同一行绑定主指标与对比值，散点名称可带地图指标。 |
| "6.142" | 表格可显式指定屏幕外框总高度。 |
| "6.143" | 页面顶层可选 i18n 承载多语言译文，统一运行时支持实例级 locale 热切换与英文数值单位换算。 |
| "6.144" | 指标卡行动作支持 filterTable 联动表格表头筛选；表格置顶汇总支持 followFilters 表头过滤联动与 pagedUnion 按成员 byMember 的 sum/ratio 汇总。 |
| "6.145" | 字段 defaultFormat 与组件字段绑定 format 支持 { type: "dictionary", id } 引用集成应用全局注册的展示字典，统一用于表格、地图及导出。 |
| "6.146" | 指标卡主、次指标行的 changes[] 子指标支持声明与主指标行同形的 action（selectTab / filterTable），非空数值点击即可切换页签或联动表格表头筛选。 |
| "6.147" | 指标卡行或子指标变化项点击支持页内锚点滚动定位 scrollTo，可单独或与 selectTab / filterTable 组合使用。 |
| "6.148" | IOC 页头新增标准内置控件 periodFilter（自动拥有 mtime）与 keyOfficeFilter（自动拥有 key-national-only），并与存量 filterControl 完全兼容。 |
| "6.149" | 折线图与柱状图支持 props.seriesField 将单源长表按分类维度动态拆分为多系列，并全面禁止图表字段绑定使用 match。 |
| "6.150" | 本地表格 props.defaultSort[] 支持命名自定义排序表 order（集成应用 sortOrders 注入或自动桥接 IOC region 候选树顺序），作为基线行序不点亮列头箭头并在清空列排序后恢复。 |
| "6.151" | 完整本地结果数据源支持 rowFilter 命名白名单行过滤（集成应用 valueSets 注入或自动桥接 IOC region 候选树，同时作用于表格、地图与导出，候选失败时安全保留源数据）。 |
| "6.152" | 完整数据源 compute 支持按声明键严格去重（distinct）；对象查询显式日期范围绑定（queryField + valueFormat）支持组合 periodPolicy 同步覆写周期类型并下推日历闭区间。 |
| "6.153" | IOC 页头新增标准内置币种切换控件 currencyFilter（自动拥有 currency，display:tabs 单选必填）；同步对齐运行时标题 tooltip 位置与创作期两级页头筛选顺序诊断。 |

<a id="schema-232f70726f706572746965732f6964"></a>

### `$.id`

Schema位置：`#/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f6d657461"></a>

### `$.meta`

Schema位置：`#/properties/meta`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 页面标题和说明等元信息。 |

<a id="schema-232f70726f706572746965732f6d6574612f70726f706572746965732f7469746c65"></a>

### `$.meta.title`

Schema位置：`#/properties/meta/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示标题；是否必需由此处Schema分支决定，不能推断为空时的行为。 |

<a id="schema-232f70726f706572746965732f6d6574612f70726f706572746965732f7469746c652f616c6c4f662f30"></a>

### `$.meta.title · allOf[0]`

Schema位置：`#/properties/meta/properties/title/allOf/0`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f6d6574612f70726f706572746965732f6465736372697074696f6e"></a>

### `$.meta.description`

Schema位置：`#/properties/meta/properties/description`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 说明文本。 |

<a id="schema-232f70726f706572746965732f6c61796f7574"></a>

### `$.layout`

Schema位置：`#/properties/layout`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控布局声明。 |

<a id="schema-232f70726f706572746965732f6c61796f75742f616c6c4f662f30"></a>

### `$.layout · allOf[0]`

Schema位置：`#/properties/layout/allOf/0`。目标：[#/definitions/pageLayoutForm](page.md#schema-232f646566696e6974696f6e732f706167654c61796f7574466f726d)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/pageLayoutForm | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706167654c61796f7574466f726d"></a>

### `@pageLayoutForm`

Schema位置：`#/definitions/pageLayoutForm`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 类型/分支 | enum=["report","dashboard"] | Schema未设默认；装配/运行时默认见语义说明 | report 定宽居中报表外框（缺省）；dashboard 满宽看板外框，中性画布、无外层留白 |

| 允许值 | 解释与适用条件 |
|---|---|
| "report" | 定宽居中报表外框，未声明布局时采用。 |
| "dashboard" | 满宽看板外框。 |

<a id="schema-232f70726f706572746965732f6c61796f7574466f726d"></a>

### `$.layoutForm`

Schema位置：`#/properties/layoutForm`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | deprecated=true | Schema未设默认；装配/运行时默认见语义说明 | 旧布局字段，仅兼容输入；新页面使用 layout |

<a id="schema-232f70726f706572746965732f6c61796f7574466f726d2f616c6c4f662f30"></a>

### `$.layoutForm · allOf[0]`

Schema位置：`#/properties/layoutForm/allOf/0`。目标：[#/definitions/pageLayoutForm](page.md#schema-232f646566696e6974696f6e732f706167654c61796f7574466f726d)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/pageLayoutForm | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64617368626f617264546f6f6c626172"></a>

### `$.dashboardToolbar`

Schema位置：`#/properties/dashboardToolbar`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 旧文档兼容读取字段；渲染统一适配至 IocHeader，新页面使用 iocHeader。 |

<a id="schema-232f70726f706572746965732f64617368626f617264546f6f6c6261722f616c6c4f662f30"></a>

### `$.dashboardToolbar · allOf[0]`

Schema位置：`#/properties/dashboardToolbar/allOf/0`。目标：[#/definitions/dashboardToolbar](page.md#schema-232f646566696e6974696f6e732f64617368626f617264546f6f6c626172)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/dashboardToolbar | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64617368626f617264546f6f6c626172"></a>

### `@dashboardToolbar`

Schema位置：`#/definitions/dashboardToolbar`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | deprecated=true | Schema未设默认；装配/运行时默认见语义说明 | 旧页面兼容字段；统一由 IocHeader 呈现，新页面配置首section首组件 type:iocHeader |

<a id="schema-232f646566696e6974696f6e732f64617368626f617264546f6f6c6261722f616e794f662f30"></a>

### `@dashboardToolbar · anyOf[0]`

Schema位置：`#/definitions/dashboardToolbar/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | enum=["visible","hidden"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "visible" | 显示统一工具栏。 |
| "hidden" | 隐藏统一工具栏，适用于页面已有自有页头。 |

<a id="schema-232f646566696e6974696f6e732f64617368626f617264546f6f6c6261722f616e794f662f31"></a>

### `@dashboardToolbar · anyOf[1]`

Schema位置：`#/definitions/dashboardToolbar/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["variant"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f64617368626f617264546f6f6c6261722f616e794f662f312f70726f706572746965732f76617269616e74"></a>

### `@dashboardToolbar · anyOf[1].variant`

Schema位置：`#/definitions/dashboardToolbar/anyOf/1/properties/variant`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="compact" | Schema未设默认；装配/运行时默认见语义说明 | 此组件支持的受控呈现变体，不能跨类型复用枚举。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "compact" | 时间点去掉分隔符后送出，例如 202604。 |

<a id="schema-232f646566696e6974696f6e732f64617368626f617264546f6f6c6261722f616e794f662f312f70726f706572746965732f726561644f6e6c79"></a>

### `@dashboardToolbar · anyOf[1].readOnly`

Schema位置：`#/definitions/dashboardToolbar/anyOf/1/properties/readOnly`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 只读呈现标记，不是服务端权限保证。 |

<a id="schema-232f646566696e6974696f6e732f64617368626f617264546f6f6c6261722f616e794f662f312f70726f706572746965732f6e6f7465"></a>

### `@dashboardToolbar · anyOf[1].note`

Schema位置：`#/definitions/dashboardToolbar/anyOf/1/properties/note`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 补充说明文本。 |

<a id="schema-232f70726f706572746965732f696f63486561646572"></a>

### `$.iocHeader`

Schema位置：`#/properties/iocHeader`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | deprecated=true; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | IOC页级身份与筛选位置声明；不承担查询编排，见page.md的IOC公共页头。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e74697479"></a>

### `$.iocHeader.identity`

Schema位置：`#/properties/iocHeader/properties/identity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 可选身份行；省略不自动使用目录标题。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c65"></a>

### `$.iocHeader.identity.title`

Schema位置：`#/properties/iocHeader/properties/identity/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示标题；是否必需由此处Schema分支决定，不能推断为空时的行为。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c652f616c6c4f662f30"></a>

### `$.iocHeader.identity.title · allOf[0]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/title/allOf/0`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e61766967617465"></a>

### `$.iocHeader.identity.titleNavigate`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["href"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 6.115：标题的普通导航目标；必须有 title，无行上下文，静态导出仅保留文字。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f76697369626c655768656e"></a>

### `$.iocHeader.identity.titleNavigate.visibleWhen`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `$.iocHeader.identity.titleNavigate.visibleWhen · allOf[0]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f656e61626c65645768656e"></a>

### `$.iocHeader.identity.titleNavigate.enabledWhen`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/enabledWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 可见入口的执行条件；执行时重新判定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f656e61626c65645768656e2f616c6c4f662f30"></a>

### `$.iocHeader.identity.titleNavigate.enabledWhen · allOf[0]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/enabledWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f68726566"></a>

### `$.iocHeader.identity.titleNavigate.href`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/href`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 目标URL，必须通过安全协议及结构检查。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f76616c6964617465546172676574496e70757473"></a>

### `$.iocHeader.identity.titleNavigate.validateTargetInputs`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/validateTargetInputs`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | const=true | Schema未设默认；装配/运行时默认见语义说明 | 显式要求集成应用提供目标输入投影后才允许跨页导航；仅传URL输入，不恢复视图。 |

| 允许值 | 解释与适用条件 |
|---|---|
| true | 用于选择$.iocHeader.identity.titleNavigate.validateTargetInputs分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f7175657279"></a>

### `$.iocHeader.identity.titleNavigate.query`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 受控查询定义，或导航URL参数映射，按所属结构判别。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f70657274696573"></a>

### `$.iocHeader.identity.titleNavigate.query{key}`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f30"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[0]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f736f75726365"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[0].source`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="row" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "row" | 用于选择$.iocHeader.identity.titleNavigate.query{key} · oneOf[0].source分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f6669656c64"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[0].field`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f31"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[1]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f736f75726365"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[1].source`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="param" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "param" | 用于选择$.iocHeader.identity.titleNavigate.query{key} · oneOf[1].source分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f6964"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[1].id`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f32"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[2]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f736f75726365"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[2].source`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="filter" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "filter" | 用于选择$.iocHeader.identity.titleNavigate.query{key} · oneOf[2].source分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f6964"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[2].id`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f70617274"></a>

### `$.iocHeader.identity.titleNavigate.query{key} · oneOf[2].part`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2/properties/part`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["value","from","to","level","mode"] | Schema未设默认；装配/运行时默认见语义说明 | 引用分量；导航支持value/from/to/level及modes的mode，期间事实只接受固定事实part并按kind校验。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "value" | 普通单值/多值输入部分。 |
| "from" | 范围起点部分。 |
| "to" | 范围终点部分。 |
| "level" | 层级维度的层级部分。 |
| "mode" | 导航引用已应用时间模式；只允许display=modes范围筛选，与from/to一起构造目标URL。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f70726f70657274794e616d6573"></a>

### `$.iocHeader.identity.titleNavigate.query · propertyNames`

Schema位置：`#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f636f6465"></a>

### `$.iocHeader.identity.code`

Schema位置：`#/properties/iocHeader/properties/identity/properties/code`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["label","value"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 标签与业务编码整体显示；缺值整体省略。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f636f64652f70726f706572746965732f6c6162656c"></a>

### `$.iocHeader.identity.code.label`

Schema位置：`#/properties/iocHeader/properties/identity/properties/code/properties/label`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f636f64652f70726f706572746965732f76616c7565"></a>

### `$.iocHeader.identity.code.value`

Schema位置：`#/properties/iocHeader/properties/identity/properties/code/properties/value`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f6465736372697074696f6e"></a>

### `$.iocHeader.identity.description`

Schema位置：`#/properties/iocHeader/properties/identity/properties/description`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["text"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 说明文本。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f6465736372697074696f6e2f70726f706572746965732f74657874"></a>

### `$.iocHeader.identity.description.text`

Schema位置：`#/properties/iocHeader/properties/identity/properties/description/properties/text`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 纯文本说明，沿用TextValue引用。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f6465736372697074696f6e2f70726f706572746965732f70726573656e746174696f6e"></a>

### `$.iocHeader.identity.description.presentation`

Schema位置：`#/properties/iocHeader/properties/identity/properties/description/properties/presentation`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["inline","tooltip"] | Schema未设默认；装配/运行时默认见语义说明 | 说明直接显示或通过键盘可达说明入口展开。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "inline" | 在身份区直接显示说明。 |
| "tooltip" | 通过可聚焦说明入口展开完整文字。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f74616773"></a>

### `$.iocHeader.identity.tags`

Schema位置：`#/properties/iocHeader/properties/identity/properties/tags`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 标签集合。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d73"></a>

### `$.iocHeader.identity.tags[]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/tags/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","text"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d732f70726f706572746965732f6964"></a>

### `$.iocHeader.identity.tags[].id`

Schema位置：`#/properties/iocHeader/properties/identity/properties/tags/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d732f70726f706572746965732f74657874"></a>

### `$.iocHeader.identity.tags[].text`

Schema位置：`#/properties/iocHeader/properties/identity/properties/tags/items/properties/text`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 业务标签文字；缺值不产生空色块。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d732f70726f706572746965732f746f6e65"></a>

### `$.iocHeader.identity.tags[].tone`

Schema位置：`#/properties/iocHeader/properties/identity/properties/tags/items/properties/tone`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["neutral","info","success","warning","danger"] | Schema未设默认；装配/运行时默认见语义说明 | 受控内容语气/正负语义。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "neutral" | 中性标签，不推断业务含义。 |
| "info" | 提示信息标签。 |
| "success" | 显式成功语义标签。 |
| "warning" | 显式提醒语义标签。 |
| "danger" | 显式危险语义标签。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f6661637473"></a>

### `$.iocHeader.identity.facts`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 显式期间/时间事实；不根据类别自动生成当前时间。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d73"></a>

### `$.iocHeader.identity.facts[]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","kind","label","value"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f6964"></a>

### `$.iocHeader.identity.facts[].id`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f6b696e64"></a>

### `$.iocHeader.identity.facts[].kind`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["queryPeriod","latestDataPeriod","refreshedAt","generatedAt"] | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "queryPeriod" | 显式已应用查询期间。 |
| "latestDataPeriod" | 由可信输入给出的最新数据期。 |
| "refreshedAt" | 可信数据刷新时间，缺值省略。 |
| "generatedAt" | 可信页面生成时间，缺值省略。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `$.iocHeader.identity.facts[].label`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/label`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c7565"></a>

### `$.iocHeader.identity.facts[].value`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f30"></a>

### `$.iocHeader.identity.facts[].value · anyOf[0]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/value/anyOf/0`。目标：[#/definitions/nonEmptyTextValue](params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f31"></a>

### `$.iocHeader.identity.facts[].value · anyOf[1]`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/value/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["fact","part"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f312f70726f706572746965732f66616374"></a>

### `$.iocHeader.identity.facts[].value · anyOf[1].fact`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/value/anyOf/1/properties/fact`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只用于IOC facts.value及availability；从可信displayInputs源读取，不从URL或Page数据推断。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f312f70726f706572746965732f70617274"></a>

### `$.iocHeader.identity.facts[].value · anyOf[1].part`

Schema位置：`#/properties/iocHeader/properties/identity/properties/facts/items/properties/value/anyOf/1/properties/part`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["latest","latestComplete","refreshedAt","generatedAt"] | Schema未设默认；装配/运行时默认见语义说明 | 引用分量；导航支持value/from/to/level及modes的mode，期间事实只接受固定事实part并按kind校验。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |
| "refreshedAt" | 可信服务实际刷新时间，使用带时区ISO输入；不取浏览器当前时间。 |
| "generatedAt" | 可信产物生成时间，使用带时区ISO输入；不取浏览器当前时间。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6261636b"></a>

### `$.iocHeader.back`

Schema位置：`#/properties/iocHeader/properties/back`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 返回意图；true 启用，6.111 起 false 显式隐藏，省略隐藏；旧 auto 已废弃但等同 true。默认按浏览器后退能力显示并调用 history.back()，可选 navigation.back 覆盖，无需来源记录。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6261636b2f616e794f662f30"></a>

### `$.iocHeader.back · anyOf[0]`

Schema位置：`#/properties/iocHeader/properties/back/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6261636b2f616e794f662f31"></a>

### `$.iocHeader.back · anyOf[1]`

Schema位置：`#/properties/iocHeader/properties/back/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | const="auto" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "auto" | 由当前组件既有自动规则选择。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f726561644f6e6c79"></a>

### `$.iocHeader.readOnly`

Schema位置：`#/properties/iocHeader/properties/readOnly`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.41：页内筛选只读，所有用户筛选写入共用只读门禁；不是服务权限。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f6e6f7465"></a>

### `$.iocHeader.note`

Schema位置：`#/properties/iocHeader/properties/note`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 页头说明；可用于只读原因，纯文本。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f66696c746572496473"></a>

### `$.iocHeader.filterIds`

Schema位置：`#/properties/iocHeader/properties/filterIds`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 按序唯一认领静态可见的页级筛选；不含图表独立或详情私有筛选。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f66696c7465724964732f6974656d73"></a>

### `$.iocHeader.filterIds[]`

Schema位置：`#/properties/iocHeader/properties/filterIds/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e7473"></a>

### `$.iocHeader.components`

Schema位置：`#/properties/iocHeader/properties/components`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 受控子组件集合；容器白名单与顶层集合不同。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d73"></a>

### `$.iocHeader.components[]`

Schema位置：`#/properties/iocHeader/properties/components/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f30"></a>

### `$.iocHeader.components[] · oneOf[0]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type","props"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f6964"></a>

### `$.iocHeader.components[] · oneOf[0].id`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/0/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f74797065"></a>

### `$.iocHeader.components[] · oneOf[0].type`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/0/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="filterControl" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "filterControl" | 用于选择$.iocHeader.components[] · oneOf[0].type分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f70726f7073"></a>

### `$.iocHeader.components[] · oneOf[0].props`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/0/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | required=["filterId"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f70726f70732f70726f706572746965732f66696c7465724964"></a>

### `$.iocHeader.components[] · oneOf[0].props.filterId`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/0/properties/props/properties/filterId`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 显式引用当前页面已声明筛选器；timeModes要求modes范围，queryModes要求固定必选单选，metricByFilter要求required单选枚举。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f31"></a>

### `$.iocHeader.components[] · oneOf[1]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f6964"></a>

### `$.iocHeader.components[] · oneOf[1].id`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f74797065"></a>

### `$.iocHeader.components[] · oneOf[1].type`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="regionFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "regionFilter" | 用于选择$.iocHeader.components[] · oneOf[1].type分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f7073"></a>

### `$.iocHeader.components[] · oneOf[1].props`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e61766967617465"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["href"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 代表处跨页下钻目标，页面声明 URL 和显式传参，引擎自动携带 rep-office。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f68726566"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.href`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/href`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 目标URL，必须通过安全协议及结构检查。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f7175657279"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 受控查询定义，或导航URL参数映射，按所属结构判别。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f70657274696573"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key}`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f30"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f736f75726365"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0].source`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="row" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "row" | 用于选择$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0].source分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f6669656c64"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0].field`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f31"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f736f75726365"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1].source`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="param" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "param" | 用于选择$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1].source分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f6964"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1].id`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f32"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f736f75726365"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].source`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="filter" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "filter" | 用于选择$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].source分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f6964"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].id`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f70617274"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].part`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2/properties/part`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["value","from","to","level","mode"] | Schema未设默认；装配/运行时默认见语义说明 | 引用分量；导航支持value/from/to/level及modes的mode，期间事实只接受固定事实part并按kind校验。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "value" | 普通单值/多值输入部分。 |
| "from" | 范围起点部分。 |
| "to" | 范围终点部分。 |
| "level" | 层级维度的层级部分。 |
| "mode" | 导航引用已应用时间模式；只允许display=modes范围筛选，与from/to一起构造目标URL。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f70726f70657274794e616d6573"></a>

### `$.iocHeader.components[] · oneOf[1].props.officeNavigate.query · propertyNames`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f32"></a>

### `$.iocHeader.components[] · oneOf[2]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f6964"></a>

### `$.iocHeader.components[] · oneOf[2].id`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f74797065"></a>

### `$.iocHeader.components[] · oneOf[2].type`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="periodFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "periodFilter" | 用于选择$.iocHeader.components[] · oneOf[2].type分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f7073"></a>

### `$.iocHeader.components[] · oneOf[2].props`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f6c6162656c"></a>

### `$.iocHeader.components[] · oneOf[2].props.label`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f707265636973696f6e"></a>

### `$.iocHeader.components[] · oneOf[2].props.precision`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/precision`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["month","date"] | Schema未设默认；装配/运行时默认见语义说明 | 显示精度，不改原始数据。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f706572696f644d6f646573"></a>

### `$.iocHeader.components[] · oneOf[2].props.periodModes`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/periodModes`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 6.148：内置 periodFilter 允许切换的自然期间模式列表；省略时支持全部自然期间模式。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f706572696f644d6f6465732f6974656d73"></a>

### `$.iocHeader.components[] · oneOf[2].props.periodModes[]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/periodModes/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | enum=["year","quarter","month","last12Months"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "year" | 年粒度。 |
| "quarter" | 季度粒度。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "last12Months" | 当前月之前十二个完整月份，显示只读范围。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f7265717569726564"></a>

### `$.iocHeader.components[] · oneOf[2].props.required`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f6d696e"></a>

### `$.iocHeader.components[] · oneOf[2].props.min`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/min`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 量表下界。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f6d6178"></a>

### `$.iocHeader.components[] · oneOf[2].props.max`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f64697361626c65467574757265"></a>

### `$.iocHeader.components[] · oneOf[2].props.disableFuture`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/disableFuture`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 默认保持禁止未来期间；显式false取消该项限制，仍受min/max/可信期间及禁选范围约束。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c697479"></a>

### `$.iocHeader.components[] · oneOf[2].props.availability`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/availability`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["fact","max"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 具名可信期间事实；initial与default/initialParam互斥，max独立校验。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f66616374"></a>

### `$.iocHeader.components[] · oneOf[2].props.availability.fact`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/availability/properties/fact`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只用于IOC facts.value及availability；从可信displayInputs源读取，不从URL或Page数据推断。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f696e697469616c"></a>

### `$.iocHeader.components[] · oneOf[2].props.availability.initial`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/availability/properties/initial`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 与声明查询条件匹配的内嵌初始行。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f6d6178"></a>

### `$.iocHeader.components[] · oneOf[2].props.availability.max`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/availability/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f626c6f636b4d697373696e67"></a>

### `$.iocHeader.components[] · oneOf[2].props.availability.blockMissing`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/availability/properties/blockMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | const=true | Schema未设默认；装配/运行时默认见语义说明 | 仅显式true时禁选missingRanges；缺数默认仍可查询空结果。 |

| 允许值 | 解释与适用条件 |
|---|---|
| true | 用于选择$.iocHeader.components[] · oneOf[2].props.availability.blockMissing分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c74"></a>

### `$.iocHeader.components[] · oneOf[2].props.default`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c742f616c6c4f662f30"></a>

### `$.iocHeader.components[] · oneOf[2].props.default · allOf[0]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/2/properties/props/properties/default/allOf/0`。目标：[#/definitions/periodSelection](filters.md#schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/periodSelection | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f33"></a>

### `$.iocHeader.components[] · oneOf[3]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/3`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f6964"></a>

### `$.iocHeader.components[] · oneOf[3].id`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/3/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f74797065"></a>

### `$.iocHeader.components[] · oneOf[3].type`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/3/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="keyOfficeFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "keyOfficeFilter" | 用于选择$.iocHeader.components[] · oneOf[3].type分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f70726f7073"></a>

### `$.iocHeader.components[] · oneOf[3].props`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/3/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f70726f70732f70726f706572746965732f6c6162656c"></a>

### `$.iocHeader.components[] · oneOf[3].props.label`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/3/properties/props/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c74"></a>

### `$.iocHeader.components[] · oneOf[3].props.default`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/3/properties/props/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f34"></a>

### `$.iocHeader.components[] · oneOf[4]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f6964"></a>

### `$.iocHeader.components[] · oneOf[4].id`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f74797065"></a>

### `$.iocHeader.components[] · oneOf[4].type`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="currencyFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "currencyFilter" | 用于选择$.iocHeader.components[] · oneOf[4].type分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f7073"></a>

### `$.iocHeader.components[] · oneOf[4].props`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6c6162656c"></a>

### `$.iocHeader.components[] · oneOf[4].props.label`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e73"></a>

### `$.iocHeader.components[] · oneOf[4].props.options`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props/properties/options`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=2; maxItems=4 | Schema未设默认；装配/运行时默认见语义说明 | 6.153：内置 currencyFilter 可选币种列表（须含人民币与美元，省略默认 CNY/USD）。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d73"></a>

### `$.iocHeader.components[] · oneOf[4].props.options[]`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props/properties/options/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["value","label"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f76616c7565"></a>

### `$.iocHeader.components[] · oneOf[4].props.options[].value`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props/properties/options/items/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `$.iocHeader.components[] · oneOf[4].props.options[].label`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props/properties/options/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f64697361626c6564"></a>

### `$.iocHeader.components[] · oneOf[4].props.options[].disabled`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props/properties/options/items/properties/disabled`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.153：标记该币种选项禁用不可选。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c74"></a>

### `$.iocHeader.components[] · oneOf[4].props.default`

Schema位置：`#/properties/iocHeader/properties/components/items/oneOf/4/properties/props/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f70726573656e746174696f6e"></a>

### `$.iocHeader.presentation`

Schema位置：`#/properties/iocHeader/properties/presentation`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 仅改变密度和折叠，不改变筛选语义。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f70726573656e746174696f6e2f70726f706572746965732f64656e73697479"></a>

### `$.iocHeader.presentation.density`

Schema位置：`#/properties/iocHeader/properties/presentation/properties/density`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["normal","compact"] | Schema未设默认；装配/运行时默认见语义说明 | 普通或紧凑页头。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "normal" | 正常密度（缺省）。 |
| "compact" | 紧凑密度，不改查询。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f70726573656e746174696f6e2f70726f706572746965732f636f6c6c61707365"></a>

### `$.iocHeader.presentation.collapse`

Schema位置：`#/properties/iocHeader/properties/presentation/properties/collapse`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["none","firstRow","overflow"] | Schema未设默认；装配/运行时默认见语义说明 | 保持全部筛选或按实测首行折叠；隐藏项退出焦点序列。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "none" | 全部展开（缺省）。 |
| "firstRow" | 按实际换行收起到首行。 |
| "overflow" | 按数量组织筛选；密集时前四项常驻，其余进入更多筛选，搜索放回内容区。compact 不收纳。 |

<a id="schema-232f70726f706572746965732f696f634865616465722f70726f706572746965732f70726573656e746174696f6e2f70726f706572746965732f6c61796f7574"></a>

### `$.iocHeader.presentation.layout`

Schema位置：`#/properties/iocHeader/properties/presentation/properties/layout`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["stacked","inline"] | Schema未设默认；装配/运行时默认见语义说明 | 6.41：stacked 身份与筛选上下排，inline 身份与筛选行内排布；按集成应用容器响应。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "stacked" | 身份区与筛选区上下排布；缺省。 |
| "inline" | 标题与筛选行内排布；窄容器换行。 |

<a id="schema-232f70726f706572746965732f73747269637455524c496e70757473"></a>

### `$.strictURLInputs`

Schema位置：`#/properties/strictURLInputs`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | const=true | Schema未设默认；装配/运行时默认见语义说明 | 显式开启目标页URL输入严格校验；省略保留兼容读取，文档规范化升版本不会自动开启。 |

| 允许值 | 解释与适用条件 |
|---|---|
| true | 用于选择$.strictURLInputs分支；同分支其它约束同时成立。 |

<a id="schema-232f70726f706572746965732f706172616d73"></a>

### `$.params`

Schema位置：`#/properties/params`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 一次初始化的不可变页面参数声明。 |

<a id="schema-232f70726f706572746965732f706172616d732f616e794f662f30"></a>

### `$.params · anyOf[0]`

Schema位置：`#/properties/params/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 独立分支（不合并required） | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f706172616d732f616e794f662f302f6974656d73"></a>

### `$.params · anyOf[0][]`

Schema位置：`#/properties/params/anyOf/0/items`。目标：[#/definitions/pageParam](params-and-text-values.md#schema-232f646566696e6974696f6e732f70616765506172616d)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/pageParam | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f706172616d732f616e794f662f31"></a>

### `$.params · anyOf[1]`

Schema位置：`#/properties/params/anyOf/1`。目标：[#/definitions/groupedPageParams](params-and-text-values.md#schema-232f646566696e6974696f6e732f67726f7570656450616765506172616d73)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/groupedPageParams | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64617461536f7572636573"></a>

### `$.dataSources`

Schema位置：`#/properties/dataSources`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | propertyNames={"type":"string","pattern":"^[a-z0-9][a-z0-9-]*$"} | Schema未设默认；装配/运行时默认见语义说明 | 命名页面数据源集合，键为源id。 |

<a id="schema-232f70726f706572746965732f64617461536f75726365732f6164646974696f6e616c50726f70657274696573"></a>

### `$.dataSources{key}`

Schema位置：`#/properties/dataSources/additionalProperties`。目标：[#/definitions/dataSource](data-sources.md#schema-232f646566696e6974696f6e732f64617461536f75726365)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/dataSource | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64617461536f75726365732f70726f70657274794e616d6573"></a>

### `$.dataSources · propertyNames`

Schema位置：`#/properties/dataSources/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f66696c74657273"></a>

### `$.filters`

Schema位置：`#/properties/filters`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 页面筛选器声明集合。 |

<a id="schema-232f70726f706572746965732f66696c746572732f6974656d73"></a>

### `$.filters[]`

Schema位置：`#/properties/filters/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f66696c746572732f6974656d732f6f6e654f662f30"></a>

### `$.filters[] · oneOf[0]`

Schema位置：`#/properties/filters/items/oneOf/0`。目标：[#/definitions/dimensionFilter](filters.md#schema-232f646566696e6974696f6e732f64696d656e73696f6e46696c746572)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/dimensionFilter | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f66696c746572732f6974656d732f6f6e654f662f31"></a>

### `$.filters[] · oneOf[1]`

Schema位置：`#/properties/filters/items/oneOf/1`。目标：[#/definitions/timeRangeFilter](filters.md#schema-232f646566696e6974696f6e732f74696d6552616e676546696c746572)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/timeRangeFilter | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f66696c746572732f6974656d732f6f6e654f662f32"></a>

### `$.filters[] · oneOf[2]`

Schema位置：`#/properties/filters/items/oneOf/2`。目标：[#/definitions/timePointFilter](filters.md#schema-232f646566696e6974696f6e732f74696d65506f696e7446696c746572)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/timePointFilter | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f66696c746572732f6974656d732f6f6e654f662f33"></a>

### `$.filters[] · oneOf[3]`

Schema位置：`#/properties/filters/items/oneOf/3`。目标：[#/definitions/booleanFilter](filters.md#schema-232f646566696e6974696f6e732f626f6f6c65616e46696c746572)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/booleanFilter | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f66696c746572732f6974656d732f6f6e654f662f34"></a>

### `$.filters[] · oneOf[4]`

Schema位置：`#/properties/filters/items/oneOf/4`。目标：[#/definitions/numberRangeFilter](filters.md#schema-232f646566696e6974696f6e732f6e756d62657252616e676546696c746572)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/numberRangeFilter | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f66696c746572732f6974656d732f6f6e654f662f35"></a>

### `$.filters[] · oneOf[5]`

Schema位置：`#/properties/filters/items/oneOf/5`。目标：[#/definitions/searchFilter](filters.md#schema-232f646566696e6974696f6e732f73656172636846696c746572)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/searchFilter | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c5669657773"></a>

### `$.detailViews`

Schema位置：`#/properties/detailViews`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 按 id 声明快照或独立查询详情；导出页面不包含详情浮层。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d73"></a>

### `$.detailViews[]`

Schema位置：`#/properties/detailViews/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","mode","components"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f6964"></a>

### `$.detailViews[].id`

Schema位置：`#/properties/detailViews/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f6d6f6465"></a>

### `$.detailViews[].mode`

Schema位置：`#/properties/detailViews/items/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["snapshot","query"] | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "snapshot" | 消费主页面同一份快照，不另查详情数据。 |
| "query" | 详情显式独立参数和查询，打开时执行。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f66696c74657273"></a>

### `$.detailViews[].filters`

Schema位置：`#/properties/detailViews/items/properties/filters`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 页面筛选器声明集合。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f66696c746572732f6974656d73"></a>

### `$.detailViews[].filters[]`

Schema位置：`#/properties/detailViews/items/properties/filters/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e7473"></a>

### `$.detailViews[].components`

Schema位置：`#/properties/detailViews/items/properties/components`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 受控子组件集合；容器白名单与顶层集合不同。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d73"></a>

### `$.detailViews[].components[]`

Schema位置：`#/properties/detailViews/items/properties/components/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f30"></a>

### `$.detailViews[].components[] · oneOf[0]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/0`。目标：[#/definitions/reportHeaderComponent](components/reportHeader.md#schema-232f646566696e6974696f6e732f7265706f7274486561646572436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/reportHeaderComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f31"></a>

### `$.detailViews[].components[] · oneOf[1]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/1`。目标：[#/definitions/metricCardComponent](components/metricCard.md#schema-232f646566696e6974696f6e732f6d657472696343617264436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/metricCardComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f32"></a>

### `$.detailViews[].components[] · oneOf[2]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/2`。目标：[#/definitions/barChartComponent](components/barChart.md#schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/barChartComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f33"></a>

### `$.detailViews[].components[] · oneOf[3]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/3`。目标：[#/definitions/lineChartComponent](components/lineChart.md#schema-232f646566696e6974696f6e732f6c696e654368617274436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/lineChartComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f34"></a>

### `$.detailViews[].components[] · oneOf[4]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/4`。目标：[#/definitions/pieChartComponent](components/pieChart.md#schema-232f646566696e6974696f6e732f7069654368617274436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/pieChartComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f35"></a>

### `$.detailViews[].components[] · oneOf[5]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/5`。目标：[#/definitions/tableComponent](components/table.md#schema-232f646566696e6974696f6e732f7461626c65436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/tableComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f36"></a>

### `$.detailViews[].components[] · oneOf[6]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/6`。目标：[#/definitions/mapChartComponent](components/mapChart.md#schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapChartComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f37"></a>

### `$.detailViews[].components[] · oneOf[7]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/7`。目标：[#/definitions/gaugeComponent](components/gauge.md#schema-232f646566696e6974696f6e732f6761756765436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/gaugeComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f38"></a>

### `$.detailViews[].components[] · oneOf[8]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/8`。目标：[#/definitions/tabContainerComponent](components/tabContainer.md#schema-232f646566696e6974696f6e732f746162436f6e7461696e6572436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/tabContainerComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f39"></a>

### `$.detailViews[].components[] · oneOf[9]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/9`。目标：[#/definitions/compositeCardComponent](components/compositeCard.md#schema-232f646566696e6974696f6e732f636f6d706f7369746543617264436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/compositeCardComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3130"></a>

### `$.detailViews[].components[] · oneOf[10]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/10`。目标：[#/definitions/rankingCardComponent](components/rankingCard.md#schema-232f646566696e6974696f6e732f72616e6b696e6743617264436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/rankingCardComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3131"></a>

### `$.detailViews[].components[] · oneOf[11]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/11`。目标：[#/definitions/rankingDetailCardComponent](components/rankingDetailCard.md#schema-232f646566696e6974696f6e732f72616e6b696e6744657461696c43617264436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/rankingDetailCardComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3132"></a>

### `$.detailViews[].components[] · oneOf[12]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/12`。目标：[#/definitions/keyValuePanelComponent](components/keyValuePanel.md#schema-232f646566696e6974696f6e732f6b657956616c756550616e656c436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/keyValuePanelComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3133"></a>

### `$.detailViews[].components[] · oneOf[13]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/13`。目标：[#/definitions/categoryBreakdownComponent](components/categoryBreakdown.md#schema-232f646566696e6974696f6e732f63617465676f7279427265616b646f776e436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/categoryBreakdownComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3134"></a>

### `$.detailViews[].components[] · oneOf[14]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/14`。目标：[#/definitions/fieldTextComponent](components/fieldText.md#schema-232f646566696e6974696f6e732f6669656c6454657874436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldTextComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3135"></a>

### `$.detailViews[].components[] · oneOf[15]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/15`。目标：[#/definitions/textComponent](components/text.md#schema-232f646566696e6974696f6e732f74657874436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3136"></a>

### `$.detailViews[].components[] · oneOf[16]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/16`。目标：[#/definitions/aiSummaryComponent](components/aiSummary.md#schema-232f646566696e6974696f6e732f616953756d6d617279436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/aiSummaryComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3137"></a>

### `$.detailViews[].components[] · oneOf[17]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/17`。目标：[#/definitions/buttonComponent](components/button.md#schema-232f646566696e6974696f6e732f627574746f6e436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/buttonComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3138"></a>

### `$.detailViews[].components[] · oneOf[18]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/18`。目标：[#/definitions/filterGroupComponent](components/filterGroup.md#schema-232f646566696e6974696f6e732f66696c74657247726f7570436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/filterGroupComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64657461696c56696577732f6974656d732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f3139"></a>

### `$.detailViews[].components[] · oneOf[19]`

Schema位置：`#/properties/detailViews/items/properties/components/items/oneOf/19`。目标：[#/definitions/iocHeaderComponent](components/iocHeader.md#schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e74)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/iocHeaderComponent | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f6d61704f7665727269646573"></a>

### `$.mapOverrides`

Schema位置：`#/properties/mapOverrides`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 本页按实际底图和组织覆盖共享地理资料。 |

<a id="schema-232f70726f706572746965732f6d61704f76657272696465732f70726f706572746965732f776f726c64"></a>

### `$.mapOverrides.world`

Schema位置：`#/properties/mapOverrides/properties/world`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 世界底图的组织地理资料。 |

<a id="schema-232f70726f706572746965732f6d61704f76657272696465732f70726f706572746965732f776f726c642f616c6c4f662f30"></a>

### `$.mapOverrides.world · allOf[0]`

Schema位置：`#/properties/mapOverrides/properties/world/allOf/0`。目标：[#/definitions/mapGeographyLevels](components/mapChart.md#schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c73)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapGeographyLevels | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f6d61704f76657272696465732f70726f706572746965732f6368696e61"></a>

### `$.mapOverrides.china`

Schema位置：`#/properties/mapOverrides/properties/china`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 中国底图的组织地理资料。 |

<a id="schema-232f70726f706572746965732f6d61704f76657272696465732f70726f706572746965732f6368696e612f616c6c4f662f30"></a>

### `$.mapOverrides.china · allOf[0]`

Schema位置：`#/properties/mapOverrides/properties/china/allOf/0`。目标：[#/definitions/mapGeographyLevels](components/mapChart.md#schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c73)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapGeographyLevels | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f757073"></a>

### `$.sectionGroups`

Schema位置：`#/properties/sectionGroups`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 声明互斥内容分区组；导出展开全部分区。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570732f6974656d73"></a>

### `$.sectionGroups[]`

Schema位置：`#/properties/sectionGroups/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","label","sectionIds"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570732f6974656d732f70726f706572746965732f6964"></a>

### `$.sectionGroups[].id`

Schema位置：`#/properties/sectionGroups/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570732f6974656d732f70726f706572746965732f76697369626c655768656e"></a>

### `$.sectionGroups[].visibleWhen`

Schema位置：`#/properties/sectionGroups/items/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570732f6974656d732f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `$.sectionGroups[].visibleWhen · allOf[0]`

Schema位置：`#/properties/sectionGroups/items/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `$.sectionGroups[].label`

Schema位置：`#/properties/sectionGroups/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570732f6974656d732f70726f706572746965732f73656374696f6e496473"></a>

### `$.sectionGroups[].sectionIds`

Schema位置：`#/properties/sectionGroups/items/properties/sectionIds`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 该组包含的分区 id 有序列表。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570732f6974656d732f70726f706572746965732f73656374696f6e4964732f6974656d73"></a>

### `$.sectionGroups[].sectionIds[]`

Schema位置：`#/properties/sectionGroups/items/properties/sectionIds/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f64656661756c7453656374696f6e47726f7570"></a>

### `$.defaultSectionGroup`

Schema位置：`#/properties/defaultSectionGroup`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 默认内容分区组 id。 |

<a id="schema-232f70726f706572746965732f73656374696f6e47726f7570506172616d"></a>

### `$.sectionGroupParam`

Schema位置：`#/properties/sectionGroupParam`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 初始化内容分区组的 URL 参数名。 |

<a id="schema-232f70726f706572746965732f73656374696f6e416e63686f7273"></a>

### `$.sectionAnchors`

Schema位置：`#/properties/sectionAnchors`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 章节定位项；不隐式改变日期筛选。 |

<a id="schema-232f70726f706572746965732f73656374696f6e416e63686f72732f6974656d73"></a>

### `$.sectionAnchors[]`

Schema位置：`#/properties/sectionAnchors/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["sectionId","label"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f73656374696f6e416e63686f72732f6974656d732f70726f706572746965732f73656374696f6e4964"></a>

### `$.sectionAnchors[].sectionId`

Schema位置：`#/properties/sectionAnchors/items/properties/sectionId`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 定位目标内容分区 id。 |

<a id="schema-232f70726f706572746965732f73656374696f6e416e63686f72732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `$.sectionAnchors[].label`

Schema位置：`#/properties/sectionAnchors/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f70726f706572746965732f73656374696f6e73"></a>

### `$.sections`

Schema位置：`#/properties/sections`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 有序内容分区集合。 |

<a id="schema-232f70726f706572746965732f73656374696f6e732f6974656d73"></a>

### `$.sections[]`

Schema位置：`#/properties/sections/items`。目标：[#/definitions/section](sections-and-layout.md#schema-232f646566696e6974696f6e732f73656374696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/section | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f70726f706572746965732f6931386e"></a>

### `$.i18n`

Schema位置：`#/properties/i18n`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.143：页面多语言译文（自包含目标语种译文与极少数路径覆盖）。 |

<a id="schema-232f70726f706572746965732f6931386e2f616c6c4f662f30"></a>

### `$.i18n · allOf[0]`

Schema位置：`#/properties/i18n/allOf/0`。目标：[#/definitions/pageI18n](page.md#schema-232f646566696e6974696f6e732f706167654931386e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/pageI18n | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706167654931386e"></a>

### `@pageI18n`

Schema位置：`#/definitions/pageI18n`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["locales"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 页面多语言译文（6.143）：原业务节点保持源语言写法，此处承载自包含目标语种译文与极少数局部覆盖 |

<a id="schema-232f646566696e6974696f6e732f706167654931386e2f70726f706572746965732f64656661756c744c6f63616c65"></a>

### `@pageI18n.defaultLocale`

Schema位置：`#/definitions/pageI18n/properties/defaultLocale`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 页面源文本所属 BCP-47 语种编码，省略默认 zh-CN。 |

<a id="schema-232f646566696e6974696f6e732f706167654931386e2f70726f706572746965732f64656661756c744c6f63616c652f616c6c4f662f30"></a>

### `@pageI18n.defaultLocale · allOf[0]`

Schema位置：`#/definitions/pageI18n/properties/defaultLocale/allOf/0`。目标：[#/definitions/localeCode](page.md#schema-232f646566696e6974696f6e732f6c6f63616c65436f6465)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/localeCode | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6c6f63616c65436f6465"></a>

### `@localeCode`

Schema位置：`#/definitions/localeCode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 类型/分支 | pattern="^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}&#124;\\d{3}))?$" | Schema未设默认；装配/运行时默认见语义说明 | BCP-47 语种编码，例如 zh-CN、en-US |

<a id="schema-232f646566696e6974696f6e732f706167654931386e2f70726f706572746965732f6c6f63616c6573"></a>

### `@pageI18n.locales`

Schema位置：`#/definitions/pageI18n/properties/locales`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | propertyNames={"$ref":"#/definitions/localeCode"} | Schema未设默认；装配/运行时默认见语义说明 | 目标语种编码到译文集合的映射，至少声明一个目标语种。 |

<a id="schema-232f646566696e6974696f6e732f706167654931386e2f70726f706572746965732f6c6f63616c65732f6164646974696f6e616c50726f70657274696573"></a>

### `@pageI18n.locales{key}`

Schema位置：`#/definitions/pageI18n/properties/locales/additionalProperties`。目标：[#/definitions/pageLocaleBundle](page.md#schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c65)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/pageLocaleBundle | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c65"></a>

### `@pageLocaleBundle`

Schema位置：`#/definitions/pageLocaleBundle`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 单个目标语种的页面译文集合，至少包含一条 messages 或 overrides |

<a id="schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c652f70726f706572746965732f6d65737361676573"></a>

### `@pageLocaleBundle.messages`

Schema位置：`#/definitions/pageLocaleBundle/properties/messages`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 按源文本精确映射的目标语种译文，含动态 parts 的 {0} 槽位模板。 |

<a id="schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c652f70726f706572746965732f6d657373616765732f6164646974696f6e616c50726f70657274696573"></a>

### `@pageLocaleBundle.messages{key}`

Schema位置：`#/definitions/pageLocaleBundle/properties/messages/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c652f70726f706572746965732f6d657373616765732f70726f70657274794e616d6573"></a>

### `@pageLocaleBundle.messages · propertyNames`

Schema位置：`#/definitions/pageLocaleBundle/properties/messages/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c652f70726f706572746965732f6f7665727269646573"></a>

### `@pageLocaleBundle.overrides`

Schema位置：`#/definitions/pageLocaleBundle/properties/overrides`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1,"maxLength":256} | Schema未设默认；装配/运行时默认见语义说明 | 仅用于同名异义场景的稳定业务路径局部覆盖，优先于 messages 生效。 |

<a id="schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c652f70726f706572746965732f6f76657272696465732f6164646974696f6e616c50726f70657274696573"></a>

### `@pageLocaleBundle.overrides{key}`

Schema位置：`#/definitions/pageLocaleBundle/properties/overrides/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706167654c6f63616c6542756e646c652f70726f706572746965732f6f76657272696465732f70726f70657274794e616d6573"></a>

### `@pageLocaleBundle.overrides · propertyNames`

Schema位置：`#/definitions/pageLocaleBundle/properties/overrides/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1; maxLength=256 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f706167654931386e2f70726f706572746965732f6c6f63616c65732f70726f70657274794e616d6573"></a>

### `@pageI18n.locales · propertyNames`

Schema位置：`#/definitions/pageI18n/properties/locales/propertyNames`。目标：[#/definitions/localeCode](page.md#schema-232f646566696e6974696f6e732f6c6f63616c65436f6465)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/localeCode | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

## 语义规则与反例（生成）

- `page-layout-compatibility`：6.1 layout 能力下限与单布局真源；6.0 layoutForm 仍可读取。反例：`layout-before-6.1`、`layout-dual-equal`、`layout-dual-conflict`、`layout-invalid-value`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `schema-structure`：Page Schema 结构校验（ajv allErrors 文案与顺序）。反例：`missing-schema-version`、`unknown-top-level-field`、`layout-span-out-of-range`、`field-id-pattern`、`sections-empty`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `schema-version-supported`：schemaVersion 必须是当前主版本内的受支持次版本。反例：`version-major-unsupported`、`version-minor-ahead`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `detail-view-component-types`：详情只允许说明、图表和表格；共享 Schema 其它组件分支有显式拒绝见证。反例：`detail-component-reject-reportheader`、`detail-component-reject-metriccard`、`detail-component-reject-mapchart`、`detail-component-reject-tabcontainer`、`detail-component-reject-compositecard`、`detail-component-reject-rankingcard`、`detail-component-reject-rankingdetailcard`、`detail-component-reject-keyvaluepanel`、`detail-component-reject-categorybreakdown`、`detail-component-reject-fieldtext`、`detail-component-reject-aisummary`、`detail-component-reject-button`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ioc-header`：6.36 页级IOC身份与唯一筛选归属。反例：`ioc-header-before-6.36`、`ioc-header-empty`、`ioc-header-toolbar-conflict`、`ioc-header-hidden-filter`、`ioc-header-missing-filter`、`ioc-header-duplicate-identity`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-extensions`：6.39 显式时间模式、可信期间事实、快捷范围及V2月份窗口。反例：`time-before-6.39`、`time-case-missing`、`time-query-xor`、`time-period-mismatch`、`time-output-mismatch`、`time-default-week`、`time-availability-default`、`time-fact-kind`、`time-window-static-options`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `unified-page-header`：6.41 唯一页头及自然年选择。反例：`unified-header-version`、`unified-header-conflict`、`period-modes-empty`、`period-modes-duplicate`、`period-modes-default`、`period-modes-plain-range`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `required-multiple-selection`：6.46必选多选保持非空离散集合。反例：`required-multiple-version`、`required-multiple-empty`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `independent-filter-candidates`：6.46显式无依赖候选使用V2及局部门禁。反例：`independent-candidates-version`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `currency-range-presets`：6.46单位case内的币种预设保持单一金额状态。反例：`currency-presets-version`、`currency-presets-missing`、`currency-presets-shared`、`currency-presets-invalid`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [ioc-header-title-link](examples/ioc-header-title-link.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-title-link-target](examples/ioc-header-title-link-target.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-title-link-legacy](examples/ioc-header-title-link-legacy.json)：完整合法页面；查询仅为静态契约证据。
- [inline-report](examples/inline-report.json)：完整合法页面；查询仅为静态契约证据。
- [reference-branches-page](examples/reference-branches-page.json)：完整合法页面；查询仅为静态契约证据。
- [detail-views](examples/detail-views.json)：完整合法页面；查询仅为静态契约证据。
- [report-date-filters-page](examples/report-date-filters-page.json)：完整合法页面；查询仅为静态契约证据。
- [reference-export-detail-branches](examples/reference-export-detail-branches.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-page](examples/ioc-header-page.json)：完整合法页面；查询仅为静态契约证据。
- [time-modes-page](examples/time-modes-page.json)：完整合法页面；查询仅为静态契约证据。
- [time-presets-page](examples/time-presets-page.json)：完整合法页面；查询仅为静态契约证据。
- [availability-page](examples/availability-page.json)：完整合法页面；查询仅为静态契约证据。
- [calendar-window-page](examples/calendar-window-page.json)：完整合法页面；查询仅为静态契约证据。
- [unified-year-header](examples/unified-year-header.json)：完整合法页面；查询仅为静态契约证据。
- [unified-overflow-header](examples/unified-overflow-header.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-business](examples/ioc-header-business.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-currency](examples/ioc-header-currency.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-groups](examples/ioc-header-groups.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-incentives](examples/ioc-header-incentives.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-models](examples/ioc-header-models.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-months](examples/ioc-header-months.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-unconfigured](examples/ioc-header-unconfigured.json)：完整合法页面；查询仅为静态契约证据。
- [tab-mixed-content](examples/tab-mixed-content.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-section-placement](examples/ioc-header-section-placement.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-auto-back-page](examples/ioc-auto-back-page.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-auto-back-legacy-root](examples/ioc-auto-back-legacy-root.json)：完整合法页面；查询仅为静态契约证据。

## 联合分支见证（生成）

- `#/definitions/dashboardToolbar/anyOf/0`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/dashboardToolbar`。
- `#/definitions/dashboardToolbar/anyOf/1`：[合法完整页面](examples/component-keyValuePanel.json)，JSON Pointer `#/dashboardToolbar`。
- `#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0`：`ioc-title-root-row-source`：IOC 页头标题没有行上下文；共享导航的 row 分支由导航语义拒绝。（规则 `url-navigation-source-contract`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1`：[合法完整页面](examples/ioc-header-title-link-legacy.json)，JSON Pointer `#/iocHeader/identity/titleNavigate/query/project`。
- `#/properties/iocHeader/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2`：[合法完整页面](examples/ioc-header-title-link-legacy.json)，JSON Pointer `#/iocHeader/identity/titleNavigate/query/reviewed`。
- `#/properties/iocHeader/properties/identity/properties/facts/items/properties/value/anyOf/0`：[合法完整页面](examples/ioc-header-page.json)，JSON Pointer `#/iocHeader/identity/facts/0/value`。
- `#/properties/iocHeader/properties/identity/properties/facts/items/properties/value/anyOf/1`：[合法完整页面](examples/availability-page.json)，JSON Pointer `#/iocHeader/identity/facts/1/value`。
- `#/properties/iocHeader/properties/back/anyOf/0`：[合法完整页面](examples/unified-overflow-header.json)，JSON Pointer `#/iocHeader/back`。
- `#/properties/iocHeader/properties/back/anyOf/1`：[合法完整页面](examples/ioc-auto-back-legacy-root.json)，JSON Pointer `#/iocHeader/back`。
- `#/properties/iocHeader/properties/components/items/oneOf/0`：`ioc-controls-root-filter`：旧根级 iocHeader 仅兼容历史属性；新增子控件必须位于首 section 的页头组件中。（规则 `ioc-header-controls`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/components/items/oneOf/1`：`ioc-controls-root-region`：旧根级 iocHeader 仅兼容历史属性；新增子控件必须位于首 section 的页头组件中。（规则 `ioc-header-controls`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0`：`ioc-office-navigation-legacy-root`：代表处下钻只允许配置在首分区的 IOC 页头子控件内。（规则 `ioc-region-office-navigation`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1`：`ioc-office-navigation-legacy-root`：代表处下钻只允许配置在首分区的 IOC 页头子控件内。（规则 `ioc-region-office-navigation`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2`：`ioc-office-navigation-legacy-root`：代表处下钻只允许配置在首分区的 IOC 页头子控件内。（规则 `ioc-region-office-navigation`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/components/items/oneOf/2`：`ioc-controls-root-period`：旧根级 iocHeader 仅兼容历史属性；新增 periodFilter 子控件必须位于首 section 的页头组件中。（规则 `ioc-header-standard-filters`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/components/items/oneOf/3`：`ioc-controls-root-key-office`：旧根级 iocHeader 仅兼容历史属性；新增 keyOfficeFilter 子控件必须位于首 section 的页头组件中。（规则 `ioc-header-standard-filters`）。此项不计入合法示例覆盖。
- `#/properties/iocHeader/properties/components/items/oneOf/4`：`ioc-currency-filter-root`：旧根级 iocHeader 仅兼容历史属性；新增 currencyFilter 子控件必须位于首 section 的页头组件中。（规则 `ioc-header-currency-filter`）。此项不计入合法示例覆盖。
- `#/properties/params/anyOf/0`：[合法完整页面](examples/ioc-header-title-link.json)，JSON Pointer `#/params`。
- `#/properties/params/anyOf/1`：[合法完整页面](examples/report-date-filters-page.json)，JSON Pointer `#/params`。
- `#/properties/filters/items/oneOf/0`：[合法完整页面](examples/component-filterGroup.json)，JSON Pointer `#/filters/0`。
- `#/properties/filters/items/oneOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/filters/1`。
- `#/properties/filters/items/oneOf/2`：[合法完整页面](examples/availability-page.json)，JSON Pointer `#/filters/0`。
- `#/properties/filters/items/oneOf/3`：[合法完整页面](examples/ioc-header-title-link.json)，JSON Pointer `#/filters/0`。
- `#/properties/filters/items/oneOf/4`：[合法完整页面](examples/unified-overflow-header.json)，JSON Pointer `#/filters/9`。
- `#/properties/filters/items/oneOf/5`：[合法完整页面](examples/detail-views.json)，JSON Pointer `#/filters/0`。
- `#/properties/detailViews/items/properties/components/items/oneOf/0`：`detail-component-reject-reportheader`：详情的展示闭集拒绝 reportHeader；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/1`：`detail-component-reject-metriccard`：详情的展示闭集拒绝 metricCard；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/2`：[合法完整页面](examples/reference-export-detail-branches.json)，JSON Pointer `#/detailViews/0/components/2`。
- `#/properties/detailViews/items/properties/components/items/oneOf/3`：[合法完整页面](examples/reference-export-detail-branches.json)，JSON Pointer `#/detailViews/0/components/3`。
- `#/properties/detailViews/items/properties/components/items/oneOf/4`：[合法完整页面](examples/reference-export-detail-branches.json)，JSON Pointer `#/detailViews/0/components/4`。
- `#/properties/detailViews/items/properties/components/items/oneOf/5`：[合法完整页面](examples/detail-views.json)，JSON Pointer `#/detailViews/0/components/0`。
- `#/properties/detailViews/items/properties/components/items/oneOf/6`：`detail-component-reject-mapchart`：详情的展示闭集拒绝 mapChart；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/7`：[合法完整页面](examples/reference-export-detail-branches.json)，JSON Pointer `#/detailViews/0/components/5`。
- `#/properties/detailViews/items/properties/components/items/oneOf/8`：`detail-component-reject-tabcontainer`：详情的展示闭集拒绝 tabContainer；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/9`：`detail-component-reject-compositecard`：详情的展示闭集拒绝 compositeCard；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/10`：`detail-component-reject-rankingcard`：详情的展示闭集拒绝 rankingCard；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/11`：`detail-component-reject-rankingdetailcard`：详情的展示闭集拒绝 rankingDetailCard；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/12`：`detail-component-reject-keyvaluepanel`：详情的展示闭集拒绝 keyValuePanel；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/13`：`detail-component-reject-categorybreakdown`：详情的展示闭集拒绝 categoryBreakdown；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/14`：`detail-component-reject-fieldtext`：详情的展示闭集拒绝 fieldText；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/15`：[合法完整页面](examples/reference-export-detail-branches.json)，JSON Pointer `#/detailViews/0/components/0`。
- `#/properties/detailViews/items/properties/components/items/oneOf/16`：`detail-component-reject-aisummary`：详情的展示闭集拒绝 aiSummary；共享组件 Schema 分支只存在语义反例。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/17`：`detail-component-reject-button`：详情展示闭集不开放独立按钮和递归动作，只有语义拒绝见证。（规则 `detail-view-component-types`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/18`：`filter-group-detail`：独立固定筛选按钮组首批仅用于Dashboard正文或组合卡；共享组件Schema的详情分支由语义校验拒绝。（规则 `filter-group`）。此项不计入合法示例覆盖。
- `#/properties/detailViews/items/properties/components/items/oneOf/19`：`ioc-component-detail`：IOC页头仅首分区首组件，详情中不允许。（规则 `ioc-header-component`）。此项不计入合法示例覆盖。
