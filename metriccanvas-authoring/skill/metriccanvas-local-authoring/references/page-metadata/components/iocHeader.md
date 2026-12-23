# IOC 页头

普通组件外壳，属性复用旧 IOC Header。仅允许首 section 首位，span固定12，最多一个；跟随section条件和分组，不绑定数据源。身份、筛选认领、返回、只读、吸顶、导出及读取迁移语义由[页面模块](../page.md#ioc-页头进入分区681)统一维护。

完整合成场景：`ioc-header-section-placement`（混排与显隐）、`ioc-header-section-groups`（分组）、`ioc-header-section-sticky`（吸顶）。均可在Playground按页面id访问。

普通期间筛选绑定默认跟随年、季、月，与页头位置和新旧工具栏写法无关，近一年按月；页面只需 `target:"time"`。显式固定粒度、期间比较、指定日期字段等查询继续使用自己的规则，月度趋势需显式固定为 month。默认行为覆盖屏幕、列候选和完整导出，详见[查询独立期间策略](../queries-and-bindings.md#查询独立期间策略)；合成传输验收入口 `quarter-query-period`。

重点国代标准 boolean 筛选 `key-office` / `key-national-only` / `key-rep-only` 勾选后统一与 Region 取交集，无需新增声明。Region 保留完整候选和最新选择；取消勾选仅移除重点条件，时间、客户级别及权限继续生效。集成应用仍须完成完整授权名单桥接。历史显式 Region 覆盖不再改变该口径。详见[布尔筛选覆盖与交集](../filters.md#boolean-filter-overrides)。

<a id="页头子控件691"></a>

## 页头子控件（6.91）

新页头通过 `props.components` 显式排列子控件；没有 `regionFilter` 就不添加 Region。子控件只允许放在 IOC 页头内，不声明 layout 或 data，不能独立放进 section。页头本身仍为首 section 首组件、全宽。

```json
{
  "id": "header", "type": "iocHeader", "layout": { "span": 12 },
  "props": {
    "identity": { "title": "伙伴健康度" },
    "components": [
      { "id": "year-control", "type": "filterControl", "props": { "filterId": "stat-year" } },
      { "id": "region-control", "type": "regionFilter" }
    ]
  }
}
```

`filterControl.props.filterId` 引用现有静态可见的页级 `filters` 声明，时间及其他业务筛选行为不变。`regionFilter` 内置公共筛选 `region`，页面不再声明 `filters.region`；不得通过另一控件重复认领。子控件 id 在全页面组件间唯一。`components` 至少一项，与旧 `filterIds` 互斥；旧 `filterIds` 及完整 Region 声明仍兼容读取，旧页面无需改写。

RegionFilter 固定提供可搜索、可清空的单选组织树，层级为 `geo` / `region-dept` / `office`，对应候选路由 `geo-pc-code` / `region-dept-code` / `rep-office-code`。IOC 页头的 Region 在页面实例初始化且没有 URL 输入、显式 default 或恢复状态时，等待完整合法候选树，优先选中可用的 `value:"全球"` 节点，否则选中返回顺序中的第一个可用节点，并使用该节点自己的层级与维度。禁用节点不能成为默认项；候选未就绪、为空、拒绝或失败时不制造候选或选择。只初始化一次，用户清空后、业务条件刷新或候选重载均不补回；旧 `filterIds` 声明沿用同一规则，显式 `default:[]` 可保持初始不选。普通维度筛选不受影响。应用级 `withOperationMapRegion(dataGateway, adapter)` 安装一次候选接线，页面不配置接口地址、凭据、候选请求映射或额外同步开关。其他组织值沿用当前中文业务值约定；Adapter 将“全球”节点及其父引用规范为 `value:"全球"`，label 仅用于显示。缺失、拒绝及非法候选沿用原门禁，不能回退到越权候选。

解析时只在运行投影展开标准筛选，源文档保留简写。统一筛选状态、URL、候选加载、查询 `filterBindings.region`、初始化和现有选择回写继续复用。未绑定 region 的查询不会新增组织谓词；绑定的查询仍显式声明自己的 `levelQueryFields`。此能力不引入实时跨应用同步机制。应用级代码示例见集成应用契约的 Operation Map Region 接入章节。

6.95 起，表格列可通过 `selection.writes.region: {field:"office-value",level:"office"}` 更新这个公共筛选，页头自动回显并沿用相同查询刷新链路。`regionFilter` 子控件 ID 无需被表格引用，页面无需重复声明 `filters.region`。详见[单元格点击与筛选联动](table.md#table-cell-selection)。

完整合成验收入口 `/pages/ioc-header-controls-and-map`，声明与操作见场景目录 `pages/capabilities/ioc-header/README.md`。真实 Operation Map 接口与 DQE 数据由集成环境另验。

<a id="ioc-header-standard-filters"></a>

## 内置期间、重点国代与币种控件（6.148 / 6.153）

`iocHeader.props.components` 提供与 `regionFilter` 对称的标准内置控件，减少跨页命名分裂，存量 `filterControl` 写法完全向后兼容：

- `keyOfficeFilter`（6.148）：自动注入标准重点国代布尔筛选 `id: "key-national-only"`（`type: "boolean"`、`label: "仅看重点国代"`、`default: false`），可按需覆写 `props.label`、`props.default`。
- `currencyFilter`（6.153）：自动注入标准币种分段切换筛选 `id: "currency"`（`type: "dimension"`、`dimension: "currency"`、`label: "币种"`、`display: "tabs"`、`selection: { mode: "single", required: true }`、默认 `options: CNY/USD`、`default: ["CNY"]`），运行时自动呈现紧凑符号按钮 `￥ / $`。可按需覆写 `props.label`、`props.options`（须含有效币种选项）与 `props.default`（单值字符串，须命中 `options`）。数据源与 `numberRange.units` 照常引用 `currency`。
- `periodFilter`（6.148）：自动注入标准统计期间筛选 `id: "mtime"`（`type: "timeRange"`、`display: "period"`、`required: true`、`precision: "month"`、`default: { mode: "month" }`），可按需覆写 `props.label`、`props.precision`（`"month" | "date"`）、`props.periodModes`、`props.default`（含 `finalizationName`）、`props.min`、`props.max`、`props.disableFuture`、`props.availability`、`props.required`。数据源照常绑定 `filterBindings.mtime`。

使用 `keyOfficeFilter`、`currencyFilter` 或 `periodFilter` 时不得在顶层 `filters[]` 重复声明同名 `key-national-only`、`currency` 或 `mtime`。跨页切换时，引擎默认按语义槽（区域、期间、重点国代、币种及其他页头维度）在内存中无感承接用户主动操作过的页头筛选，并自动处理精度转换、币种别名（如 `RMB` / `CNY`）与候选回退，不额外触发 `replaceSearch`。

`identity.description` 在 `presentation: "tooltip"` 形态下紧跟主标题之后、标签之前呈现，行内布局下不强制换行；`presentation: "inline"` 与静态导出保持独立整行说明。

```json
{
  "id": "header", "type": "iocHeader", "layout": { "span": 12 },
  "props": {
    "identity": { "title": "经营总览" },
    "components": [
      { "id": "header-key-office", "type": "keyOfficeFilter" },
      { "id": "header-currency", "type": "currencyFilter", "props": { "default": "CNY" } },
      { "id": "header-period", "type": "periodFilter", "props": { "precision": "month", "default": { "mode": "month", "finalizationName": "行权规范" } } },
      { "id": "header-region", "type": "regionFilter" }
    ]
  }
}
```

## 标题跳转（6.115）

`props.identity.titleNavigate` 是可选的普通导航目标，复用表格列 `navigate` 的 `href`、`query`、`validateTargetInputs`、`visibleWhen` 和 `enabledWhen`。必须同时声明 `identity.title`；不增加 `link` 开关，不改变标题的文本取值写法。

```json
{
  "id": "page-header", "type": "iocHeader", "layout": { "span": 12 },
  "props": {
    "identity": {
      "title": "经营概览",
      "titleNavigate": { "href": "/operation-map/overview" }
    }
  }
}
```

`href` 允许 HTTP(S) 和相对 URL，沿用已有地址安全、路由解析与导航接管规则。`query` 可显式引用页面参数或已应用筛选，标题没有行上下文，拒绝 `source:"row"`。查询值沿用既有编码和目标输入校验，不自动携带未声明的参数或筛选。

省略时呈现普通标题；声明时标题为原生链接，保留现有字号、字重与颜色，悬停显示下划线，可键盘激活、复制地址或在新标签页打开。`visibleWhen` 不满足时只取消链接，标题文字仍显示；`enabledWhen` 不满足时保留文字并标记禁用。返回按钮与标题导航各自独立。只读筛选不禁止导航；静态导出仅保留标题文字。旧根级 IOC 声明在版本满足时复用相同行为；已有无链接页面无需修改。

完整合成入口 `/pages/ioc-header-title-link` 与 `/pages/ioc-header-title-link-target`，覆盖页面参数、布尔筛选、目标校验和条件；操作与证据边界见示例目录 README。该场景不验证真实业务地址或 DQE。

<a id="ioc-header-filter-rows"></a>

## 页头筛选行（6.135）

在 IOC 页头组件的 `props.filterRows` 声明一条或多条独立筛选行，按数组顺序呈现。每行 `title` 可省略，填写时使用非空纯文本。每行 `filterIds` 按显示顺序引用已由 `components` 或兼容 `props.filterIds` 认领的筛选 ID。Region 使用筛选 ID `region`。同一筛选在所有行中最多引用一次。每行至少引用一个筛选。省略 `filterRows` 时沿用现有页头排版。旧根级 `iocHeader` 继续按历史协议读取。

```json
{
  "id": "header",
  "type": "iocHeader",
  "layout": { "span": 12 },
  "props": {
    "identity": { "title": "业务结果指标情况" },
    "presentation": { "layout": "inline", "collapse": "firstRow" },
    "components": [
      { "id": "period-control", "type": "filterControl", "props": { "filterId": "mtime" } },
      { "id": "business-type-control", "type": "filterControl", "props": { "filterId": "business-type" } },
      { "id": "cloud-service-control", "type": "filterControl", "props": { "filterId": "cloud-service" } }
    ],
    "filterRows": [
      { "title": "净商务折扣筛选项", "filterIds": ["business-type", "cloud-service"] }
    ]
  }
}
```

未分行的已认领筛选按原顺序进入首行，沿用 `presentation.collapse`。行内布局下，首行筛选从主标题后自然排列。独立行的小标题紧邻本行第一个筛选，标题与筛选作为一组靠右排列。当首行一行放得下且宽于独立行时，两者共用右边界。窄屏下控件在各自的行内换行。行内所有控件因条件隐藏时，整行随之隐藏。筛选的值、默认值、候选、URL 及查询作用范围继续由现有声明决定。静态导出同样呈现有效行及当前选值。

合成入口 `/pages/ioc-header-filter-rows` 验证两条独立行及条件显隐。业务入口 `/pages/business-result-metrics` 将业务类型和云服务排除项放在「净商务折扣筛选项」一行，查询范围沿用原绑定。

<a id="office-navigation"></a>

## 代表处跨页下钻（6.121）

来源页在 `regionFilter.props.officeNavigate` 声明一个目标。`href` 必填，`query` 可选，沿用 URL 导航的页面参数与筛选传参。控件没有行上下文。引擎以本次选中的 `office` 节点稳定值覆盖 URL 上的 `rep-office`，因此 `query` 不允许声明这个键。目标页使用标准 Region URL 输入，按自身候选权限校验组织值。

```json
{
  "id": "region-control",
  "type": "regionFilter",
  "props": {
    "officeNavigate": {
      "href": "/pages/ioc-office-drill-detail",
      "query": {
        "period": { "source": "filter", "id": "stat-period", "part": "value" },
        "period-from": { "source": "filter", "id": "stat-period", "part": "from" },
        "period-to": { "source": "filter", "id": "stat-period", "part": "to" }
      }
    }
  }
}
```

配置后，在 IOC 页头选中一个代表处会直接打开目标页，保留来源页原有筛选和历史记录。初始化时已有一个代表处（例如 URL 输入）会在概览渲染和业务查询前导航，并替换当前历史记录。`back: true` 及兼容的 `back: "auto"` 沿用浏览器后退行为。目标使用独立详情页，避免指回概览。地区部的子节点数量不影响当前页筛选。省略 `officeNavigate` 时，代表处仍可作为页内筛选使用。

统计期间使用当前已应用值。近一年显式映射模式值及起止范围，以便目标页恢复同一窗口。目标 URL 键由其实际筛选声明决定。合成入口 `/pages/ioc-header-office-drill-and-title-link` 与 `/pages/navigation-target-capabilities`，操作见 `pages/capabilities/ioc-header/README.md`。


页面协议 6.153。结构真源为本册[schema.json](../schema.json)，SHA256 `208d0818f2a938e133c48fc8434fb92c320322965d2650b934f025acac4f4de2`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e74"></a>

### `@iocHeaderComponent`

Schema位置：`#/definitions/iocHeaderComponent`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type","layout","props"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.id`

Schema位置：`#/definitions/iocHeaderComponent/properties/id`。目标：[#/definitions/componentId](../sections-and-layout.md#schema-232f646566696e6974696f6e732f636f6d706f6e656e744964)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/componentId | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f76697369626c655768656e"></a>

### `@iocHeaderComponent.visibleWhen`

Schema位置：`#/definitions/iocHeaderComponent/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@iocHeaderComponent.visibleWhen · allOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](../conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f74797065"></a>

### `@iocHeaderComponent.type`

Schema位置：`#/definitions/iocHeaderComponent/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="iocHeader" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "iocHeader" | 用于选择@iocHeaderComponent.type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f6c61796f7574"></a>

### `@iocHeaderComponent.layout`

Schema位置：`#/definitions/iocHeaderComponent/properties/layout`。目标：[#/definitions/componentLayout](../sections-and-layout.md#schema-232f646566696e6974696f6e732f636f6d706f6e656e744c61796f7574)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/componentLayout | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控布局声明。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f7073"></a>

### `@iocHeaderComponent.props`

Schema位置：`#/definitions/iocHeaderComponent/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | IOC页级身份与筛选位置声明；不承担查询编排，见page.md的IOC公共页头。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e74697479"></a>

### `@iocHeaderComponent.props.identity`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 可选身份行；省略不自动使用目录标题。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c65"></a>

### `@iocHeaderComponent.props.identity.title`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示标题；是否必需由此处Schema分支决定，不能推断为空时的行为。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c652f616c6c4f662f30"></a>

### `@iocHeaderComponent.props.identity.title · allOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/title/allOf/0`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e61766967617465"></a>

### `@iocHeaderComponent.props.identity.titleNavigate`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["href"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 6.115：标题的普通导航目标；复用 href、query、目标校验与条件，无行上下文，省略为普通标题。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f76697369626c655768656e"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.visibleWhen`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.visibleWhen · allOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](../conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f656e61626c65645768656e"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.enabledWhen`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/enabledWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 可见入口的执行条件；执行时重新判定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f656e61626c65645768656e2f616c6c4f662f30"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.enabledWhen · allOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/enabledWhen/allOf/0`。目标：[#/definitions/condition](../conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f68726566"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.href`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/href`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 目标URL，必须通过安全协议及结构检查。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f76616c6964617465546172676574496e70757473"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.validateTargetInputs`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/validateTargetInputs`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | const=true | Schema未设默认；装配/运行时默认见语义说明 | 显式要求集成应用提供目标输入投影后才允许跨页导航；仅传URL输入，不恢复视图。 |

| 允许值 | 解释与适用条件 |
|---|---|
| true | 用于选择@iocHeaderComponent.props.identity.titleNavigate.validateTargetInputs分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f7175657279"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 受控查询定义，或导航URL参数映射，按所属结构判别。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f70657274696573"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key}`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f30"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f736f75726365"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[0].source`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="row" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "row" | 用于选择@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[0].source分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f6669656c64"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[0].field`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f31"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[1]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f736f75726365"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[1].source`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="param" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "param" | 用于选择@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[1].source分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[1].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f32"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[2]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f736f75726365"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[2].source`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="filter" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "filter" | 用于选择@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[2].source分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[2].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f70617274"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query{key} · oneOf[2].part`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2/properties/part`。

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

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f7469746c654e617669676174652f70726f706572746965732f71756572792f70726f70657274794e616d6573"></a>

### `@iocHeaderComponent.props.identity.titleNavigate.query · propertyNames`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f636f6465"></a>

### `@iocHeaderComponent.props.identity.code`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/code`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["label","value"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 标签与业务编码整体显示；缺值整体省略。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f636f64652f70726f706572746965732f6c6162656c"></a>

### `@iocHeaderComponent.props.identity.code.label`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/code/properties/label`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f636f64652f70726f706572746965732f76616c7565"></a>

### `@iocHeaderComponent.props.identity.code.value`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/code/properties/value`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f6465736372697074696f6e"></a>

### `@iocHeaderComponent.props.identity.description`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/description`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["text"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 说明文本。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f6465736372697074696f6e2f70726f706572746965732f74657874"></a>

### `@iocHeaderComponent.props.identity.description.text`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/description/properties/text`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 纯文本说明，沿用TextValue引用。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f6465736372697074696f6e2f70726f706572746965732f70726573656e746174696f6e"></a>

### `@iocHeaderComponent.props.identity.description.presentation`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/description/properties/presentation`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["inline","tooltip"] | Schema未设默认；装配/运行时默认见语义说明 | 说明直接显示或通过键盘可达说明入口展开。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "inline" | 在身份区直接显示说明。 |
| "tooltip" | 通过可聚焦说明入口展开完整文字。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f74616773"></a>

### `@iocHeaderComponent.props.identity.tags`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/tags`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 标签集合。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d73"></a>

### `@iocHeaderComponent.props.identity.tags[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/tags/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","text"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d732f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.identity.tags[].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/tags/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d732f70726f706572746965732f74657874"></a>

### `@iocHeaderComponent.props.identity.tags[].text`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/tags/items/properties/text`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 业务标签文字；缺值不产生空色块。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f746167732f6974656d732f70726f706572746965732f746f6e65"></a>

### `@iocHeaderComponent.props.identity.tags[].tone`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/tags/items/properties/tone`。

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

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f6661637473"></a>

### `@iocHeaderComponent.props.identity.facts`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 显式期间/时间事实；不根据类别自动生成当前时间。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d73"></a>

### `@iocHeaderComponent.props.identity.facts[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["id","kind","label","value"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.identity.facts[].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f6b696e64"></a>

### `@iocHeaderComponent.props.identity.facts[].kind`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["queryPeriod","latestDataPeriod","refreshedAt","generatedAt"] | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "queryPeriod" | 显式已应用查询期间。 |
| "latestDataPeriod" | 由可信输入给出的最新数据期。 |
| "refreshedAt" | 可信数据刷新时间，缺值省略。 |
| "generatedAt" | 可信页面生成时间，缺值省略。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@iocHeaderComponent.props.identity.facts[].label`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/label`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c7565"></a>

### `@iocHeaderComponent.props.identity.facts[].value`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f30"></a>

### `@iocHeaderComponent.props.identity.facts[].value · anyOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/value/anyOf/0`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f31"></a>

### `@iocHeaderComponent.props.identity.facts[].value · anyOf[1]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/value/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["fact","part"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f312f70726f706572746965732f66616374"></a>

### `@iocHeaderComponent.props.identity.facts[].value · anyOf[1].fact`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/value/anyOf/1/properties/fact`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只用于IOC facts.value及availability；从可信displayInputs源读取，不从URL或Page数据推断。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6964656e746974792f70726f706572746965732f66616374732f6974656d732f70726f706572746965732f76616c75652f616e794f662f312f70726f706572746965732f70617274"></a>

### `@iocHeaderComponent.props.identity.facts[].value · anyOf[1].part`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/value/anyOf/1/properties/part`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["latest","latestComplete","refreshedAt","generatedAt"] | Schema未设默认；装配/运行时默认见语义说明 | 引用分量；导航支持value/from/to/level及modes的mode，期间事实只接受固定事实part并按kind校验。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |
| "refreshedAt" | 可信服务实际刷新时间，使用带时区ISO输入；不取浏览器当前时间。 |
| "generatedAt" | 可信产物生成时间，使用带时区ISO输入；不取浏览器当前时间。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6261636b"></a>

### `@iocHeaderComponent.props.back`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/back`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 返回意图；true 启用，6.111 起 false 显式隐藏，省略隐藏；旧 auto 已废弃但等同 true。默认按浏览器后退能力显示并调用 history.back()，可选 navigation.back 覆盖，无需来源记录。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6261636b2f616e794f662f30"></a>

### `@iocHeaderComponent.props.back · anyOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/back/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6261636b2f616e794f662f31"></a>

### `@iocHeaderComponent.props.back · anyOf[1]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/back/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | const="auto" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "auto" | 由当前组件既有自动规则选择。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f726561644f6e6c79"></a>

### `@iocHeaderComponent.props.readOnly`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/readOnly`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.41：页内筛选只读，所有用户筛选写入共用只读门禁；不是服务权限。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6e6f7465"></a>

### `@iocHeaderComponent.props.note`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/note`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 页头说明；可用于只读原因，纯文本。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f66696c746572496473"></a>

### `@iocHeaderComponent.props.filterIds`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/filterIds`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 按序唯一认领静态可见的页级筛选；不含图表独立或详情私有筛选。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f66696c7465724964732f6974656d73"></a>

### `@iocHeaderComponent.props.filterIds[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/filterIds/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e7473"></a>

### `@iocHeaderComponent.props.components`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 受控子组件集合；容器白名单与顶层集合不同。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d73"></a>

### `@iocHeaderComponent.props.components[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f30"></a>

### `@iocHeaderComponent.props.components[] · oneOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type","props"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[0].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/0/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f74797065"></a>

### `@iocHeaderComponent.props.components[] · oneOf[0].type`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/0/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="filterControl" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "filterControl" | 用于选择@iocHeaderComponent.props.components[] · oneOf[0].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f70726f7073"></a>

### `@iocHeaderComponent.props.components[] · oneOf[0].props`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/0/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | required=["filterId"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f302f70726f706572746965732f70726f70732f70726f706572746965732f66696c7465724964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[0].props.filterId`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/0/properties/props/properties/filterId`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 显式引用当前页面已声明筛选器；timeModes要求modes范围，queryModes要求固定必选单选，metricByFilter要求required单选枚举。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f31"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f74797065"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].type`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="regionFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "regionFilter" | 用于选择@iocHeaderComponent.props.components[] · oneOf[1].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f7073"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e61766967617465"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["href"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 代表处跨页下钻目标，页面声明 URL 和显式传参，引擎自动携带 rep-office。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f68726566"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.href`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/href`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 目标URL，必须通过安全协议及结构检查。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f7175657279"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 受控查询定义，或导航URL参数映射，按所属结构判别。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f70657274696573"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key}`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f30"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f736f75726365"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0].source`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="row" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "row" | 用于选择@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0].source分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f302f70726f706572746965732f6669656c64"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[0].field`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f31"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f736f75726365"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1].source`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="param" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "param" | 用于选择@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1].source分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f312f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[1].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f32"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["source","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f736f75726365"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].source`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="filter" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "filter" | 用于选择@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].source分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f6164646974696f6e616c50726f706572746965732f6f6e654f662f322f70726f706572746965732f70617274"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query{key} · oneOf[2].part`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2/properties/part`。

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

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f312f70726f706572746965732f70726f70732f70726f706572746965732f6f66666963654e617669676174652f70726f706572746965732f71756572792f70726f70657274794e616d6573"></a>

### `@iocHeaderComponent.props.components[] · oneOf[1].props.officeNavigate.query · propertyNames`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f32"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f74797065"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].type`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="periodFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "periodFilter" | 用于选择@iocHeaderComponent.props.components[] · oneOf[2].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f7073"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f6c6162656c"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.label`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f707265636973696f6e"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.precision`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/precision`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["month","date"] | Schema未设默认；装配/运行时默认见语义说明 | 显示精度，不改原始数据。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "date" | 日期值或日期格式；timePoint中表示YYYY-MM-DD粒度。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f706572696f644d6f646573"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.periodModes`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/periodModes`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 6.148：内置 periodFilter 允许切换的自然期间模式列表；省略时支持全部自然期间模式。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f706572696f644d6f6465732f6974656d73"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.periodModes[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/periodModes/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | enum=["year","quarter","month","last12Months"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "year" | 年粒度。 |
| "quarter" | 季度粒度。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |
| "last12Months" | 当前月之前十二个完整月份，显示只读范围。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f7265717569726564"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.required`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/required`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 参数是否必需；缺值时是否阻止初始化。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f6d696e"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.min`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/min`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 量表下界。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f6d6178"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.max`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f64697361626c65467574757265"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.disableFuture`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/disableFuture`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 默认保持禁止未来期间；显式false取消该项限制，仍受min/max/可信期间及禁选范围约束。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c697479"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.availability`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/availability`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["fact","max"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 具名可信期间事实；initial与default/initialParam互斥，max独立校验。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f66616374"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.availability.fact`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/availability/properties/fact`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 只用于IOC facts.value及availability；从可信displayInputs源读取，不从URL或Page数据推断。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f696e697469616c"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.availability.initial`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/availability/properties/initial`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 与声明查询条件匹配的内嵌初始行。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f6d6178"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.availability.max`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/availability/properties/max`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["latest","latestComplete"] | Schema未设默认；装配/运行时默认见语义说明 | 时间上限与min/disableFuture/禁选范围取交集；完整自然期不能截短。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "latest" | 事实粒度下最新有数据期间，不隐含完成。 |
| "latestComplete" | 事实粒度下最新完成期间；缺少时不可回退latest。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f617661696c6162696c6974792f70726f706572746965732f626c6f636b4d697373696e67"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.availability.blockMissing`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/availability/properties/blockMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | const=true | Schema未设默认；装配/运行时默认见语义说明 | 仅显式true时禁选missingRanges；缺数默认仍可查询空结果。 |

| 允许值 | 解释与适用条件 |
|---|---|
| true | 用于选择@iocHeaderComponent.props.components[] · oneOf[2].props.availability.blockMissing分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c74"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.default`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f322f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c742f616c6c4f662f30"></a>

### `@iocHeaderComponent.props.components[] · oneOf[2].props.default · allOf[0]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2/properties/props/properties/default/allOf/0`。目标：[#/definitions/periodSelection](../filters.md#schema-232f646566696e6974696f6e732f706572696f6453656c656374696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/periodSelection | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f33"></a>

### `@iocHeaderComponent.props.components[] · oneOf[3]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/3`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[3].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/3/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f74797065"></a>

### `@iocHeaderComponent.props.components[] · oneOf[3].type`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/3/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="keyOfficeFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "keyOfficeFilter" | 用于选择@iocHeaderComponent.props.components[] · oneOf[3].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f70726f7073"></a>

### `@iocHeaderComponent.props.components[] · oneOf[3].props`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/3/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f70726f70732f70726f706572746965732f6c6162656c"></a>

### `@iocHeaderComponent.props.components[] · oneOf[3].props.label`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/3/properties/props/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f332f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c74"></a>

### `@iocHeaderComponent.props.components[] · oneOf[3].props.default`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/3/properties/props/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f34"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["id","type"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f6964"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].id`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f74797065"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].type`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="currencyFilter" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "currencyFilter" | 用于选择@iocHeaderComponent.props.components[] · oneOf[4].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f7073"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6c6162656c"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props.label`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e73"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props.options`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props/properties/options`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=2; maxItems=4 | Schema未设默认；装配/运行时默认见语义说明 | 6.153：内置 currencyFilter 可选币种列表（须含人民币与美元，省略默认 CNY/USD）。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d73"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props.options[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props/properties/options/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["value","label"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f76616c7565"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props.options[].value`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props/properties/options/items/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f6c6162656c"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props.options[].label`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props/properties/options/items/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f6f7074696f6e732f6974656d732f70726f706572746965732f64697361626c6564"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props.options[].disabled`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props/properties/options/items/properties/disabled`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.153：标记该币种选项禁用不可选。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f636f6d706f6e656e74732f6974656d732f6f6e654f662f342f70726f706572746965732f70726f70732f70726f706572746965732f64656661756c74"></a>

### `@iocHeaderComponent.props.components[] · oneOf[4].props.default`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4/properties/props/properties/default`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 作者声明的初始默认；不是运行时随状态变化重新应用的值。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f66696c746572526f7773"></a>

### `@iocHeaderComponent.props.filterRows`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/filterRows`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 按顺序呈现一条或多条独立筛选行。其余已认领的筛选保留在首行。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f66696c746572526f77732f6974656d73"></a>

### `@iocHeaderComponent.props.filterRows[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/filterRows/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["filterIds"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f66696c746572526f77732f6974656d732f70726f706572746965732f7469746c65"></a>

### `@iocHeaderComponent.props.filterRows[].title`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/filterRows/items/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="\\S" | Schema未设默认；装配/运行时默认见语义说明 | 独立筛选行左侧的可选纯文本小标题。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f66696c746572526f77732f6974656d732f70726f706572746965732f66696c746572496473"></a>

### `@iocHeaderComponent.props.filterRows[].filterIds`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/filterRows/items/properties/filterIds`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 按顺序引用已由 IOC 页头认领的筛选 ID，每个筛选在所有行中最多出现一次。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f66696c746572526f77732f6974656d732f70726f706572746965732f66696c7465724964732f6974656d73"></a>

### `@iocHeaderComponent.props.filterRows[].filterIds[]`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/filterRows/items/properties/filterIds/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f70726573656e746174696f6e"></a>

### `@iocHeaderComponent.props.presentation`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/presentation`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 仅改变密度和折叠，不改变筛选语义。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f70726573656e746174696f6e2f70726f706572746965732f64656e73697479"></a>

### `@iocHeaderComponent.props.presentation.density`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/presentation/properties/density`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["normal","compact"] | Schema未设默认；装配/运行时默认见语义说明 | 普通或紧凑页头。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "normal" | 正常密度（缺省）。 |
| "compact" | 紧凑密度，不改查询。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f70726573656e746174696f6e2f70726f706572746965732f636f6c6c61707365"></a>

### `@iocHeaderComponent.props.presentation.collapse`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/presentation/properties/collapse`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["none","firstRow","overflow"] | Schema未设默认；装配/运行时默认见语义说明 | 保持全部筛选或按实测首行折叠；隐藏项退出焦点序列。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "none" | 全部展开（缺省）。 |
| "firstRow" | 按实际换行收起到首行。 |
| "overflow" | 按数量组织筛选；密集时前四项常驻，其余进入更多筛选，搜索放回内容区。compact 不收纳。 |

<a id="schema-232f646566696e6974696f6e732f696f63486561646572436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f70726573656e746174696f6e2f70726f706572746965732f6c61796f7574"></a>

### `@iocHeaderComponent.props.presentation.layout`

Schema位置：`#/definitions/iocHeaderComponent/properties/props/properties/presentation/properties/layout`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["stacked","inline"] | Schema未设默认；装配/运行时默认见语义说明 | 6.41：stacked 身份与筛选上下排，inline 身份与筛选行内排布；按集成应用容器响应。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "stacked" | 身份区与筛选区上下排布；缺省。 |
| "inline" | 标题与筛选行内排布；窄容器换行。 |

## 语义规则与反例（生成）

- `ioc-header-component`：首section首组件全宽、唯一且不混写旧根字段。反例：`ioc-component-detail`、`ioc-component-position`、`ioc-component-span`、`ioc-component-mixed`、`ioc-component-count`、`ioc-component-old-version`、`ioc-component-legacy-version`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ioc-header-controls`：页头显式组合控件，RegionFilter 唯一拥有标准 region，旧排列仍可读。反例：`ioc-controls-root-filter`、`ioc-controls-root-region`、`ioc-controls-version`、`ioc-controls-mixed`、`ioc-controls-duplicate-region`、`ioc-controls-unknown-filter`、`ioc-controls-duplicate-id`、`ioc-controls-duplicate-claim`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ioc-header-standard-filters`：IOC 页头内置 periodFilter（mtime）与 keyOfficeFilter（key-national-only）标准控件及防重声明。反例：`ioc-controls-root-period`、`ioc-controls-root-key-office`、`ioc-standard-filters-version`、`ioc-standard-filters-duplicate-period`、`ioc-standard-filters-duplicate-key-office`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ioc-header-currency-filter`：IOC 页头内置币种切换控件（currencyFilter）及选项/默认值/防重声明校验。反例：`ioc-currency-filter-root`、`ioc-currency-filter-version`、`ioc-currency-filter-duplicate`、`ioc-currency-filter-invalid-options`、`ioc-currency-filter-invalid-default`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ioc-region-office-navigation`：IOC Region 直接下钻自动携带代表处，其他输入复用普通导航。反例：`ioc-office-navigation-version`、`ioc-office-navigation-reserved-key`、`ioc-office-navigation-no-row`、`ioc-office-navigation-legacy-root`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ioc-header-filter-rows`：6.135 IOC 页头的筛选行只引用已认领的筛选且全行唯一。反例：`ioc-filter-rows-version`、`ioc-filter-rows-unclaimed`、`ioc-filter-rows-duplicate`、`ioc-filter-rows-empty`、`ioc-filter-rows-legacy-root`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [最小组件](../examples/component-iocHeader.json)：独立完整页面，保留必要语义依赖。
- [ioc-header-title-link](../examples/ioc-header-title-link.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-title-link-target](../examples/ioc-header-title-link-target.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-title-link-legacy](../examples/ioc-header-title-link-legacy.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-section-placement](../examples/ioc-header-section-placement.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-component-availability-page](../examples/ioc-component-availability-page.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-component-ioc-header-page](../examples/ioc-component-ioc-header-page.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-controls](../examples/ioc-header-controls.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-standard-filters](../examples/ioc-header-standard-filters.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-currency-filter](../examples/ioc-header-currency-filter.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-office-drill-overview](../examples/ioc-office-drill-overview.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-office-drill-detail](../examples/ioc-office-drill-detail.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-office-navigation-page-param](../examples/ioc-office-navigation-page-param.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-header-filter-rows](../examples/ioc-header-filter-rows.json)：完整合法页面；查询仅为静态契约证据。

局部片段提取自[完整页面](../examples/component-iocHeader.json)的`#/sections/0/components/0`；此片段依赖完整页面的数据源/字段，不能单独作为页面校验。

```json
{
  "id": "header",
  "type": "iocHeader",
  "layout": {
    "span": 12
  },
  "props": {
    "identity": {
      "title": "前端计算总分默认排序（合成数据）"
    }
  }
}
```


## 联合分支见证（生成）

- `#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/0`：`ioc-title-row-source`：IOC 页头标题没有行上下文；共享导航的 row 分支由导航语义拒绝。（规则 `url-navigation-source-contract`）。此项不计入合法示例覆盖。
- `#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/1`：[合法完整页面](../examples/ioc-header-title-link.json)，JSON Pointer `#/sections/0/components/0/props/identity/titleNavigate/query/project`。
- `#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/titleNavigate/properties/query/additionalProperties/oneOf/2`：[合法完整页面](../examples/ioc-header-title-link.json)，JSON Pointer `#/sections/0/components/0/props/identity/titleNavigate/query/reviewed`。
- `#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/value/anyOf/0`：[合法完整页面](../examples/ioc-component-availability-page.json)，JSON Pointer `#/sections/0/components/0/props/identity/facts/0/value`。
- `#/definitions/iocHeaderComponent/properties/props/properties/identity/properties/facts/items/properties/value/anyOf/1`：[合法完整页面](../examples/ioc-component-availability-page.json)，JSON Pointer `#/sections/0/components/0/props/identity/facts/1/value`。
- `#/definitions/iocHeaderComponent/properties/props/properties/back/anyOf/0`：[合法完整页面](../examples/ioc-header-title-link-target.json)，JSON Pointer `#/sections/0/components/0/props/back`。
- `#/definitions/iocHeaderComponent/properties/props/properties/back/anyOf/1`：[合法完整页面](../examples/ioc-auto-back-page.json)，JSON Pointer `#/sections/0/components/0/props/back`。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/0`：[合法完整页面](../examples/business-result-metrics.json)，JSON Pointer `#/sections/0/components/0/props/components/0`。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1`：[合法完整页面](../examples/data-source-row-filter.json)，JSON Pointer `#/sections/0/components/0/props/components/0`。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/0`：`ioc-office-navigation-no-row`：Region 控件没有行上下文，row 分支由导航语义拒绝。（规则 `ioc-region-office-navigation`）。此项不计入合法示例覆盖。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/1`：[合法完整页面](../examples/ioc-office-navigation-page-param.json)，JSON Pointer `#/sections/0/components/0/props/components/0/props/officeNavigate/query/view`。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/1/properties/props/properties/officeNavigate/properties/query/additionalProperties/oneOf/2`：[合法完整页面](../examples/business-result-metrics.json)，JSON Pointer `#/sections/0/components/0/props/components/2/props/officeNavigate/query/rep-office-name`。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/2`：[合法完整页面](../examples/ioc-header-standard-filters.json)，JSON Pointer `#/sections/0/components/0/props/components/1`。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/3`：[合法完整页面](../examples/ioc-header-standard-filters.json)，JSON Pointer `#/sections/0/components/0/props/components/0`。
- `#/definitions/iocHeaderComponent/properties/props/properties/components/items/oneOf/4`：[合法完整页面](../examples/ioc-header-currency-filter.json)，JSON Pointer `#/sections/0/components/0/props/components/1`。
