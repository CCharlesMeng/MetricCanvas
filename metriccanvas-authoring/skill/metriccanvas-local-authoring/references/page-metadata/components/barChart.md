# 柱状图 barChart

比较离散类别之间的大小或展示分类分布。适用于区域/渠道/产品对比、分类分布、多指标类别比较，以及同类别维度的长表分组/堆叠对比。数据形状：一个 dimension 类别字段 + 一个或多个 metric 字段；或类别 dimension + `seriesField` 分类 dimension + 一个 metric 字段。

<a id="bar-series-field"></a>

## 长表动态分组与堆叠 `seriesField`（6.149）

单源长表按「类别维度 × 分类维度 → 度量」返回多行时，声明 `props.seriesField` 指向分类维度字段，引擎按 `categoryField` 首次出现顺序去重类目、按 `seriesField` 首次出现顺序动态拆分为多个柱系列（支持 `horizontal`、`stacked`、`rounded`、`showStackTotalLabels` 及图例交互重算）；同一 `(categoryField, seriesField)` 重复行保留首个值并输出脱值诊断告警。

声明 `seriesField` 时：`seriesField` 必须为 `dimension` 且不得与 `categoryField` 相同；`series` 必须恰好包含 `1` 个字段度量系列；不支持 `dualAxis: true`、`order`、`variant: "reportForecast"`、混合系列（`kind`/`axis`）、`role`、`stackOrder` 或 `aggregate: "avg"`。图表字段绑定同样禁止使用 `match`。类别 `> 10` 个或最长类目名 `> 6` 个汉字时优先声明 `horizontal: true`。示例入口：`/pages/chart-series-field`。

## 分类组合系列与页头筛选

`/pages/chart-customer-series` 使用现有声明展示四个大区、每组“华为 NA”和“商业客户”两根柱子。查询通过 `filterBindings` 消费 IOC 页头客户分类，按大区与客户级别返回可加总金额；在同一页面数据源中先 `pivot` 为卓越、核心、战略、商业客户四列，再用 `sumFields` 合计前三列为华为 NA。柱图 `data.main` 引用该结果，两个 `series[].field` 分别读取合计与商业客户字段，明细表复用同一结果。

选择战略时华为 NA 只包含战略，商业客户无匹配值；选择战略与商业客户时两根柱子各保留自己的分类。`sumFields.onMissing:"ignore"` 忽略部分缺项、全部缺项保留 null，真实 0 保留；空结果不制造四组行，失败不转为零。不要将 `pivot.columns[].categories` 的多个候选误作求和，该列表只取首个匹配类别；也不要依赖同字段静态查询条件与页头绑定自动取交集。比率、均值及去重数不直接套用金额加总口径。

该场景仅复用既有协议与计算阶段，不新增 Schema 或系列级查询配置。合成 Adapter 核对实际编码条件后返回分组数据；不代表真实 DQE 服务已验真。操作与预期见页面目录 README。

<a id="bar-line-marker-color"></a>

<a id="chart-tooltip-color-rule"></a>

## 悬浮提示数字着色（6.134）

在柱状图、折线图和柱线组合图的 `props.series[]` 字段系列声明 `tooltip.colorRule`，给该系列在悬浮提示中的数值文字着色。

```json
{
  "label": "同比",
  "field": { "data": "main", "field": "yoy", "format": "percent-2-signed" },
  "tooltip": { "colorRule": { "mode": "sign", "positive": "green", "negative": "red" } }
}
```

