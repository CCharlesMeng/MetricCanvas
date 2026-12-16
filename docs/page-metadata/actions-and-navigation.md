# 交互与导航

受控action支持写筛选与导航。writeFilter目标须存在且类型匹配；表格selection只把受控字段/固定值映射到允许目标。URL导航使用目标页面公开参数名，保留标准anchor能力，集成应用可选择接管。

表格列selection与link同时存在时selection优先。行导航只在声明的入口列触发。当前页字段、目标页面参数和筛选器id不能靠同名猜映射。文本链接与普通URL不开放脚本执行。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。

## 当前内容工具边界

#137只开放add/update/remove_dimension_filter、set/remove_table_link五项原子操作。筛选声明和完整绑定集合一起修改；仅现有DQE dimension queryField，不改原查询body/order/initial，也不借此创建params、initialParam、paramBindings或层级筛选。悬空级联、参数或导航引用阻止删除。

表格链接可定位Tab子树/分组列；必须显式给出安全href及非空row/param/filter映射。selection抢占、多navigate歧义或共享目标不一致会拒绝；删除最后链接时清导航并保留其它动作。它不是通用actions或表头筛选编辑器。

`t11-evidence.md`记录两形态真实Chrome→createDqeGateway→本地HTTP，选择/清空raw_region、未绑定表格保留，以及真实anchor跳转携row/param/filter/fixed/hash。实际外部DQE、权限及目标业务页仍待独立联调。源码定位：`metriccanvas-authoring/tool/metriccanvas_authoring/pages/editing/interaction_editing.py`、`page_editing.py`，公开回归`test_content_interactions.py`。

<a id="metric-select-tab"></a>

## 指标值切换同页 Tab（6.126）

在 `metricCard.props.rows[]` 或 `secondaryRows[]` 的指标行上声明单个 `action`：

```json
{
  "label": "超期单数",
  "valueField": { "data": "main", "field": "overdueCount" },
  "action": {
    "on": "click",
    "selectTab": { "componentId": "order-detail-tabs", "tabId": "overdue" }
  }
}
```

`componentId` 引用同页的 `tabContainer.id`，`tabId` 引用该容器的 `props.tabs[].id`。每行独立指定目标。真实零值可点击，缺失值显示占位。首版行级 `action` 支持 `selectTab`。

同一张卡可同时有行级动作和既有卡片级导航或详情。已有 `link: true` 的行继续执行卡片的 `props.actions`。同一行同时声明 `action` 和 `link: true` 时，在该行的 `link` 报错。卡片级 `props.actions` 继续接受已有动作。

点击指标值与手动选择页签共用状态、查询激活、缓存和地址同步规则，使用当前已应用筛选与页面实例。目标不可见或已选中时保留当前页签状态。切换由引擎完成。URL 和 `tab-change` 沿用[现有活动页签规则](components/tabContainer.md)，页面参数仍按初始化输入读取。

[完整合成示例](../../contracts/metriccanvas/page/reference/examples/metric-card-select-tab.json)同时演示两个指标绑定不同页签，以及同卡保留卡片级详情入口。Playground 入口 `/pages/metric-card-select-tab`。

<a id="metric-filter-table"></a>

## 指标值联动表格表头筛选（6.144）

在 `metricCard.props.rows[]` 或 `secondaryRows[]` 的 `action` 中支持声明 `filterTable`，点击指标值后**不跳转页面、不改写 URL**，直接将同页目标表格指定列的 `select` 表头筛选同步为声明取值；也可与 `selectTab` 组合使用，先切换到目标页签再同步该表表头筛选：

```json
{
  "label": "商务决策意见有效占比",
  "valueField": "biz-valid-rate",
  "action": {
    "on": "click",
    "selectTab": { "componentId": "detail-tabs", "tabId": "decision-tab" },
    "filterTable": { "componentId": "union-decision-table", "field": "biz-type", "values": ["商务"] }
  }
}
```

