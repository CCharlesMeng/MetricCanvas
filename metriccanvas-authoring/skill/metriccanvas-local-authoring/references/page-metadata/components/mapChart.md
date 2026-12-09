# 地图 mapChart

展示国家或省级地域分布，可按层级维度筛选器做三级下钻。适用于明确要求中国/世界地图，且地域名称能映射到地图。数据形状：地域名称 dimension 字段 + 一个 metric 数值字段。

map限定china/world，区域名称须与底图名称或显式nameMap匹配；协议地名资产来自实际底图。regionalOverview、分段legend、tooltip字段与固定摘要遵循声明；未知地名可能无法着色，静态校验不能证明实际地理匹配。

nameMap 的方向是数据地名 → 底图区域名，例如 {"中国":"China"}。欧洲等宏观区域不能直接等同一个国家，须有明确的区域到几何或国家集合映射；缺少该输入时不能猜测替代国家。

层级绑定的 levelField 值必须等于 dimension filter 的 hierarchy.id，而非显示 label；例如 id 为 global、label 为 全球时，行内层级值为 global。初始作用域、codeField 和 parentField 需要与层级数据一致。地图着色、提示与下钻仍须在运行时验证，未知或未匹配地区不能用零值伪造完整覆盖。

<a id="ioc-region-map-viewport"></a>

## IOC Region 集成应用视口

集成应用启用 Region 地图适配后，`hierarchyFilter: "region"` 的地图可按已选地区部或代表处聚焦。底图继续由 `map` 或 `levelMaps` 决定；显式视口优先。绑定 Region 的 `regionalOverview` 在没有显式视口时按组织覆盖的底图边界自动取景。地区部也可按已知下属代表处的点位范围取景，单点居中并放大。缺少可定位资料时使用默认视角。其他地图沿用底图默认视角。「全球」使用默认视角。

地区部地图可用 `actions.writeFilter` 指定 Region 和目标层级。代表处地图使用 `hierarchyFilter`、`parentField`、`codeField`，点击按当前授权候选核对组织名和父地区部，再走 IOC 页头选择。解绑的行可保留在表格。地图和列表可引用同一数据源，`nameMap` 负责底图地名匹配，查询字段继续用 `levelQueryFields`。

`regionalOverview` 的代表处散点把图钉放在名称标签内部的左侧。悬浮或点击图钉时，按该代表处行展示提示或切换选择。集成应用可按实际底图为各可选地区部和代表处提供 `viewport.center` 和 `viewport.zoom`，使选中后聚焦。

合成场景 `/pages/ioc-region-map-demo`。集成应用通过公开的 Embed `regionMap` 输入提供资料。

<a id="map-geography"></a>
## 组织地图地理资料（6.139）

Region 地图可从集成应用的 `regionMap.geography` 读取公共地理资料。页面根级可选 `mapOverrides` 使用相同结构。两者按实际底图（world/china）、组织层级（region-dept/office）、候选业务值三级查找。例如：

```json
{"mapOverrides":{"world":{"region-dept":{"欧洲地区部":{"viewport":{"zoom":6.4}}}}}}
```

地区部图通过写入 region 的 action.level 识别行层级，代表处图通过 hierarchyFilter=region、codeField 和 parentField 识别。point 可给 `{"lngLat":[21,52.13]}` 或 `{"feature":"Germany"}`。匹配顺序为页面 point、组件 nameMap、公共 point、业务值同名底图要素。features 是当前行指标着色的底图要素名数组，可独立于散点覆盖；空数组清除着色。共享要素归属有歧义时使用原始散点选择组织。viewport.center（WGS84 经纬度）和 zoom（正数）逐字段叠加到已有 resolveViewport 回执，优先级为页面、公共资料、回执。数组和点位整体替换。地区部全球汇总点和选中该地区部时的镜头分别配置。匹配失败只跳过对应散点。

合同商务总览的全球/空选择显示地区部行。地区部和代表处的中国及海外分区通过现有展示事实 regionDepartment 区分，集成应用从授权树派生。地图和表格绑定同一数据源。合成示例 `/pages/ioc-region-map-demo`。

<a id="map-tooltip-rows"></a>

## 悬浮提示与散点标签（6.141）

`props.tooltipRows` 按声明顺序绘制非空指标行，每行使用 `label` 和 `field`，可跟一个同排 `comparison`，它也使用 `label` 和 `field`。字段绑定至同一个地图主数据槽的度量并沿用绑定格式。无外边框的提示以当前组织名称为标题，标题和数值均使用 400 字重，普通值默认黑色。同排对比值与带符号格式的指标按方向显示，正值为绿、负值为红，零和缺失值保持黑色。只有能唯一对应实际数据行的散点或着色区域显示指标提示。声明 `tooltipRows` 时由作者列出所有行，包括需显示的地图着色指标。地图组件自身的 `visibleWhen` 决定它是否消费数据。可见地图按定位、着色、提示、固定摘要及动作绑定的字段，与表格等其他消费者合并需求。共享组织行和其他可见列继续取数；普通关联查询只读取仍有消费者的比较指标。旧 `tooltipFields` 仍在地图着色指标之后逐行追加，两种提示配置互斥。