`tooltip` 可省略。声明时须填写 `colorRule`，字段须为 `number` 或 `money` 度量。规则、主题色、缺失值和格式对应的正负判断复用[数字颜色规则](../field-bindings-and-formats.md#numeric-value-color)。`sign` 的零和缺失值使用普通文字色，`fixed` 给所有有效数值着色，包括零。数值格式和单位沿用系列设置，图例、绘图区和悬浮提示的系列标记继续使用原系列色。

显式高级 `echartsOption.tooltip.formatter` 沿用覆盖优先级，显式 `renderMode: "richText"` 由 ECharts 原生画布提示接管。合成入口 `/pages/chart-tooltip-color-rule` 可悬停查看三种图表的着色。

## 折线圆点按数值正负着色（6.128）

柱线组合图 `barChart.props.series[]` 中，绑定字段且声明 `kind: "line"` 的系列可选配 `markerColorRule`。以下系列以 `change` 为数值字段，使用副轴。

```json
{
  "field": "change",
  "label": "环比",
  "kind": "line",
  "axis": "secondary",
  "markerColorRule": { "negative": "red", "nonNegative": "green" }
}
```

规则的两项必填，均可独立选 `red` 或 `green`。引擎在数值格式化前逐行比较原始值，小于零取 `negative`，零和正数取 `nonNegative`；缺失或非有限数值沿用折线缺口。启用规则时默认每个有效值显示圆点，折线和图例保留系列颜色。省略规则沿用既有系列呈现。

合成入口 `/pages/bar-line-marker-color` 可对照负值、零、正值、空值和格式化后显示为零的负值。

<a id="bar-series-average"></a>

## 前端均值柱系列（6.103）

字段柱系列可声明 `aggregate: "avg"`，对该字段在当前图表全部输入行中的有效值求算术平均，并在每个原类别展示相同均值。同一图表用两个系列并排比较当前值和均值，均值系列的标签、单位、颜色、格式与显隐沿用既有系列属性。完整组件示例：

```json
{
  "id": "office-average",
  "type": "barChart",
  "layout": { "span": 12 },
  "data": { "main": "rep-office-efficiency" },
  "props": {
    "categoryField": "rep-office",
    "showValueLabels": true,
    "series": [
      { "field": "decision-count", "label": "当前值", "unit": "次" },
      { "field": "decision-count", "label": "均值", "aggregate": "avg", "unit": "次" }
    ]
  }
}
```

0及负数参与，空值与非有限值不计入分母；全空均值为空，空行集不制造类别。使用原始值计算后再格式化。每个均值系列只计算自己绑定的字段，不混合不同字段或单位；省略 aggregate 的系列逐行展示当前值。均值仅支持字段柱系列，不支持常量、折线、堆叠或预测。混合图内普通折线仍按原类别和数值展示。

计算范围是当前快照全部图表输入行，包括缩放窗口以外的类别；不依赖表格当前页或图例隐藏状态。期间或查询筛选刷新输入后重算。每个均值柱对应原类别，原类别当前值缺失时仍可显示有效的整体均值。均值系列不写入页面数据源、表格或表格导出；均值柱不触发原始业务行的点击联动或下钻，当前值柱保留原交互。PNG/PDF共用相同计算。

算术平均不是按决策次数加权的平均，也不是公司整体指标的查询口径。完整合成场景 `/pages/sdt-period-aggregation` 的底部图：甲的两根柱为120和90，乙为60和90，丙当前值为空、均值为90；切月后甲10和7.5，乙5和7.5。横轴不增加“均值”类别。

每个series显式绑定measure并声明适用角色，维度轴来自dimension字段。forecast/actual等角色与色彩语义应与真实业务口径一致。

6.56 起，DQE 通过 `output_dims` 返回的现成计数或金额也可显式声明为数值度量，再绑定 `series[].field`；图表直接使用每行数值，不重新聚合。声明见[结果字段角色](../fields.md#dqe-output-measures)，柱图、明细与零值/缺失对照见 `stored-count-measures` 示例。

## 默认柱宽

独立查询提供的整体均值可通过 `joinAggregate.keys: []` 关联为主行集的一列，再用普通 bar 系列展示；不需要给每个代表处保存重复常量。完整语义见[独立单行指标关联](../compute.md#独立单行指标关联683)，场景 `/pages/chart-global-benchmark` 为两根分组柱与两条折线。均值源自行绑定期间及站点，省略区域绑定可保持全局范围。

所有内置柱系列的默认宽度统一为 **16 CSS px**，包括普通、分组、堆叠、横向条形、`reportForecast` 以及混合图中的柱系列；横向图的16px表示条形厚度。折线系列不设置柱宽。宽度不随容器或类别数量自动放大。

这是公共呈现默认值，不新增页面字段或协议版本。已有高级 `props.echartsOption.series[].barWidth` 显式配置仍按高级扩展规则覆盖默认值；普通页面无需为16px添加高级配置。

可观察场景：`/pages/bar-width-defaults`，使用内联合成数据，覆盖上述变体及显式32px覆盖的对照。

## 双轴刻度与网格线

`dualAxis: true` 的双数值轴默认以主轴为基准，副轴通过 ECharts `alignTicks` 对齐刻度位置，只由主轴绘制网格线；两侧轴标签、字段展示格式和单位继续保留。柱图、折线图和柱线混合图采用同一策略，单轴沿用原默认行为。

自动对齐可能扩展副轴显示范围，不修改原始数据。已有 `props.echartsOption` 显式配置仍按高级扩展规则覆盖默认值；显式固定 `min`、`max`、`interval` 或关闭 `alignTicks` 时，刻度受该配置约束，不承诺继续自动对齐。

可观察场景：`/pages/dual-axis-alignment`，使用内联合成数据，包含双轴柱图、双轴折线图、柱线混合图与单轴对照；默认仅一套水平网格线，左右刻度位于相同高度。本次只调整呈现默认值，不新增页面字段或协议版本。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](../README.md)。

Dashboard 正文通过独立 [filterGroup](filterGroup.md) 组件声明筛选按钮组；需要同组放置时使用组合卡。图表本身不再声明 `props.filter`。迁移后的完整页面见 `chart-local-filter-page`。

6.32 的隐含高级入口 `props.echartsOption` 用于显式要求的 ECharts 呈现定制；普通创作优先使用上面的封闭属性。规则、保护路径、console 诊断与降级见[高级呈现扩展](../chart-option.md)。

## 常量取值（6.59）

`series[].field` 与 `series[].value` 是互斥来源分支。固定基线可使用 `{"value":2,"kind":"line","axis":"secondary","unit":"天"}`。常量分支不要求 field，支持 unit。常量沿类别行集重复取值。类别和指标系列默认沿用数据源行序。普通柱图可按 [结果字段排序](#bar-category-order)。如需在 DQE 查询阶段排序，在 `body.dsl_list[0].order` 声明原查询字段名 `order_by_field` 和方向 `type`。示例 `/pages/query-sort-baseline` 同时展示 2 天与 5 人基线及查询降序。

本组件的数据配置项支持字段或常量来源，声明互斥、格式单位、空态和限制见[组件取值](../field-bindings-and-formats.md#chart-constant-values)。示例路由为 `/pages/chart-constant-values-page`。常量沿本组件原有行集或单值语义使用，不新增查询结果或业务身份。

## 数值格式

标签、悬浮提示及数值轴使用[统一数值格式规则](../field-bindings-and-formats.md#chart-number-format)。数值轴默认在轴顶显示非百分比单位，左轴与刻度数字右对齐、右轴左对齐；百分号跟随每个刻度值（如 `10%`、`20%`），不单独显示在轴顶；横向图在数值轴末端显示，双轴分别处理。无格式与可信语义时默认两位小数，不隐式缩放为万；显式 `number` 保留原值，`compact-wan-0` 显式采用万单位。场景：`/pages/chart-number-format`、`/pages/chart-axis-unit`。

<a id="chart-series-visibility"></a>

## 系列条件显隐（6.89）

`props.series[].visibleWhen` 使用[展示条件](../conditions.md)，支持字段系列和常量系列；柱线组合中的柱和折线均适用。省略时始终具有展示资格。系列没有行上下文，不能引用 `row`；筛选器必须已声明且类型与操作匹配。单系列条件本身可作为筛选消费方，内联页面也能观察显隐效果。

```json
{
  "id": "trend",
  "type": "barChart",
  "layout": { "span": 12 },
  "data": { "main": "trend" },
  "props": {
    "categoryField": "month",
    "dualAxis": true,
    "series": [
      { "field": "sales", "label": "销售额", "kind": "bar", "axis": "primary" },
      {
        "field": "rate", "label": "达成率", "kind": "line", "axis": "secondary",
        "visibleWhen": { "filter": "scope", "part": "values", "op": "containsAny", "values": ["office"] }
      }
    ]
  }
}
```

示例需声明 `scope` 维度筛选器和 `trend` 数据源（`month` 为维度，`sales/rate` 为度量）；完整合法页面见 `/pages/chart-series-visibility`。

条件读取当前已应用的筛选状态和已有外部事实，错误、缺失和等待均不展示。条件不满足时系列、图例、悬浮提示和常驻标签同步消失，用户点击图例不能恢复被条件排除的系列；再次满足时自动恢复。原声明序、配色槽位、堆叠次序和高级 `echartsOption.series[]` 补丁对应关系保留。堆叠合计按当前可见系列重新计算。

没有可见系列使用的数值轴隐藏轴名、刻度和网格线；仍保留内部轴索引，避免其他系列绑定错轴。仅副轴仍在使用时独立绘制刻度和网格线。全部系列被隐藏时保留图表标题、容器及类别轴，不把展示投影当作源数据为空。

系列显隐与表格列显隐共用[按需取数规则](table.md#table-column-visibility)，不新增 Schema 字段。先合并共享消费者与执行依赖；普通单项 DQE 查询可从 `output_metrics` 移除无使用者的独立字符串指标，并同步本次请求字段映射。类别与分组维度始终保留，全部系列隐藏时仍可查询类别行集；可见常量系列继续沿类别行集重复取值。计算、关联、业务筛选、默认排序及其他组件依赖的指标保留，复杂查询保守保留完整输出。页面保存的查询定义、完整结果字段契约及筛选状态不变。重新显示按当前已应用筛选恢复读取，迟到旧响应不能覆盖新结果。PDF/PNG 使用导出捕获的条件与同一依赖规则；显示资格不能替代服务端授权。查询请求的合成验收入口 `/pages/conditional-query-demand`。

`joinAggregate` 还会按实际消费字段裁剪无使用者的关联值和独占依赖，具体边界见[按需关联计算](../compute.md#conditional-compute-demand)。仍被可见系列、共享消费者、排序或后续计算使用的依赖保持严格失败；期间不匹配不作为空结果处理。合成场景 `/pages/conditional-compute-demand`。

新条件仅可在 Schema 6.89 及以后声明，旧系列省略该字段时沿用原行为。本能力没有新增显示模式、轴显隐开关或脚本入口。

## 自定义展示单位

6.94 起系列可声明 `unit`，图例名称、数值标签与悬浮提示共用。声明、单位与缩放组合、缺失及导出规则见[展示单位](../field-bindings-and-formats.md#display-unit)。场景 `/pages/chart-table-unit`。

## 堆叠合计标签

`stacked: true` 配合 `showStackTotalLabels: true` 在每个类别显示当前系列的数值合计，包含负数扣分。标签锚定可见堆叠的外端，与柱体保持 8 CSS px 间距；正负混合时置于正值柱顶，显示值仍为含扣分的净合计；全负数置于负值外端，横向条形相应置于右侧或左侧。 用图例隐藏系列时，标签跟随当前可见柱段移动，合计仍使用该图表的全部有效系列（含负数扣分）；全部系列都隐藏时清除标签。无需声明额外的“总分”系列；未开启时不显示合计。`/pages/partner-health-interactions` 使用前端计算的合成得分，四类得分含负数风险扣分；业务 `/pages/partner-health` 的地区部和代表处图表均开启此配置。

<a id="bar-category-order"></a>

## 柱图按字段排序（6.132）

普通柱图（含并列、堆叠、横向）可选配 `props.order`。两个属性同时声明，例如 `"order": { "field": "totalCount", "direction": "desc" }`。 `field` 是 `data.main` 结果字段契约中的标量字段 ID，可引用维度、度量或计算产出的字段，允许仅用于排序。`direction` 取 `asc` 或 `desc`。预测变体和显式柱线组合不使用该属性。旧版本或无效字段在 `props.order` 对应位置报错。

运行时在前端对供图表使用的结果行排序，再应用类别缩放窗口。排序使用原始字段值，空值始终排末尾，同值保持数据源行序。纵向从左到右、横向从上到下读取排序结果。省略 `order` 时按数据源行序绘制。共享数据源的其他组件可各自展示自己的行序。若数据源只返回部分结果，排序范围为已返回且供图表使用的行。

按堆叠总数排序时，让查询返回总数字段，或用 [`sumFields`](../compute.md) 在前端计算总数，图表的 `series` 继续声明各段字段。新数据到达后按指定字段重排，图例显隐时排序仍取同一字段。类别轴、系列、标签、点击动作及 PDF/PNG 使用同一行序。合成入口 `/pages/bar-category-order` 并排展示总数降序、维度升序和数据源行序。


页面协议 6.151。结构真源为本册[schema.json](../schema.json)，SHA256 `df5cb028ca95522d3c431c2e28c3e83015235eeb5e4403b60449649592382031`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e74"></a>

### `@barChartComponent`

Schema位置：`#/definitions/barChartComponent`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["id","type","layout","data","props"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f6964"></a>

### `@barChartComponent.id`

Schema位置：`#/definitions/barChartComponent/properties/id`。目标：[#/definitions/componentId](../sections-and-layout.md#schema-232f646566696e6974696f6e732f636f6d706f6e656e744964)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/componentId | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 稳定标识符；唯一性范围由所属页面、分区、组件或字段空间决定。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f76697369626c655768656e"></a>

### `@barChartComponent.visibleWhen`

Schema位置：`#/definitions/barChartComponent/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@barChartComponent.visibleWhen · allOf[0]`

Schema位置：`#/definitions/barChartComponent/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](../conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f74797065"></a>

### `@barChartComponent.type`

Schema位置：`#/definitions/barChartComponent/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="barChart" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "barChart" | 用于选择@barChartComponent.type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f6c61796f7574"></a>

### `@barChartComponent.layout`

Schema位置：`#/definitions/barChartComponent/properties/layout`。目标：[#/definitions/componentLayout](../sections-and-layout.md#schema-232f646566696e6974696f6e732f636f6d706f6e656e744c61796f7574)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/componentLayout | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控布局声明。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f64617461"></a>

### `@barChartComponent.data`

Schema位置：`#/definitions/barChartComponent/properties/data`。目标：[#/definitions/mainData](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6d61696e44617461)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/mainData | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 组件数据槽与页面数据源的显式关联。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f7073"></a>

### `@barChartComponent.props`

Schema位置：`#/definitions/barChartComponent/properties/props`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | required=["categoryField","series"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 组件的受控呈现配置。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f7469746c65"></a>

### `@barChartComponent.props.title`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/title`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 展示标题；是否必需由此处Schema分支决定，不能推断为空时的行为。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f7469746c652f616c6c4f662f30"></a>

### `@barChartComponent.props.title · allOf[0]`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/title/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f656d7074794265686176696f72"></a>

### `@barChartComponent.props.emptyBehavior`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/emptyBehavior`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["default","showConstants"] | Schema未设默认；装配/运行时默认见语义说明 | 图表级空数据策略；只作用于成功空结果，不把错误或加载中当成空结果。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "default" | 沿用原有空数据呈现；空数据源不显示常量数值。 |
| "showConstants" | 成功空结果时允许显示具备必要上下文的常量；不伪造类别和地域。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f656368617274734f7074696f6e"></a>

### `@barChartComponent.props.echartsOption`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/echartsOption`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 6.32 高级呈现 JSON；仅显式需求时使用，保护数据、结构与交互，异常单次回退且诊断仅console。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f656368617274734f7074696f6e2f616c6c4f662f30"></a>

### `@barChartComponent.props.echartsOption · allOf[0]`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/echartsOption/allOf/0`。目标：[#/definitions/chartOption](../chart-option.md#schema-232f646566696e6974696f6e732f63686172744f7074696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/chartOption | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f76617269616e74"></a>

### `@barChartComponent.props.variant`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/variant`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | const="reportForecast" | Schema未设默认；装配/运行时默认见语义说明 | 此组件支持的受控呈现变体，不能跨类型复用枚举。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "reportForecast" | 用于选择@barChartComponent.props.variant分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f63617465676f72794669656c64"></a>

### `@barChartComponent.props.categoryField`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/categoryField`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 类别维度字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f7365726965734669656c64"></a>

### `@barChartComponent.props.seriesField`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/seriesField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 按维度取值将长表动态拆分为多个柱系列；声明时 series 仅允许 1 个字段度量且不支持双轴/混合/均值/预测/order |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f7365726965734669656c642f616c6c4f662f30"></a>

### `@barChartComponent.props.seriesField · allOf[0]`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/seriesField/allOf/0`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6f72646572"></a>

### `@barChartComponent.props.order`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/order`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["field","direction"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 按 main 数据槽的结果字段排序类别，省略时沿用数据源行序 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6f726465722f70726f706572746965732f6669656c64"></a>

### `@barChartComponent.props.order.field`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/order/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6f726465722f70726f706572746965732f646972656374696f6e"></a>

### `@barChartComponent.props.order.direction`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/order/properties/direction`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["asc","desc"] | Schema未设默认；装配/运行时默认见语义说明 | 类别次序，asc 升序，desc 降序，空值均排末尾。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "asc" | 按原始可比较值升序，缺值仍排尾。 |
| "desc" | 按原始可比较值降序，缺值仍排尾。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f736572696573"></a>

### `@barChartComponent.props.series`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/series`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 图表序列及角色/字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f7365726965732f6974656d73"></a>

### `@barChartComponent.props.series[]`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/series/items`。目标：[#/definitions/barChartSeries](../components/barChart.md#schema-232f646566696e6974696f6e732f6261724368617274536572696573)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/barChartSeries | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274536572696573"></a>

### `@barChartSeries`

Schema位置：`#/definitions/barChartSeries`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f30"></a>

### `@barChartSeries · anyOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f6669656c64"></a>

### `@barChartSeries · anyOf[0].field`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/field`。目标：[#/definitions/fieldBinding](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f6669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/fieldBinding | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f76616c7565"></a>

### `@barChartSeries · anyOf[0].value`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 本分支可选 | not={} | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f76616c75652f6e6f74"></a>

### `@barChartSeries · anyOf[0].value · not`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/value/not`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f746f6f6c746970"></a>

### `@barChartSeries · anyOf[0].tooltip`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/tooltip`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["colorRule"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 悬浮提示中该字段系列的数值呈现 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f746f6f6c7469702f70726f706572746965732f636f6c6f7252756c65"></a>

### `@barChartSeries · anyOf[0].tooltip.colorRule`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/tooltip/properties/colorRule`。目标：[#/definitions/colorRule](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f636f6c6f7252756c65)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/colorRule | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 数字展示位置的显式颜色规则，只支持number/money；与旧染色声明互斥。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f6c6162656c"></a>

### `@barChartSeries · anyOf[0].label`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f6c6162656c2f616c6c4f662f30"></a>

### `@barChartSeries · anyOf[0].label · allOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/label/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f76697369626c655768656e"></a>

### `@barChartSeries · anyOf[0].visibleWhen`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@barChartSeries · anyOf[0].visibleWhen · allOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](../conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f756e6974"></a>

### `@barChartSeries · anyOf[0].unit`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 系列展示单位：图例名称、数值标签及悬浮提示共用；不执行缩放 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f756e69742f616c6c4f662f30"></a>

### `@barChartSeries · anyOf[0].unit · allOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/unit/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f6b696e64"></a>

### `@barChartSeries · anyOf[0].kind`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["bar","line"] | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "bar" | 柱系列。 |
| "line" | 线系列。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f61786973"></a>

### `@barChartSeries · anyOf[0].axis`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/axis`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["primary","secondary"] | Schema未设默认；装配/运行时默认见语义说明 | 显式柱线系列使用 primary 或 secondary 坐标轴。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "primary" | 主坐标轴。 |
| "secondary" | 次坐标轴。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f726f6c65"></a>

### `@barChartSeries · anyOf[0].role`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/role`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["actual","forecast"] | Schema未设默认；装配/运行时默认见语义说明 | 维度、度量或明细等受控字段角色。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "actual" | 实际值序列角色。 |
| "forecast" | 预测值序列角色。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f737461636b4f72646572"></a>

### `@barChartSeries · anyOf[0].stackOrder`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/stackOrder`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "integer" | 本分支可选 | minimum=-9007199254740991; maximum=9007199254740991 | Schema未设默认；装配/运行时默认见语义说明 | 堆叠序列的受控顺序。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f6d61726b6572436f6c6f7252756c65"></a>

### `@barChartSeries · anyOf[0].markerColorRule`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/markerColorRule`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 仅字段折线系列可声明，按原始值选择圆点颜色 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f6d61726b6572436f6c6f7252756c652f616c6c4f662f30"></a>

### `@barChartSeries · anyOf[0].markerColorRule · allOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/markerColorRule/allOf/0`。目标：[#/definitions/markerColorRule](../components/barChart.md#schema-232f646566696e6974696f6e732f6d61726b6572436f6c6f7252756c65)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/markerColorRule | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61726b6572436f6c6f7252756c65"></a>

### `@markerColorRule`

Schema位置：`#/definitions/markerColorRule`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["negative","nonNegative"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 折线圆点按原始数值小于零或大于等于零着色 |

<a id="schema-232f646566696e6974696f6e732f6d61726b6572436f6c6f7252756c652f70726f706572746965732f6e65676174697665"></a>

### `@markerColorRule.negative`

Schema位置：`#/definitions/markerColorRule/properties/negative`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["red","green"] | Schema未设默认；装配/运行时默认见语义说明 | 原始值小于零时的圆点颜色 |

| 允许值 | 解释与适用条件 |
|---|---|
| "red" | 统一主题的红色，业务含义由当前声明确定。 |
| "green" | 统一主题的绿色，业务含义由当前声明确定。 |

<a id="schema-232f646566696e6974696f6e732f6d61726b6572436f6c6f7252756c652f70726f706572746965732f6e6f6e4e65676174697665"></a>

### `@markerColorRule.nonNegative`

Schema位置：`#/definitions/markerColorRule/properties/nonNegative`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["red","green"] | Schema未设默认；装配/运行时默认见语义说明 | 原始值等于零或大于零时的圆点颜色 |

| 允许值 | 解释与适用条件 |
|---|---|
| "red" | 统一主题的红色，业务含义由当前声明确定。 |
| "green" | 统一主题的绿色，业务含义由当前声明确定。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f302f70726f706572746965732f616767726567617465"></a>

### `@barChartSeries · anyOf[0].aggregate`

Schema位置：`#/definitions/barChartSeries/anyOf/0/properties/aggregate`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | const="avg" | Schema未设默认；装配/运行时默认见语义说明 | 对当前图表全部有效字段值求算术平均，并在每个类别显示同一均值柱；0参与、空值跳过 |

| 允许值 | 解释与适用条件 |
|---|---|
| "avg" | 以该字段当前全部有效图表输入值求算术均值，各类别展示同一结果。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f31"></a>

### `@barChartSeries · anyOf[1]`

Schema位置：`#/definitions/barChartSeries/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["value"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f6669656c64"></a>

### `@barChartSeries · anyOf[1].field`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 本分支可选 | not={} | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f6669656c642f6e6f74"></a>

### `@barChartSeries · anyOf[1].field · not`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/field/not`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 开放JSON | 条件结构 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f76616c7565"></a>

### `@barChartSeries · anyOf[1].value`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f76616c75652f616e794f662f30"></a>

### `@barChartSeries · anyOf[1].value · anyOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/value/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f76616c75652f616e794f662f31"></a>

### `@barChartSeries · anyOf[1].value · anyOf[1]`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/value/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "null" | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f666f726d6174"></a>

### `@barChartSeries · anyOf[1].format`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/format`。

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

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f756e6974"></a>

### `@barChartSeries · anyOf[1].unit`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/unit`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 系列展示单位：图例名称、数值标签及悬浮提示共用；不执行缩放 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f756e69742f616c6c4f662f30"></a>

### `@barChartSeries · anyOf[1].unit · allOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/unit/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f63757272656e6379"></a>

### `@barChartSeries · anyOf[1].currency`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/currency`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["CNY","USD"] | Schema未设默认；装配/运行时默认见语义说明 | 货币语义声明，不负责汇率换算。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "CNY" | 静态人民币金额，基本单位元。 |
| "USD" | 静态美元金额，基本单位美元；没有隐式汇率换算。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f6d697373696e6754657874"></a>

### `@barChartSeries · anyOf[1].missingText`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/missingText`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1; maxLength=100 | Schema未设默认；装配/运行时默认见语义说明 | 当前取值缺失时显示的文字，不生成业务值。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f6c6162656c"></a>

### `@barChartSeries · anyOf[1].label`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f6c6162656c2f616c6c4f662f30"></a>

### `@barChartSeries · anyOf[1].label · allOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/label/allOf/0`。目标：[#/definitions/textValue](../params-and-text-values.md#schema-232f646566696e6974696f6e732f7465787456616c7565)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/textValue | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f76697369626c655768656e"></a>

### `@barChartSeries · anyOf[1].visibleWhen`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/visibleWhen`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 节点展示条件；只受自身与祖先约束，子项不反推父级。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f76697369626c655768656e2f616c6c4f662f30"></a>

### `@barChartSeries · anyOf[1].visibleWhen · allOf[0]`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/visibleWhen/allOf/0`。目标：[#/definitions/condition](../conditions.md#schema-232f646566696e6974696f6e732f636f6e646974696f6e)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/condition | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f6b696e64"></a>

### `@barChartSeries · anyOf[1].kind`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/kind`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["bar","line"] | Schema未设默认；装配/运行时默认见语义说明 | 判别结构分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "bar" | 柱系列。 |
| "line" | 线系列。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f61786973"></a>

### `@barChartSeries · anyOf[1].axis`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/axis`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["primary","secondary"] | Schema未设默认；装配/运行时默认见语义说明 | 显式柱线系列使用 primary 或 secondary 坐标轴。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "primary" | 主坐标轴。 |
| "secondary" | 次坐标轴。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f726f6c65"></a>

### `@barChartSeries · anyOf[1].role`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/role`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["actual","forecast"] | Schema未设默认；装配/运行时默认见语义说明 | 维度、度量或明细等受控字段角色。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "actual" | 实际值序列角色。 |
| "forecast" | 预测值序列角色。 |

<a id="schema-232f646566696e6974696f6e732f62617243686172745365726965732f616e794f662f312f70726f706572746965732f737461636b4f72646572"></a>

### `@barChartSeries · anyOf[1].stackOrder`

Schema位置：`#/definitions/barChartSeries/anyOf/1/properties/stackOrder`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "integer" | 本分支可选 | minimum=-9007199254740991; maximum=9007199254740991 | Schema未设默认；装配/运行时默认见语义说明 | 堆叠序列的受控顺序。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f737461636b6564"></a>

### `@barChartComponent.props.stacked`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/stacked`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 启用堆叠呈现。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f726f756e646564"></a>

### `@barChartComponent.props.rounded`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/rounded`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控圆角呈现。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f73686f775365676d656e744c6162656c73"></a>

### `@barChartComponent.props.showSegmentLabels`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/showSegmentLabels`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示堆叠分段标签。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f73686f77537461636b546f74616c4c6162656c73"></a>

### `@barChartComponent.props.showStackTotalLabels`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/showStackTotalLabels`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显示堆叠总量标签。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f686f72697a6f6e74616c"></a>

### `@barChartComponent.props.horizontal`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/horizontal`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 使用横向图表方向。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f6475616c41786973"></a>

### `@barChartComponent.props.dualAxis`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/dualAxis`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控双轴呈现。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f63617465676f72794c6162656c73"></a>

### `@barChartComponent.props.categoryLabels`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/categoryLabels`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 类别轴名称展示策略；all保留完整类别，不抽样或默认窗口。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f63617465676f72794c6162656c732f616c6c4f662f30"></a>

### `@barChartComponent.props.categoryLabels · allOf[0]`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/categoryLabels/allOf/0`。目标：[#/definitions/categoryLabels](../field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f63617465676f72794c6162656c73)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/categoryLabels | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f73686f7756616c75654c6162656c73"></a>

### `@barChartComponent.props.showValueLabels`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/showValueLabels`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "boolean" | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 为每个有效柱值或折线节点常驻显示格式化数字；与旧标签开关互斥。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f616374696f6e73"></a>

### `@barChartComponent.props.actions`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/actions`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| allOf交集 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 组件受控交互动作集合。 |

<a id="schema-232f646566696e6974696f6e732f6261724368617274436f6d706f6e656e742f70726f706572746965732f70726f70732f70726f706572746965732f616374696f6e732f616c6c4f662f30"></a>

### `@barChartComponent.props.actions · allOf[0]`

Schema位置：`#/definitions/barChartComponent/properties/props/properties/actions/allOf/0`。目标：[#/definitions/actions](../actions-and-navigation.md#schema-232f646566696e6974696f6e732f616374696f6e73)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/actions | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

## 语义规则与反例（生成）

- `bar-forecast-boundary`：实际 / 预测系列不得跨越采集时间所在月。反例：[forecast-before-captured-month](../errors/forecast-before-captured-month.json)、[actual-after-captured-month](../errors/actual-after-captured-month.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `query-dimension-measures`：6.56 DQE output_dims 中的现成数值显式作为页面度量，不改变查询与行粒度。反例：[dimension-measure-version](../errors/dimension-measure-version.json)、[dimension-measure-legacy](../errors/dimension-measure-legacy.json)、[dimension-measure-time-qualified-version](../errors/dimension-measure-time-qualified-version.json)、[dimension-measure-nonnumeric](../errors/dimension-measure-nonnumeric.json)、[dimension-number-not-series](../errors/dimension-number-not-series.json)、[dimension-measure-not-collapsible](../errors/dimension-measure-not-collapsible.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `bar-series-average`：同一图表的当前值和前端均值字段系列，保留原类别及版本边界。反例：[bar-average-old-version](../errors/bar-average-old-version.json)、[bar-average-category-removed](../errors/bar-average-category-removed.json)、[bar-average-stacked](../errors/bar-average-stacked.json)、[bar-average-line](../errors/bar-average-line.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `bar-line-marker-color`：柱线组合的字段折线圆点按原始数值正负着色。反例：[bar-line-marker-color-old-version](../errors/bar-line-marker-color-old-version.json)、[bar-line-marker-color-on-bar-series](../errors/bar-line-marker-color-on-bar-series.json)、[bar-line-marker-color-unknown-color](../errors/bar-line-marker-color-unknown-color.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `bar-category-order`：普通柱图按结果字段和方向排序类别，兼容省略 order 的页面。反例：[bar-category-order-old-version](../errors/bar-category-order-old-version.json)、[bar-category-order-unknown-field](../errors/bar-category-order-unknown-field.json)、[bar-category-order-invalid-direction](../errors/bar-category-order-invalid-direction.json)、[bar-category-order-on-forecast](../errors/bar-category-order-on-forecast.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `chart-tooltip-color-rule`：6.134 柱图和折线图字段系列的悬浮提示数值着色。反例：[chart-tooltip-color-before-version](../errors/chart-tooltip-color-before-version.json)、[chart-tooltip-color-nonnumeric](../errors/chart-tooltip-color-nonnumeric.json)、[chart-tooltip-color-invalid-color](../errors/chart-tooltip-color-invalid-color.json)、[chart-tooltip-color-constant](../errors/chart-tooltip-color-constant.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [最小组件](../examples/component-barChart.json)：独立完整页面，保留必要语义依赖。
- [reportForecast](../examples/component-barChart-reportForecast.json)：独立完整页面，保留必要语义依赖。
- [forecast-page](../examples/forecast-page.json)：完整合法页面；查询仅为静态契约证据。
- [stored-count-measures](../examples/stored-count-measures.json)：完整合法页面；查询仅为静态契约证据。
- [chart-constant-values-page](../examples/chart-constant-values-page.json)：完整合法页面；查询仅为静态契约证据。
- [chart-constant-branches](../examples/chart-constant-branches.json)：完整合法页面；查询仅为静态契约证据。
- [dual-axis-alignment](../examples/dual-axis-alignment.json)：完整合法页面；查询仅为静态契约证据。
- [chart-series-visibility](../examples/chart-series-visibility.json)：完整合法页面；查询仅为静态契约证据。
- [chart-table-unit](../examples/chart-table-unit.json)：完整合法页面；查询仅为静态契约证据。
- [sdt-period-aggregation](../examples/sdt-period-aggregation.json)：完整合法页面；查询仅为静态契约证据。
- [bar-line-marker-color](../examples/bar-line-marker-color.json)：完整合法页面；查询仅为静态契约证据。
- [bar-category-order](../examples/bar-category-order.json)：完整合法页面；查询仅为静态契约证据。
- [chart-tooltip-color-rule](../examples/chart-tooltip-color-rule.json)：完整合法页面；查询仅为静态契约证据。
- [chart-customer-series](../examples/chart-customer-series.json)：完整合法页面；查询仅为静态契约证据。
- [conditional-compute-demand](../examples/conditional-compute-demand.json)：完整合法页面；查询仅为静态契约证据。

局部片段提取自[完整页面](../examples/component-barChart.json)的`#/sections/0/components/0`；此片段依赖完整页面的数据源/字段，不能单独作为页面校验。

```json
{
  "id": "left-card-chart",
  "type": "barChart",
  "layout": {
    "span": 12
  },
  "data": {
    "main": "usage"
  },
  "props": {
    "categoryField": "month",
    "series": [
      {
        "field": "tokens",
        "label": "用量"
      }
    ]
  }
}
```


## 联合分支见证（生成）

- `#/definitions/barChartSeries/anyOf/0`：[合法完整页面](../examples/component-barChart.json)，JSON Pointer `#/sections/0/components/0/props/series/0`。
- `#/definitions/barChartSeries/anyOf/1`：[合法完整页面](../examples/chart-constant-values-page.json)，JSON Pointer `#/sections/0/components/1/props/series/1`。
- `#/definitions/barChartSeries/anyOf/1/properties/value/anyOf/0`：[合法完整页面](../examples/chart-constant-values-page.json)，JSON Pointer `#/sections/0/components/1/props/series/1/value`。
- `#/definitions/barChartSeries/anyOf/1/properties/value/anyOf/1`：[合法完整页面](../examples/chart-constant-branches.json)，JSON Pointer `#/sections/0/components/0/props/series/0/value`。