- `filterTable.componentId` 须引用当前页（含 Tab 与组合卡内）的表格组件；`field` 须引用该表已声明 `filterable.mode: "select"` 的主槽字段；`values` 非空，若目标列声明了 `enumValues`，取值须落在枚举集合内。
- 仍与同行的 `link: true` 互斥；重复点击同一指标值保持幂等选中并重置目标表页码为 0。静态导出与禁用态不触发。
- 完整演示见 `/pages/table-joins-union-and-recovery#union-pinned-metric-filter` 与黄金示例 `golden-multi-object-paged-union`。

<a id="metric-change-action"></a>

## 子指标变化项点击联动（6.146）

`metricCard.props.rows[].changes[]` 与 `secondaryRows[].changes[]` 均可独立声明与主指标行同形的 `action`（`selectTab`、`filterTable` 或二者组合），复用同一运行时切换页签与表头筛选联动逻辑：

```json
{
  "label": "有效商务决策次数",
  "field": { "data": "main", "field": "biz-decision-valid-numerator" },
  "tone": "neutral",
  "action": {
    "on": "click",
    "selectTab": { "componentId": "norms-detail-tabs", "tabId": "decision-valid" },
    "filterTable": { "componentId": "decision-valid-table", "field": "biz-type", "values": ["商务"] }
  }
}
```

- 仅在该子指标数值非空且非加载态时渲染为可点击入口；缺失值显示占位、不触发动作。
- 未声明 `action` 时保持纯展示不变；`selectTab` 与 `filterTable` 的目标引用、列筛选类型与枚举校验规则与主指标行一致。

<a id="metric-scroll-to"></a>

## 指标卡页内锚点滚动定位（6.147）

`metricCard.props.rows[]`、`secondaryRows[]` 及其各自的 `changes[]` 中的 `action` 均支持声明 `scrollTo: "<targetId>"`，点击后**不改写 URL、不触发导航或数据重查**，直接滚动并聚焦到当前页对应的组件或分区；`scrollTo` 既可单独使用，也可与 `selectTab` / `filterTable` 组合使用（先切页签/筛表，再滚动定位）：

```json
{
  "label": "超期项目数",
  "valueField": "overdue-count",
  "action": {
    "on": "click",
    "scrollTo": "detail-table"
  }
}
```

- `scrollTo` 须引用当前页已声明的组件 ID（含 `compositeCard`、`tabContainer` 内组件）或分区 ID（`sections[].id`）；缺失引用在结构校验阶段报错。
- 若目标 ID 在同一页中同时命中组件 ID 与分区 ID：创作期静态 Linter（`METRIC_SCROLL_TO_AMBIGUOUS_ID`）会提示修改其中一个 ID 以消除歧义；运行时不报错阻断，优先滚动到对应组件并输出非阻断警告。
- 若目标所在分区归属于隐藏的 `sectionGroup`，运行时会先切换到目标分组再平滑滚动（遵循 `prefers-reduced-motion`）并移动焦点；目标因条件隐藏、或处于静态导出/禁用态时不触发。

<a id="metric-conditional-navigation"></a>

## 指标值条件导航

指标行的 `link: true` 使用卡片级 `props.actions`。引擎按声明顺序选择第一条满足动作和 `navigate` 自身条件的导航。普通点击、键盘激活和在新标签页打开共用该选择规则。选择依据是当前已应用的筛选状态。每条导航可独立配置 `href` 和显式的 `query`，例如分别用 IOC Region 的 `part: "level"` 匹配全球、地区部和代表处。

推荐让分支条件互斥。没有匹配导航时不生成跨页链接，有配置页内详情时沿用详情入口。匹配的导航仍按目标 URL 和传参契约执行。已有单目标无条件导航继续使用原目标。指标卡行级 `action.selectTab` 沿用原有规则。