```json
{
  "nameField": "org-key",
  "valueField": { "data": "main", "field": "discount", "format": "percent-1" },
  "map": "world",
  "scatter": "point",
  "pointLabel": "nameAndValue",
  "tooltipRows": [
    {
      "label": "净商务折扣",
      "field": { "data": "main", "field": "discount", "format": "percent-1" },
      "comparison": {
        "label": "同比",
        "field": { "data": "main", "field": "discount-yoy", "format": "points-1-signed" }
      }
    }
  ]
}
```

`pointLabel: "nameAndValue"` 在散点名称后附上使用 `valueField` 格式的指标值，数字使用 400 字重。值为空或尚未就绪时只显示名称。散点的数据身份、授权区域选择和固定摘要规则保持原样。合成示例 `/pages/ioc-region-map-demo`，完整四行见 `/pages/contract-business-overview`。

集成应用可以在 Embed 挂载参数中传入 `regionMap.displayNames`，例如 `{ "region-dept": {"中国地区部":"中国区"}, "office": {"德国代表处":"德国"} }`。组内键取原组织业务值。命中的显示名仅用于 Region 地图的散点标签和对应数据行的悬浮标题。缺省、空白或没有命中时使用原名称。页头候选、明细表和点击回写继续使用已有字段。合成示例 `/pages/ioc-region-map-demo?mapLabels=short` 可观察特意指定的「中国区」和简称缺省回退。从 6.145 起，若需地图与明细表同步展示简称且按页面显式控制，推荐在页面字段声明 `{"type":"dictionary","id":"..."}` 并由集成应用全局注入 `displayDictionaries`（详见[展示字典格式](../field-bindings-and-formats.md#dictionary-format)）；页面显式 `dictionary` 格式优先于 `regionMap.displayNames`。

有稳定组织行和位置字段时，地图可以用本轮[渐进数据](../data-sources.md#progressive-map-data)先显示点位，再随折扣和其他指标返回补齐着色、标签和提示。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](../README.md)。

Dashboard 正文通过独立 [filterGroup](filterGroup.md) 组件声明筛选按钮组；需要同组放置时使用组合卡。图表本身不再声明 `props.filter`。迁移后的完整页面见 `chart-local-filter-page`。

## 常量取值（6.59）

本组件的数据配置项支持字段或常量来源，声明互斥、格式单位、空态和限制见[组件取值](../field-bindings-and-formats.md#chart-constant-values)。示例路由为 `/pages/chart-constant-values-page`。常量沿本组件原有行集或单值语义使用，不新增查询结果或业务身份。


页面协议 6.148。结构真源为本册[schema.json](../schema.json)，SHA256 `67c59177d0ed64d4156c7b69533f1f7a54f56cf206e6751791136f3809127c86`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e74"></a>

### `@mapChartComponent`

Schema位置：`#/definitions/mapChartComponent`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type","layout","data","props"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f6964"></a>

### `@mapChartComponent.id`

Schema位置：`#/definitions/mapChartComponent/properties/id`。目标：[#/definitions/componentId](../sections-and-layout.md#schema-232f646566696e6974696f6e732f636f6d706f6e656e744964)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/componentId | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f76697369626c655768656e"></a>

### `@mapChartComponent.visibleWhen`

Schema位置：`#/definitions/mapChartComponent/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@mapChartComponent.visibleWhen · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](../conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f74797065"></a>

### `@mapChartComponent.type`

Schema位置：`#/definitions/mapChartComponent/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="mapChart" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "mapChart" | 用于选择@mapChartComponent.type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f6c61796f7574"></a>

### `@mapChartComponent.layout`

Schema位置：`#/definitions/mapChartComponent/properties/layout`。目标：[#/definitions/componentLayout](../sections-and-layout.md#schema-232f646566696e6974696f6e732f636f6d706f6e656e744c61796f7574)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/componentLayout | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控布局声明。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f64617461"></a>

### `@mapChartComponent.data`

Schema位置：`#/definitions/mapChartComponent/properties/data`。目标：[#/definitions/mainData](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6d61696e44617461)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mainData | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 组件数据槽与页面数据源的显式关联。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f7073"></a>

### `@mapChartComponent.props`

Schema位置：`#/definitions/mapChartComponent/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f30"></a>

### `@mapChartComponent.props · anyOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["valueField","nameField","map"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f76616c75654669656c64"></a>

### `@mapChartComponent.props · anyOf[0].valueField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/valueField`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 主要数值字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f76616c7565"></a>

### `@mapChartComponent.props · anyOf[0].value`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 本分支可选 | not={} | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f76616c75652f6e6f74"></a>

### `@mapChartComponent.props · anyOf[0].value · not`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/value/not`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f7469746c65"></a>

### `@mapChartComponent.props · anyOf[0].title`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示标题；是否必需由此处Schema分支决定，不能推断为空时的行为。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f7469746c652f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[0].title · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/title/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f656d7074794265686176696f72"></a>

### `@mapChartComponent.props · anyOf[0].emptyBehavior`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/emptyBehavior`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["default","showConstants"] | Schema未设默认；装配/运行时默认见语义说明 | 图表级空数据策略；只作用于成功空结果，不把错误或加载中当成空结果。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "default" | 沿用原有空数据呈现；空数据源不显示常量数值。 |
| "showConstants" | 成功空结果时允许显示具备必要上下文的常量；不伪造类别和地域。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f76617269616e74"></a>

### `@mapChartComponent.props · anyOf[0].variant`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/variant`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | const="regionalOverview" | Schema未设默认；装配/运行时默认见语义说明 | 此组件支持的受控呈现变体，不能跨类型复用枚举。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "regionalOverview" | 用于选择@mapChartComponent.props · anyOf[0].variant分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6e616d654669656c64"></a>

### `@mapChartComponent.props · anyOf[0].nameField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/nameField`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 对象名称维度字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6d6170"></a>

### `@mapChartComponent.props · anyOf[0].map`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/map`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["china","world"] | Schema未设默认；装配/运行时默认见语义说明 | 选用china/world内置底图。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "china" | 中国底图，区域名来自地名契约china集合。 |
| "world" | 世界底图，区域名来自地名契约world集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f73636174746572"></a>

### `@mapChartComponent.props · anyOf[0].scatter`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/scatter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["point","effect"] | Schema未设默认；装配/运行时默认见语义说明 | 地图散点或图表散点呈现结构。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "point" | 点型语义。 |
| "effect" | 效果值序列角色。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6e616d654d6170"></a>

### `@mapChartComponent.props · anyOf[0].nameMap`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/nameMap`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string"} | Schema未设默认；装配/运行时默认见语义说明 | 业务区域名与底图原名的显式映射。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6e616d654d61702f6164646974696f6e616c50726f70657274696573"></a>

### `@mapChartComponent.props · anyOf[0].nameMap{key}`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/nameMap/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6e616d654d61702f70726f70657274794e616d6573"></a>

### `@mapChartComponent.props · anyOf[0].nameMap · propertyNames`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/nameMap/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f68696572617263687946696c746572"></a>

### `@mapChartComponent.props · anyOf[0].hierarchyFilter`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/hierarchyFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 地图负责下钻的层级维度筛选器id。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6c6576656c4669656c64"></a>

### `@mapChartComponent.props · anyOf[0].levelField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/levelField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 层级字段引用。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6c6576656c4669656c642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[0].levelField · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/levelField/allOf/0`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f706172656e744669656c64"></a>

### `@mapChartComponent.props · anyOf[0].parentField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/parentField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 父地域/父级字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f706172656e744669656c642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[0].parentField · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/parentField/allOf/0`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f636f64654669656c64"></a>

### `@mapChartComponent.props · anyOf[0].codeField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/codeField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 编码字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f636f64654669656c642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[0].codeField · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/codeField/allOf/0`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6c6576656c4d617073"></a>

### `@mapChartComponent.props · anyOf[0].levelMaps`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/levelMaps`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string"} | Schema未设默认；装配/运行时默认见语义说明 | 层级与地图配置的显式映射。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6c6576656c4d6170732f6164646974696f6e616c50726f70657274696573"></a>

### `@mapChartComponent.props · anyOf[0].levelMaps{key}`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/levelMaps/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | enum=["china","world"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "china" | 中国底图，区域名来自地名契约china集合。 |
| "world" | 世界底图，区域名来自地名契约world集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6c6576656c4d6170732f70726f70657274794e616d6573"></a>

### `@mapChartComponent.props · anyOf[0].levelMaps · propertyNames`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/levelMaps/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6c6567656e64"></a>

### `@mapChartComponent.props · anyOf[0].legend`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/legend`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 图例及受控档位。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f6c6567656e642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[0].legend · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/legend/allOf/0`。目标：[#/definitions/mapLegend](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d61704c6567656e64)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapLegend | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e64"></a>

### `@mapLegend`

Schema位置：`#/definitions/mapLegend`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["bands"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e642f70726f706572746965732f7469746c65"></a>

### `@mapLegend.title`

Schema位置：`#/definitions/mapLegend/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示标题；是否必需由此处Schema分支决定，不能推断为空时的行为。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e642f70726f706572746965732f7469746c652f616c6c4f662f30"></a>

### `@mapLegend.title · allOf[0]`

Schema位置：`#/definitions/mapLegend/properties/title/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e642f70726f706572746965732f62616e6473"></a>

### `@mapLegend.bands`

Schema位置：`#/definitions/mapLegend/properties/bands`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=2 | Schema未设默认；装配/运行时默认见语义说明 | 按下界递增的图例档位。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e642f70726f706572746965732f62616e64732f6974656d73"></a>

### `@mapLegend.bands[]`

Schema位置：`#/definitions/mapLegend/properties/bands/items`。目标：[#/definitions/mapLegendBand](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d61704c6567656e6442616e64)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapLegendBand | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e6442616e64"></a>

### `@mapLegendBand`

Schema位置：`#/definitions/mapLegendBand`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["label","from"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e6442616e642f70726f706572746965732f6c6162656c"></a>

### `@mapLegendBand.label`

Schema位置：`#/definitions/mapLegendBand/properties/label`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6d61704c6567656e6442616e642f70726f706572746965732f66726f6d"></a>

### `@mapLegendBand.from`

Schema位置：`#/definitions/mapLegendBand/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f746f6f6c7469704669656c6473"></a>

### `@mapChartComponent.props · anyOf[0].tooltipFields`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/tooltipFields`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 悬浮提示允许展示的字段集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f746f6f6c7469704669656c64732f6974656d73"></a>

### `@mapChartComponent.props · anyOf[0].tooltipFields[]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/tooltipFields/items`。目标：[#/definitions/mapTooltipField](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c64)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapTooltipField | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c64"></a>

### `@mapTooltipField`

Schema位置：`#/definitions/mapTooltipField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f30"></a>

### `@mapTooltipField · anyOf[0]`

Schema位置：`#/definitions/mapTooltipField/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["field","label"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f302f70726f706572746965732f6669656c64"></a>

### `@mapTooltipField · anyOf[0].field`

Schema位置：`#/definitions/mapTooltipField/anyOf/0/properties/field`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f302f70726f706572746965732f76616c7565"></a>

### `@mapTooltipField · anyOf[0].value`

Schema位置：`#/definitions/mapTooltipField/anyOf/0/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 本分支可选 | not={} | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f302f70726f706572746965732f76616c75652f6e6f74"></a>

### `@mapTooltipField · anyOf[0].value · not`

Schema位置：`#/definitions/mapTooltipField/anyOf/0/properties/value/not`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f302f70726f706572746965732f6c6162656c"></a>

### `@mapTooltipField · anyOf[0].label`

Schema位置：`#/definitions/mapTooltipField/anyOf/0/properties/label`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f31"></a>

### `@mapTooltipField · anyOf[1]`

Schema位置：`#/definitions/mapTooltipField/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["value","label"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f6669656c64"></a>

### `@mapTooltipField · anyOf[1].field`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 本分支可选 | not={} | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f6669656c642f6e6f74"></a>

### `@mapTooltipField · anyOf[1].field · not`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/field/not`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f76616c7565"></a>

### `@mapTooltipField · anyOf[1].value`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/value`。目标：[#/definitions/scalar](../fields.md#schema-232f646566696e6974696f6e732f7363616c6172)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/scalar | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f666f726d6174"></a>

### `@mapTooltipField · anyOf[1].format`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/format`。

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
| "period" | 时间窗口：基准所在完整周期；offset按指定unit移动周期。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f756e6974"></a>

### `@mapTooltipField · anyOf[1].unit`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示单位，不自动改变数值刻度。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f756e69742f616c6c4f662f30"></a>

### `@mapTooltipField · anyOf[1].unit · allOf[0]`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/unit/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f63757272656e6379"></a>

### `@mapTooltipField · anyOf[1].currency`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/currency`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["CNY","USD"] | Schema未设默认；装配/运行时默认见语义说明 | 货币语义声明，不负责汇率换算。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "CNY" | 静态人民币金额，基本单位元。 |
| "USD" | 静态美元金额，基本单位美元；没有隐式汇率换算。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f6d697373696e6754657874"></a>

### `@mapTooltipField · anyOf[1].missingText`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/missingText`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1; maxLength=100 | Schema未设默认；装配/运行时默认见语义说明 | 当前取值缺失时显示的文字，不生成业务值。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c642f616e794f662f312f70726f706572746965732f6c6162656c"></a>

### `@mapTooltipField · anyOf[1].label`

Schema位置：`#/definitions/mapTooltipField/anyOf/1/properties/label`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f746f6f6c746970526f7773"></a>

### `@mapChartComponent.props · anyOf[0].tooltipRows`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/tooltipRows`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 悬浮提示的有序指标行，可含同排对比；与 tooltipFields 互斥。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f746f6f6c746970526f77732f6974656d73"></a>

### `@mapChartComponent.props · anyOf[0].tooltipRows[]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/tooltipRows/items`。目标：[#/definitions/mapTooltipRow](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f77)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapTooltipRow | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f77"></a>

### `@mapTooltipRow`

Schema位置：`#/definitions/mapTooltipRow`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["label","field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f772f70726f706572746965732f6c6162656c"></a>

### `@mapTooltipRow.label`

Schema位置：`#/definitions/mapTooltipRow/properties/label`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f772f70726f706572746965732f6669656c64"></a>

### `@mapTooltipRow.field`

Schema位置：`#/definitions/mapTooltipRow/properties/field`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f772f70726f706572746965732f636f6d70617269736f6e"></a>

### `@mapTooltipRow.comparison`

Schema位置：`#/definitions/mapTooltipRow/properties/comparison`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["label","field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 同一提示行的可选对比度量，以标签与主槽字段绑定声明。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f772f70726f706572746965732f636f6d70617269736f6e2f70726f706572746965732f6c6162656c"></a>

### `@mapTooltipRow.comparison.label`

Schema位置：`#/definitions/mapTooltipRow/properties/comparison/properties/label`。目标：[#/definitions/nonEmptyTextValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f6e6f6e456d7074795465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/nonEmptyTextValue | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f772f70726f706572746965732f636f6d70617269736f6e2f70726f706572746965732f6669656c64"></a>

### `@mapTooltipRow.comparison.field`

Schema位置：`#/definitions/mapTooltipRow/properties/comparison/properties/field`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f706f696e744c6162656c"></a>

### `@mapChartComponent.props · anyOf[0].pointLabel`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/pointLabel`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | const="nameAndValue" | Schema未设默认；装配/运行时默认见语义说明 | nameAndValue 将格式化的地图指标附在散点名称后，指标缺失时仅显示名称。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "nameAndValue" | 用于选择@mapChartComponent.props · anyOf[0].pointLabel分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f70696e6e656453756d6d617279"></a>

### `@mapChartComponent.props · anyOf[0].pinnedSummary`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/pinnedSummary`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 地图固定地域摘要，须符合regionalOverview分支。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f70696e6e656453756d6d6172792f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[0].pinnedSummary · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/pinnedSummary/allOf/0`。目标：[#/definitions/mapPinnedSummary](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d617279)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapPinnedSummary | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d617279"></a>

### `@mapPinnedSummary`

Schema位置：`#/definitions/mapPinnedSummary`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["matchField","matchValue","titleField","fields"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d6172792f70726f706572746965732f6d617463684669656c64"></a>

### `@mapPinnedSummary.matchField`

Schema位置：`#/definitions/mapPinnedSummary/properties/matchField`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 用于匹配地域/行的字段。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d6172792f70726f706572746965732f6d6174636856616c7565"></a>

### `@mapPinnedSummary.matchValue`

Schema位置：`#/definitions/mapPinnedSummary/properties/matchValue`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 与matchField类型一致的匹配值。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d6172792f70726f706572746965732f6d6174636856616c75652f616e794f662f30"></a>

### `@mapPinnedSummary.matchValue · anyOf[0]`

Schema位置：`#/definitions/mapPinnedSummary/properties/matchValue/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d6172792f70726f706572746965732f6d6174636856616c75652f616e794f662f31"></a>

### `@mapPinnedSummary.matchValue · anyOf[1]`

Schema位置：`#/definitions/mapPinnedSummary/properties/matchValue/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d6172792f70726f706572746965732f7469746c654669656c64"></a>

### `@mapPinnedSummary.titleField`

Schema位置：`#/definitions/mapPinnedSummary/properties/titleField`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 详情浮层标题取被点行的该字段；省略时用组件标题。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d6172792f70726f706572746965732f6669656c6473"></a>

### `@mapPinnedSummary.fields`

Schema位置：`#/definitions/mapPinnedSummary/properties/fields`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; maxItems=4 | Schema未设默认；装配/运行时默认见语义说明 | 结果字段契约；对象键就是页面字段id。 |

<a id="schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d6172792f70726f706572746965732f6669656c64732f6974656d73"></a>

### `@mapPinnedSummary.fields[]`

Schema位置：`#/definitions/mapPinnedSummary/properties/fields/items`。目标：[#/definitions/mapTooltipField](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c64)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapTooltipField | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f616374696f6e73"></a>

### `@mapChartComponent.props · anyOf[0].actions`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/actions`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 组件受控交互动作集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f302f70726f706572746965732f616374696f6e732f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[0].actions · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/0/properties/actions/allOf/0`。目标：[#/definitions/actions](../actions-and-navigation.md#schema-232f646566696e6974696f6e732f616374696f6e73)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/actions | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f31"></a>

### `@mapChartComponent.props · anyOf[1]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["value","nameField","map"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f76616c75654669656c64"></a>

### `@mapChartComponent.props · anyOf[1].valueField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/valueField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 本分支可选 | not={} | Schema未设默认；装配/运行时默认见语义说明 | 主要数值字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f76616c75654669656c642f6e6f74"></a>

### `@mapChartComponent.props · anyOf[1].valueField · not`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/valueField/not`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f76616c7565"></a>

### `@mapChartComponent.props · anyOf[1].value`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f76616c75652f616e794f662f30"></a>

### `@mapChartComponent.props · anyOf[1].value · anyOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/value/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f76616c75652f616e794f662f31"></a>

### `@mapChartComponent.props · anyOf[1].value · anyOf[1]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/value/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "null" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f666f726d6174"></a>

### `@mapChartComponent.props · anyOf[1].format`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/format`。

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
| "period" | 时间窗口：基准所在完整周期；offset按指定unit移动周期。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f756e6974"></a>

### `@mapChartComponent.props · anyOf[1].unit`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示单位，不自动改变数值刻度。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f756e69742f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].unit · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/unit/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f63757272656e6379"></a>

### `@mapChartComponent.props · anyOf[1].currency`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/currency`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["CNY","USD"] | Schema未设默认；装配/运行时默认见语义说明 | 货币语义声明，不负责汇率换算。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "CNY" | 静态人民币金额，基本单位元。 |
| "USD" | 静态美元金额，基本单位美元；没有隐式汇率换算。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6d697373696e6754657874"></a>

### `@mapChartComponent.props · anyOf[1].missingText`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/missingText`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1; maxLength=100 | Schema未设默认；装配/运行时默认见语义说明 | 当前取值缺失时显示的文字，不生成业务值。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f7469746c65"></a>

### `@mapChartComponent.props · anyOf[1].title`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示标题；是否必需由此处Schema分支决定，不能推断为空时的行为。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f7469746c652f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].title · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/title/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f656d7074794265686176696f72"></a>

### `@mapChartComponent.props · anyOf[1].emptyBehavior`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/emptyBehavior`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["default","showConstants"] | Schema未设默认；装配/运行时默认见语义说明 | 图表级空数据策略；只作用于成功空结果，不把错误或加载中当成空结果。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "default" | 沿用原有空数据呈现；空数据源不显示常量数值。 |
| "showConstants" | 成功空结果时允许显示具备必要上下文的常量；不伪造类别和地域。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f76617269616e74"></a>

### `@mapChartComponent.props · anyOf[1].variant`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/variant`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | const="regionalOverview" | Schema未设默认；装配/运行时默认见语义说明 | 此组件支持的受控呈现变体，不能跨类型复用枚举。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "regionalOverview" | 用于选择@mapChartComponent.props · anyOf[1].variant分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6e616d654669656c64"></a>

### `@mapChartComponent.props · anyOf[1].nameField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/nameField`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 对象名称维度字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6d6170"></a>

### `@mapChartComponent.props · anyOf[1].map`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/map`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["china","world"] | Schema未设默认；装配/运行时默认见语义说明 | 选用china/world内置底图。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "china" | 中国底图，区域名来自地名契约china集合。 |
| "world" | 世界底图，区域名来自地名契约world集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f73636174746572"></a>

### `@mapChartComponent.props · anyOf[1].scatter`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/scatter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["point","effect"] | Schema未设默认；装配/运行时默认见语义说明 | 地图散点或图表散点呈现结构。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "point" | 点型语义。 |
| "effect" | 效果值序列角色。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6e616d654d6170"></a>

### `@mapChartComponent.props · anyOf[1].nameMap`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/nameMap`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string"} | Schema未设默认；装配/运行时默认见语义说明 | 业务区域名与底图原名的显式映射。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6e616d654d61702f6164646974696f6e616c50726f70657274696573"></a>

### `@mapChartComponent.props · anyOf[1].nameMap{key}`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/nameMap/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6e616d654d61702f70726f70657274794e616d6573"></a>

### `@mapChartComponent.props · anyOf[1].nameMap · propertyNames`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/nameMap/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f68696572617263687946696c746572"></a>

### `@mapChartComponent.props · anyOf[1].hierarchyFilter`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/hierarchyFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 地图负责下钻的层级维度筛选器id。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6c6576656c4669656c64"></a>

### `@mapChartComponent.props · anyOf[1].levelField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/levelField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 层级字段引用。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6c6576656c4669656c642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].levelField · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/levelField/allOf/0`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f706172656e744669656c64"></a>

### `@mapChartComponent.props · anyOf[1].parentField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/parentField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 父地域/父级字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f706172656e744669656c642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].parentField · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/parentField/allOf/0`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f636f64654669656c64"></a>

### `@mapChartComponent.props · anyOf[1].codeField`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/codeField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 编码字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f636f64654669656c642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].codeField · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/codeField/allOf/0`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6c6576656c4d617073"></a>

### `@mapChartComponent.props · anyOf[1].levelMaps`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/levelMaps`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string"} | Schema未设默认；装配/运行时默认见语义说明 | 层级与地图配置的显式映射。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6c6576656c4d6170732f6164646974696f6e616c50726f70657274696573"></a>

### `@mapChartComponent.props · anyOf[1].levelMaps{key}`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/levelMaps/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | enum=["china","world"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "china" | 中国底图，区域名来自地名契约china集合。 |
| "world" | 世界底图，区域名来自地名契约world集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6c6576656c4d6170732f70726f70657274794e616d6573"></a>

### `@mapChartComponent.props · anyOf[1].levelMaps · propertyNames`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/levelMaps/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6c6567656e64"></a>

### `@mapChartComponent.props · anyOf[1].legend`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/legend`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 图例及受控档位。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f6c6567656e642f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].legend · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/legend/allOf/0`。目标：[#/definitions/mapLegend](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d61704c6567656e64)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapLegend | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f746f6f6c7469704669656c6473"></a>

### `@mapChartComponent.props · anyOf[1].tooltipFields`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/tooltipFields`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 悬浮提示允许展示的字段集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f746f6f6c7469704669656c64732f6974656d73"></a>

### `@mapChartComponent.props · anyOf[1].tooltipFields[]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/tooltipFields/items`。目标：[#/definitions/mapTooltipField](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d6170546f6f6c7469704669656c64)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapTooltipField | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f746f6f6c746970526f7773"></a>

### `@mapChartComponent.props · anyOf[1].tooltipRows`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/tooltipRows`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 悬浮提示的有序指标行，可含同排对比；与 tooltipFields 互斥。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f746f6f6c746970526f77732f6974656d73"></a>

### `@mapChartComponent.props · anyOf[1].tooltipRows[]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/tooltipRows/items`。目标：[#/definitions/mapTooltipRow](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d6170546f6f6c746970526f77)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapTooltipRow | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f706f696e744c6162656c"></a>

### `@mapChartComponent.props · anyOf[1].pointLabel`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/pointLabel`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | const="nameAndValue" | Schema未设默认；装配/运行时默认见语义说明 | nameAndValue 将格式化的地图指标附在散点名称后，指标缺失时仅显示名称。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "nameAndValue" | 用于选择@mapChartComponent.props · anyOf[1].pointLabel分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f70696e6e656453756d6d617279"></a>

### `@mapChartComponent.props · anyOf[1].pinnedSummary`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/pinnedSummary`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 地图固定地域摘要，须符合regionalOverview分支。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f70696e6e656453756d6d6172792f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].pinnedSummary · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/pinnedSummary/allOf/0`。目标：[#/definitions/mapPinnedSummary](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d617050696e6e656453756d6d617279)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapPinnedSummary | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f616374696f6e73"></a>

### `@mapChartComponent.props · anyOf[1].actions`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/actions`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 组件受控交互动作集合。 |

<a id="schema-232f646566696e6974696f6e732f6d61704368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f616e794f662f312f70726f706572746965732f616374696f6e732f616c6c4f662f30"></a>

### `@mapChartComponent.props · anyOf[1].actions · allOf[0]`

Schema位置：`#/definitions/mapChartComponent/properties/props/anyOf/1/properties/actions/allOf/0`。目标：[#/definitions/actions](../actions-and-navigation.md#schema-232f646566696e6974696f6e732f616374696f6e73)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/actions | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c73"></a>

### `@mapGeographyLevels`

Schema位置：`#/definitions/mapGeographyLevels`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c732f70726f706572746965732f726567696f6e2d64657074"></a>

### `@mapGeographyLevels.region-dept`

Schema位置：`#/definitions/mapGeographyLevels/properties/region-dept`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 按地区部业务值查找本页覆盖。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c732f70726f706572746965732f726567696f6e2d646570742f6164646974696f6e616c50726f70657274696573"></a>

### `@mapGeographyLevels.region-dept{key}`

Schema位置：`#/definitions/mapGeographyLevels/properties/region-dept/additionalProperties`。目标：[#/definitions/mapGeographyEntry](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d617047656f677261706879456e747279)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapGeographyEntry | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e747279"></a>

### `@mapGeographyEntry`

Schema位置：`#/definitions/mapGeographyEntry`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f706f696e74"></a>

### `@mapGeographyEntry.point`

Schema位置：`#/definitions/mapGeographyEntry/properties/point`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 散点使用独立经纬度或底图要素中心。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f706f696e742f616e794f662f30"></a>

### `@mapGeographyEntry.point · anyOf[0]`

Schema位置：`#/definitions/mapGeographyEntry/properties/point/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["lngLat"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f706f696e742f616e794f662f302f70726f706572746965732f6c6e674c6174"></a>

### `@mapGeographyEntry.point · anyOf[0].lngLat`

Schema位置：`#/definitions/mapGeographyEntry/properties/point/anyOf/0/properties/lngLat`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | WGS84 经度、纬度坐标对。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f706f696e742f616e794f662f31"></a>

### `@mapGeographyEntry.point · anyOf[1]`

Schema位置：`#/definitions/mapGeographyEntry/properties/point/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["feature"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f706f696e742f616e794f662f312f70726f706572746965732f66656174757265"></a>

### `@mapGeographyEntry.point · anyOf[1].feature`

Schema位置：`#/definitions/mapGeographyEntry/properties/point/anyOf/1/properties/feature`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前底图中的精确区域名。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f76696577706f7274"></a>

### `@mapGeographyEntry.viewport`

Schema位置：`#/definitions/mapGeographyEntry/properties/viewport`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 选中组织后显示的镜头，按子字段覆盖。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f76696577706f72742f70726f706572746965732f63656e746572"></a>

### `@mapGeographyEntry.viewport.center`

Schema位置：`#/definitions/mapGeographyEntry/properties/viewport/properties/center`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 选中组织后视口中心的经纬度。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f76696577706f72742f70726f706572746965732f7a6f6f6d"></a>

### `@mapGeographyEntry.viewport.zoom`

Schema位置：`#/definitions/mapGeographyEntry/properties/viewport/properties/zoom`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | exclusiveMinimum=0 | Schema未设默认；装配/运行时默认见语义说明 | 当前底图适用的有限正数缩放。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f6665617475726573"></a>

### `@mapGeographyEntry.features`

Schema位置：`#/definitions/mapGeographyEntry/properties/features`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 本行指标着色的底图要素，整体替换，空数组清除。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f677261706879456e7472792f70726f706572746965732f66656174757265732f6974656d73"></a>

### `@mapGeographyEntry.features[]`

Schema位置：`#/definitions/mapGeographyEntry/properties/features/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c732f70726f706572746965732f726567696f6e2d646570742f70726f70657274794e616d6573"></a>

### `@mapGeographyLevels.region-dept · propertyNames`

Schema位置：`#/definitions/mapGeographyLevels/properties/region-dept/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c732f70726f706572746965732f6f6666696365"></a>

### `@mapGeographyLevels.office`

Schema位置：`#/definitions/mapGeographyLevels/properties/office`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 按代表处业务值查找本页覆盖。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c732f70726f706572746965732f6f66666963652f6164646974696f6e616c50726f70657274696573"></a>

### `@mapGeographyLevels.office{key}`

Schema位置：`#/definitions/mapGeographyLevels/properties/office/additionalProperties`。目标：[#/definitions/mapGeographyEntry](../components/mapChart.md#schema-232f646566696e6974696f6e732f6d617047656f677261706879456e747279)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mapGeographyEntry | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d617047656f6772617068794c6576656c732f70726f706572746965732f6f66666963652f70726f70657274794e616d6573"></a>

### `@mapGeographyLevels.office · propertyNames`

Schema位置：`#/definitions/mapGeographyLevels/properties/office/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

## 语义规则与反例（生成）

- `map-legend-bands-increasing`：地图图例档位下界严格递增。反例：[map-legend-bands-not-increasing](../errors/map-legend-bands-not-increasing.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `map-pinned-summary`：固定地域摘要只用于 regionalOverview，匹配值符合类型，标签不重复。反例：[map-pinned-summary-wrong-variant](../errors/map-pinned-summary-wrong-variant.json)、[map-pinned-summary-match-value-type](../errors/map-pinned-summary-match-value-type.json)、[map-pinned-summary-duplicate-label](../errors/map-pinned-summary-duplicate-label.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `map-hierarchy`：地图下钻字段只与 hierarchyFilter 一起使用，目标是声明了 hierarchy 的维度筛选器。反例：[map-level-fields-without-hierarchy-filter](../errors/map-level-fields-without-hierarchy-filter.json)、[map-hierarchy-filter-undeclared](../errors/map-hierarchy-filter-undeclared.json)、[map-hierarchy-filter-not-hierarchical](../errors/map-hierarchy-filter-not-hierarchical.json)、[map-level-maps-unknown-level](../errors/map-level-maps-unknown-level.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [最小组件](../examples/component-mapChart.json)：独立完整页面，保留必要语义依赖。
- [regionalOverview](../examples/component-mapChart-regionalOverview.json)：独立完整页面，保留必要语义依赖。
- [map-page](../examples/map-page.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-region-map-demo](../examples/ioc-region-map-demo.json)：完整合法页面；查询仅为静态契约证据。
- [reference-branches-page](../examples/reference-branches-page.json)：完整合法页面；查询仅为静态契约证据。
- [chart-constant-values-page](../examples/chart-constant-values-page.json)：完整合法页面；查询仅为静态契约证据。
- [chart-constant-branches](../examples/chart-constant-branches.json)：完整合法页面；查询仅为静态契约证据。
- [ioc-region-map-demo](../examples/ioc-region-map-demo.json)：完整合法页面；查询仅为静态契约证据。

局部片段提取自[完整页面](../examples/component-mapChart.json)的`#/sections/0/components/0`；此片段依赖完整页面的数据源/字段，不能单独作为页面校验。

```json
{
  "id": "map",
  "type": "mapChart",
  "layout": {
    "span": 6
  },
  "props": {
    "title": "地图与散点：现有地域均为 2",
    "nameField": "category",
    "value": 2,
    "map": "china",
    "scatter": "point",
    "tooltipFields": [
      {
        "label": "固定目标",
        "value": 2
      },
      {
        "label": "实际值",
        "field": "actual"
      }
    ],
    "nameMap": {
      "北京": "北京市",
      "上海": "上海市",
      "广东": "广东省"
    }
  },
  "data": {
    "main": "main"
  }
}
```


## 联合分支见证（生成）

- `#/definitions/mapChartComponent/properties/props/anyOf/0`：[合法完整页面](../examples/reference-branches-page.json)，JSON Pointer `#/sections/0/components/12/props`。
- `#/definitions/mapTooltipField/anyOf/0`：[合法完整页面](../examples/component-mapChart.json)，JSON Pointer `#/sections/0/components/0/props/tooltipFields/1`。
- `#/definitions/mapTooltipField/anyOf/1`：[合法完整页面](../examples/component-mapChart.json)，JSON Pointer `#/sections/0/components/0/props/tooltipFields/0`。
- `#/definitions/mapPinnedSummary/properties/matchValue/anyOf/0`：[合法完整页面](../examples/chart-constant-values-page.json)，JSON Pointer `#/sections/0/components/8/props/pinnedSummary/matchValue`。
- `#/definitions/mapPinnedSummary/properties/matchValue/anyOf/1`：[合法完整页面](../examples/reference-branches-page.json)，JSON Pointer `#/sections/0/components/12/props/pinnedSummary/matchValue`。
- `#/definitions/mapChartComponent/properties/props/anyOf/1`：[合法完整页面](../examples/component-mapChart.json)，JSON Pointer `#/sections/0/components/0/props`。
- `#/definitions/mapChartComponent/properties/props/anyOf/1/properties/value/anyOf/0`：[合法完整页面](../examples/component-mapChart.json)，JSON Pointer `#/sections/0/components/0/props/value`。
- `#/definitions/mapChartComponent/properties/props/anyOf/1/properties/value/anyOf/1`：[合法完整页面](../examples/chart-constant-branches.json)，JSON Pointer `#/sections/0/components/3/props/value`。
- `#/definitions/mapGeographyEntry/properties/point/anyOf/0`：[合法完整页面](../examples/ioc-region-map-demo.json)，JSON Pointer `#/mapOverrides/world/region-dept/拉美地区部/point`。
- `#/definitions/mapGeographyEntry/properties/point/anyOf/1`：[合法完整页面](../examples/ioc-region-map-demo.json)，JSON Pointer `#/mapOverrides/world/office/法国代表处/point`。
