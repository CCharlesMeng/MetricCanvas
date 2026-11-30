# 页面、版本与布局

页面元数据是统一运行时消费的声明式文档；数据上下文、会话、修订和执行身份由集成应用管理。页面id、字段id、组件id分别属于自己的命名空间，组件id在整页唯一。

创作期装配失败的诊断属于工具回执，不写入页面元数据。输入块位置与试装候选页面位置分别通过既有 pathScope 标明；候选校验路径不能直接当作最终 partial 页面的编辑路径。独立成功项保留，非法候选不交付；真实状态存储、保存恢复和精确产物交接由 Relay 集成程序执行，不由页面声明控制。

平台云宝创作时，页面 ID 与会话 ID 是独立身份；删除会话 ID 后仍能按页面 ID 查询并渲染元数据，另建会话。每轮输入采用前端收齐并冻结的完整页面文档，包含尚未保存的布局与组件修改，不能用服务端旧文档替代。页面标题直接更新 meta.title；管理入口可直接更新标题、描述与可访问路径。会话、工作副本锁与部署访问路径不写入页面 params、筛选器或新建 meta 字段；本文档版本保持原义。flow-page 是合成内容演示，完整对话与恢复行为在 Platform 本地验收入口运行，不由统一运行时生成会话。

作者版本与可读范围由 `versionPolicy` 和 `supportedVersions()` 定义；本册 `index.json` 的 `schemaVersion` 标明导出时的作者版本，可读范围以 `schema.json` 为准。5.x在读取边界转换为6.x运行态文档。6.0使用layoutForm，6.1起允许layout。双字段同时出现即拒绝；缺布局默认report。normalizePageDocument只进行已声明的兼容规范化并保留文档原始字段，不将运行时参数替换结果保存。历史修订先核验原文hash再规范化。

6.124 增加[联动清空与确认](filters.md#unrestricted-filter-clear)语义。兼容读取保留页面是否启用该规则。6.120 至 6.123 的页面可归一到 6.123，显式升级到 6.124 才启用空选免确认。

## 旧页面继续开发与显式升级

创作期升级与渲染期兼容读取分开：local-authoring的upgrade-page.mjs默认只检查，指定新输出目录后保存原始字节、SHA256、完整目标校验通过的新页面和迁移报告，保留页面id。工具接受5.0—5.4和6.0至当前版本作为候选，检查原始能力下限，仅按明确规则转换为工具当前作者版本；不支持降级，不改变运行时可读范围。目标运行时需支持写出版本。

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