统计期间使用 `display: "period"` 时，导航可只绑定筛选的 `value`。进入目标页后，年、季、月使用链接中的明确选值，「近一年」使用目标页的定稿月。目标页缺少可用定稿日期时按当前月计算。见[默认期间与定稿日期](filters.md)。

Playground 入口 `/pages/metric-card-select-tab`。切换订单区域为中国区或海外，再点击「区域超期单数」，分别进入 `/pages/ioc-header-title-link-target` 或 `/pages/playground-route-target`。选择其他区域时没有可用跨页地址。

<a id="链接传参与目标页签"></a>

## 链接传参与目标页签

现有 URL 导航允许在 `href` 中配置固定查询参数，并用 `query` 显式绑定动态来源。文本组件的 `props.links[]`、表格列的 `navigate` 和组件动作中的 `navigate` 使用同一目标结构；行字段来源只在有当前行的入口适用。

```json
{
  "label": "查看销售明细",
  "href": "/pages/tab-url-initialization?sales-tab=detail#tabs"
}
```

上例为文本组件的一项链接；目标容器配置 `initialTabUrlParam: "sales-tab"`，且声明 `id: "detail"` 的 Tab。该初值接收能力自 6.33 起支持，来源侧链接传参为既有能力。

动态链接的 `query` 键是**目标页面公开的 URL 参数名**，绑定内容指向**当前来源页**的页面参数、筛选器或行字段。以下为一项文本链接（来源页须声明 `preferred-tab` 参数）：

```json
{
  "label": "按参数打开页签",
  "href": "/pages/tab-url-initialization",
  "query": { "sales-tab": { "source": "param", "id": "preferred-tab" } }
}
```

| 取值来源 | `query` 单项配置示例 | 适用条件 |
|---|---|---|
| 固定值 | 写入 `href`，例如 `?sales-tab=detail` | 固定入口；`query` 不提供 literal 分支 |
| 页面参数 | `{"source":"param","id":"preferred-tab"}` | 来源页已声明该参数 |
| 筛选状态 | `{"source":"filter","id":"tab-choice"}` | 来源页已声明筛选器；范围使用 `part: "from" / "to"`，层级可用 `part: "level"` |
| 当前行字段 | `{"source":"row","field":"tab-id"}` | 表格链接等有当前行数据的入口；字段须为可传参的标量 |

运行时只携带显式配置的值，保留 `href` 中其他静态参数和 `#` 锚点。有有效动态值时覆盖同名静态参数，并按普通 URL 编码；数组写成重复键，缺值时保留原静态值。Tab 初值仅接受单个合法 id，因此多选筛选器输出多个同名值时会回退默认页签。

参数位于 URL 的标准查询部分；`/#/detail?sales-tab=detail` 的 hash 内参数不会被引擎自动解析。集成应用负责将目标 URL 的查询部分作为 `initialSearch` 传给渲染引擎，并保持普通 anchor 的打开新标签页等能力。

