# 折线图 lineChart

展示指标随时间或有序维度的变化趋势。适用于趋势、走势、按日/月变化、时间序列，以及同时间轴、同单位、同量级的多指标或多对象趋势合并对比。数据形状：一个 date/datetime/dimension 横轴字段 + 一个或多个 metric 字段；或横轴 dimension + `seriesField` 分类 dimension + 一个 metric 字段（长表多线）。

用于沿有序维度观察趋势；序列 measure 与横轴 dimension 显式绑定，不把随机类别顺序冒充时间趋势。

<a id="chart-series-field"></a>

## 长表动态多系列 `seriesField`（6.149）

单源长表按「时间维度 × 分类维度 → 度量」返回多行时，声明 `props.seriesField` 指向分类维度字段，引擎按 `xField` 首次出现顺序去重横轴、按 `seriesField` 首次出现顺序动态拆分为多条折线系列，某时间点缺少某系列时自动补 `null` 断线；同一 `(xField, seriesField)` 出现重复行时保留首个值并输出脱值控制台诊断告警。点击数据点仍精准回传 `(xField, seriesField)` 对应的原始行。

```json
{
  "xField": "month",
  "seriesField": "product",
  "series": [{ "field": "amount" }]
}
```

约束与护栏：
- `seriesField` 必须为 `dimension` 字段，且不得与 `xField` 相同；声明时 `series` 必须恰好包含 `1` 个字段度量系列，不支持多系列、常量系列或 `dualAxis: true`。
- **禁止在图表字段绑定上使用 `match`**（`match` 仅用于单值组件定位单行）；单源长表多线统一使用 `seriesField`（动态/静态分类均支持）或 `compute.pivot`（静态分类合并求和等场景）。
- 同时间轴、同单位、极值量级差 `< 10` 倍且系列数 `≤ 6` 时优先合并为单张多线折线图，不拆成多张单折线图；超过 `6` 条系列或量级差 `≥ 10` 倍时改用 Top 5 多线 + 明细表或拆图。6.147 及更早版本不得声明 `seriesField`。示例入口：`/pages/chart-series-field`。

## 双轴刻度与网格线

`dualAxis: true` 的双数值轴默认以主轴为基准，副轴通过 ECharts `alignTicks` 对齐刻度位置，只由主轴绘制网格线；两侧轴标签、字段展示格式和单位继续保留。柱图、折线图和柱线混合图采用同一策略，单轴沿用原默认行为。

自动对齐可能扩展副轴显示范围，不修改原始数据。已有 `props.echartsOption` 显式配置仍按高级扩展规则覆盖默认值；显式固定 `min`、`max`、`interval` 或关闭 `alignTicks` 时，刻度受该配置约束，不承诺继续自动对齐。

可观察场景：`/pages/dual-axis-alignment`，使用内联合成数据，包含双轴柱图、双轴折线图、柱线混合图与单轴对照；默认仅一套水平网格线，左右刻度位于相同高度。本次只调整呈现默认值，不新增页面字段或协议版本。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](../README.md)。

Dashboard 正文通过独立 [filterGroup](filterGroup.md) 组件声明筛选按钮组；需要同组放置时使用组合卡。图表本身不再声明 `props.filter`。迁移后的完整页面见 `chart-local-filter-page`。

6.134 起，字段系列可声明 `tooltip.colorRule`，在[悬浮提示](barChart.md#chart-tooltip-color-rule)里按正负或固定颜色显示数值。

6.32 的隐含高级入口 `props.echartsOption` 用于显式要求的 ECharts 呈现定制；普通创作优先使用上面的封闭属性。规则、保护路径、console 诊断与降级见[高级呈现扩展](../chart-option.md)。

## 常量取值（6.59）

本组件的数据配置项支持字段或常量来源，声明互斥、格式单位、空态和限制见[组件取值](../field-bindings-and-formats.md#chart-constant-values)。示例路由为 `/pages/chart-constant-values-page`。常量沿本组件原有行集或单值语义使用，不新增查询结果或业务身份。

## 数值格式

标签、悬浮提示及数值轴使用[统一数值格式规则](../field-bindings-and-formats.md#chart-number-format)。数值轴默认在轴顶显示非百分比单位，左轴与刻度数字右对齐、右轴左对齐；百分号跟随每个刻度值（如 `10%`、`20%`），不单独显示在轴顶，双轴分别处理。无格式与可信语义时默认两位小数，不隐式缩放为万；显式 `number` 保留原值，`compact-wan-0` 显式采用万单位。场景：`/pages/chart-number-format`、`/pages/chart-axis-unit`。

## 系列条件显隐（6.89）

`props.series[].visibleWhen` 与柱线组合共用[系列条件显隐](barChart.md#chart-series-visibility)：字段与常量系列都可使用，省略时沿用原行为。条件不满足时同步移除折线、图例和提示项，隐藏无可见系列使用的数值轴；其他系列继续保留原颜色、格式、轴归属及高级补丁。全部系列隐藏时保留标题和容器。无其他消费者或执行依赖的独立指标按同一规则停止取数，共享查询保留类别维度及必要依赖，重新显示按当前筛选恢复；不新增字段。完整内联合成入口 `/pages/chart-series-visibility`，查询输出验收入口 `/pages/conditional-query-demand`。

## 自定义展示单位

6.94 起系列可声明 `unit`，图例名称、数值标签与悬浮提示共用。声明、单位与缩放组合、缺失及导出规则见[展示单位](../field-bindings-and-formats.md#display-unit)。场景 `/pages/chart-table-unit`。