目标页签的优先级、异常回退、命名互斥和初始化边界由 [Tab 容器](components/tabContainer.md#url-初始化页签633)维护。完整可运行的双页配置见 `tab-url-source` 与 `tab-url-initialization`，完整示例由本模块索引分发；目标部署路径由集成应用提供，不由本仓页面 id 推断。

6.39：modes范围的导航筛选引用支持part:"mode"；显式映射目标mode/from/to三个查询键，目标页按整组校验。不把模式放入普通月份或timePoint参数，不依赖同名猜测。完整示例见time-modes-page。

## 6.40 显式跨页传值

`navigate`及文本链接可声明`validateTargetInputs:true`，由集成应用的`RuntimeNavigation.resolveTargetInputs(href,{signal})`提供目标当前页级公开声明投影。`projectNavigationInputs(document)`验证并提取pageId/params/filters，不含业务结果、凭据或授权候选，排除详情私有筛选。投影未就绪/失败/缺能力时链接没有可导航href，操作返回navigation-error及原因；销毁或换页忽略旧投影。集成应用保证目标身份与实际路由对应。未声明该意图的普通URL保持兼容。

仅映射query声明的row/param/filter，保留0/false，多值重复编码；不按同名继承。受控链接缺值清除href同名静态旧值后再验必需输入。显式映射的必需值缺失时，即使目标有默认值也拒绝，避免进入另一实体。未知目标键、单值重复、类型/层级/枚举不符、半范围及不完整mode/from/to拒绝；季度或多月不能取起点变成详情单月。目标授权候选由目标实例加载确认，相关查询保持门禁。

6.40声明`strictURLInputs:true`的目标页面显式非法筛选URL给错误，不回退默认查询；非法数字/布尔/重复单值页面参数不回退default，相关数据区域呈现空态，页面结构保留，见[缺参呈现](params-and-text-values.md#url-缺参的页面呈现)。`RuntimeNavigation.resolveHref`可映射集成应用部署路径，真实href和点击共用映射。仅传值，无分页/排序/Tab/滚动/行展开/来源视图恢复。

实际示例：navigation-source-page、navigation-list-page、navigation-detail-page。Playground来源`/pages/ioc-header-navigation-source-demo`；清单直达需`?origin=直接入口`，详情需`?project-id=P001&project-name=示例项目&origin=直接入口&month=2026-09&currency=RMB&regions=north`。清单切季度或点缺编码行拒绝；概览缺目标能力链接提示不可用。B6挂起。

`strictURLInputs:true`由页面显式开启，兼容规范化升版本不自动开启。来源和目标可分别选择该策略；本批三个验收页均开启。受控编辑使用`set_url_input_validation`，enabled=false仅删除该标记。

目标输入投影排除不可由URL覆盖的旧数组固定参数；该旧模式整体不接收筛选URL，因此其筛选也不作为可传入接口。strictURLInputs与旧数组固定参数互斥，应显式使用分组参数；不自动迁移业务页。
6.35新增的就地条件与层级状态语义见[条件显隐与动作资格](conditions.md)，旧页面原有行为保持。

## IOC Region 默认 URL 输入

目标页使用 IOC Header 并认领 Region 时，默认接受 `region-dept` 与 `rep-office` 参数，无需页面 URL 映射。来源导航可显式把行字段、参数或筛选 value 映射到 `query.rep-office` 或 `query.region-dept`，键名决定目标层级，不再映射 level。目标输入投影从实际 Header 推导组织输入能力，同组按 URL 顺序取最后值；筛选来源的层级必须与目标键一致。候选权限仍由目标页验证，旧 value/level 链接继续兼容。仅有 `region` 值的旧链接由目标页根据完整授权候选确定唯一匹配的层级。完整合成目标为 `/pages/ioc-region-url-demo`；声明和边界见[筛选声明](filters.md#region-level-url)。

<a id="url-参数清理与地址同步"></a>

## URL 参数清理与地址同步

页面声明、页面参数和筛选初始化通过后，统一运行时遵守以下地址与参数行为规则（不增加页面字段或 Schema 能力下限）：

- `NAV-URL-01`：陌生或集成应用自有 query 参数始终保留（如集成门户的 `assistantOpen` 等自有状态），不提供删除未知键的模式；不按参数内容猜类型，不改写保留值、重复值及相对顺序，也不将默认值补入地址。
- `NAV-URL-02`：页面显式声明 `urlParams: false` 禁用的筛选键在初始化及后续同步时始终清理；若其他声明认领了同名键则保留。
- `NAV-URL-03`：已声明的非法值仍按原初始化规则诊断；阻止初始化时不清理、不改写原地址。
- `NAV-URL-04`：仅当初始化实际删除键时才调用一次 `RuntimeNavigation.replaceSearch(search, { managedKeys })`，传入不带 `?` 的保留查询串与本页管辖键集合；初始化清理 URL 不发送 `filter-change` / `tab-change`，不触发重查。
- `NAV-URL-05`：页面加载后集成应用仅改动自有或陌生 URL 参数时，不发送 `filter-change`、不重查、不重置会话，但该参数保留在会话地址中并在后续筛选写回地址时继续保留。
- `NAV-URL-06`：页面加载后集成应用改动页面自有 URL 参数时，重新初始化会话并按新值查询。
- `NAV-URL-07`：跨页同名筛选参数通过内存共享页头状态同步，不因继承共享值写回 URL；同页 `update` 不重新采纳共享值。
- `NAV-URL-08`：Embed 默认浏览器地址替换用 `history.replaceState(history.state, '', url)` 按解码后的参数语义判等（避免仅因键序或 `:` 与 `%3A` 编码差异重复改写），仅替换本页 `managedKeys` 并自动保留挂载后由集成应用动态新增的外部 query 键；保持路径、普通锚点及历史状态，不刷新页面、不新增记录、不模拟 `popstate` / `hashchange`，不访问父窗口。
- `NAV-URL-09`：识别 `#/...` / `#!/...` hash 路由时按归属保留外层与 hash 查询，新筛选或 Tab 键写入 hash 路由查询。写入时以当前地址中的外部键为准，保留新增与修改，不恢复已删除的外部键。两层同名时仅保留 hash 路由中的整组值。
- `NAV-URL-10`：集成应用 `replaceSearch` 同步抛错或异步拒绝只报告诊断，不中断页面初始化与查询。

表头的 `initialParam` 仍是本次会话的初值，不因地址替换重新读取。`RuntimeView` 不直接操作浏览器地址，由集成应用提供可选的 `replaceSearch`；Embed 自动补齐缺省实现，集成应用自定义回调优先。集成应用接入零配置即可保留全部门户参数，无需穷举白名单；自定义回调可直接使用第二参数 `context.managedKeys` 仅更新本页键而不触碰门户其他参数。显式 `initialSearch` 仍决定本次输入；空串没有可清理的初始化键，因此不会因初始化改写地址。之后的筛选或 Tab 操作仍经地址适配器同步；需要完全自行管理地址时提供自己的回调。

Angular 等路由框架应覆盖 `replaceSearch`，经自身 Router 更新 query 并替换当前记录；仅改浏览器 history 不能保证 Router 的内部状态同步。集成应用的 Angular 适配器使用 `Router.parseUrl` / `navigateByUrl(...,{replaceUrl:true})` 并保留重复键、路径和 fragment。路由订阅只在页面身份变化时调用 mount/update；清理或页内筛选导致的 query 变化不回灌完整 update。Router 的导航事件、守卫、取消与实际 Operation Map 生命周期由集成应用验证，核心引擎不依赖 Angular。

Schema 6.131 起，`urlParams: false` 的维度筛选器没有本页 URL 输入。引擎清理旧链接中由该筛选器 ID 派生的键，并保留其他声明实际使用的同名键。见[维度筛选器关闭 URL 同步](filters.md#dimension-filter-url-opt-out)。

完整合成页面 `/pages/url-input-cleanup?account=合成账号&active=true&view=detail&unused=保留` 展示账号、筛选及页签初始化，自动保留未知参数 `unused`；`active=invalid` 展示输入错误并保留原地址。此页面只有合成内联数据；真实集成应用路由与服务接入另验。

## 详情标题的当前行取值

6.106 起，列动作和组件动作的 `openDetail.title` 可声明固定标题或 `{parts:[固定文字,{field:当前行字段,format:可选格式},…]}`。快照与查询详情共用同一取值规则；旧 `titleField` 继续读取，与 `title` 互斥。完整声明、空值与版本边界见[详情组合标题](components/table.md#detail-composed-title)，合成场景 `/pages/partner-health-interactions` 包含组合标题的表格入口与固定标题的图表入口。
