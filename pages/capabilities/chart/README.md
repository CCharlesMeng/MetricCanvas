# pages/capabilities/chart

## 长表动态多系列 `seriesField`（6.148）

入口 `/pages/chart-series-field`（内联合成数据，无需 DQE）。展示单源长表在 `lineChart` 与 `barChart` 中通过 `props.seriesField` 动态去重横轴并拆分为多系列：多线折线图自动按 `month` 去重、按 `product` 拆出 3 条曲线并在 `2026-02` 为缺失的产品 C 补 `null`；下方左右两张柱图分别验证分组柱与堆叠柱（含柱顶合计数与图例切换）。

## 悬浮提示数字着色（6.134）

<!-- example-guide: task=chart-tooltip-color-rule; page=charts-presentation-and-series; components=tipc-bar,tipc-line,tipc-mixed; verified=structure,browser -->

启动 `pnpm dev:playground` 后打开 `/pages/charts-presentation-and-series`。三图使用相同的内联合成数据。移植时把 `tooltip.colorRule` 放入需要着色的字段系列，颜色方向按指标含义配置。

柱图悬停 1 月时，同比 `+8.5%` 和环比 `-3.2%` 均为绿，悬停 2 月时两者均为红。折线图悬停 3 月时，同比 `0%` 用普通文字色，环比 `0%` 按固定规则为红色。1 月占比变化舍入到 `0P`，4 月显示「暂无同比」，两者均用普通文字色。柱线组合图的客户数使用普通文字色，同比正值为绿、负值为红。

## 柱图按字段排序（6.132）

<!-- example-guide: task=bar-category-order; page=charts-presentation-and-series; components=by-total,by-region,source-order; verified=structure,browser,export -->

复用用途：按未绘制的合计字段降序排列堆叠柱，或按维度升序排列横向柱图。

参考对象：`/pages/charts-presentation-and-series` 的 `by-total` 按计算字段 `totalCount` 降序，`by-region` 按 `region` 升序，`source-order` 沿用数据源行序。

移植边界：将 `order.field` 绑定目标图表 `data.main` 的结果字段。业务总数可由查询返回或复用 `sumFields`，各分段字段继续绑定到 `series`。示例数据为内联合成数据。

可观察预期与环境：运行 `pnpm dev:playground`，打开 `/pages/charts-presentation-and-series`，无需 DQE 或 URL 参数。总数降序为 B、A、C、E、D，B 与 A 同值保留原序，E 为零，D 为空。点击首柱打开 B 区明细。切换「已签」图例后仍按该顺序显示。横向图从上到下为 A、B、C、D、E，未配置排序的对照图保持 C、B、D、A、E。

兼容读取验收：将本目录的 `charts-presentation-and-series.json` 复制到 Playground 的 `/preview`，只把 `schemaVersion` 改为 `6.131`。总数柱图仍按 B、A、C、E、D 排序，左侧显示「可预览，发布前需修复」，开发者控制台记录 `PAGE_SCHEMA_CAPABILITY_FLOOR`。将 `by-total.props.order.field` 改为 `missing-field`，预览停止渲染并报告该字段路径。改回原值和版本后恢复合法状态。

## 客户分类组合系列与页头联动

<!-- example-guide: task=customer-category-series; page=ioc-header-controls-and-map; components=page-header,sales-chart,sales-detail; verified=structure,browser -->

复用用途：四个横轴类别、每组华为 NA 与商业客户两根柱子；页头多选客户分类后，各系列只统计自身口径与用户选择的交集。适用于同单位、可加总指标；比率、均值、去重数需要独立核对统计口径。

参考对象：`/pages/ioc-header-controls-and-map` 的 `header` 认领 `customer-category`；`customer-sales` 的查询绑定 `客户级别`，输出 `大区 × 客户级别` 分组金额；`pivot` 分别取四种客户分类，`sumFields` 仅合计卓越、核心、战略。`sales-chart` 和 `sales-detail` 共用此源。`pivot` 的类别候选列表为择一，不是多类别合计。

移植边界：将大区、客户级别、合成签约金额及业务分类值替换为真实查询契约；保留查询筛选、转列、求和与字段绑定的完整关系。页头筛选不覆盖系列成员定义；不要将同字段静态条件与动态绑定叠写后假定自动求交集。`sumFields.onMissing:"ignore"` 保留全部缺项为 null，部分缺项不阻断其余项，真实 0 不变。

可观察预期与环境：运行 `pnpm --filter playground dev --host 127.0.0.1 --port 5183`，打开 `/pages/ioc-header-controls-and-map`。无需真实 DQE、鉴权或 Sim；页面与合成 Adapter 共用正式查询、计算和渲染路径。按华东、华南、华北、西部顺序，默认华为 NA 为 `[200,160,120,70]`、商业客户为 `[80,120,100,60]`；选择战略后华为 NA 为 `[40,30,20,0]`，商业客户全部 `—`；再选商业客户恢复商业柱值，华为 NA 仍为战略值；只选商业客户时华为 NA 全部 `--`；清空恢复默认。支持 URL `?customer-category=战略`，`?state=empty` 展示空结果，`?state=error` 注入查询失败。浏览器验证实际 ECharts 四个类别与两个系列、页头交互、编码请求、零与缺失及窄屏；合成执行回归覆盖卓越＋核心及失败，不代表真实服务、导出或线上部署已验收。

<a id="bar-line-marker-color"></a>

## 折线圆点按数值正负着色（6.128）

<!-- example-guide: task=bar-line-marker-color; page=charts-presentation-and-series; components=change-chart; verified=structure -->

示例 `/pages/charts-presentation-and-series` 使用内联合成数据。运行 `pnpm dev:playground` 后打开页面，无需 URL 参数或 DQE。

参考 `change-chart.props.series[]` 的「环比」字段折线系列。负值与微小负值的圆点为红色，零与正值为绿色；缺失处折线断开且无圆点。悬浮「微小负值」，它格式化为零，圆点按原始值仍为红色。折线和柱不随圆点变色。两项颜色可以互换，适用于同类柱线组合的字段折线系列。

将 `nonNegative` 改成 `blue`，或将规则移到柱系列，页面校验应报错。将版本改为 6.127，应提示该规则需要 6.128。

## 其他图表示例

页面由 JSON 自动发现。本文件仅记录使用说明，不参与渲染或注册。

固定基线与查询排序的共同场景为 `/pages/table-presentation-and-columns`；启动、操作、合成数据性质及证据边界见[表格场景说明](../table/README.md#查询默认方向与固定基线)。

## 独立全局均值（6.83）

入口 `/pages/charts-presentation-and-series`，使用 `charts-presentation-and-series.json`，Dashboard，全部数据为 Playground 合成网关，直接运行 `pnpm dev:playground` 即可，无需真实 DQE。

代表处源按地区部、月份、站点查询；独立均值源只绑定月份、站点，返回单行，再经 `joinAggregate.keys: []` 关联。每个代表处两根分组柱分别为实际值和全局均值，两条折线为同环比；下表提供同一结果字段的数值对照。

1. 默认甲/乙/丙代表处实际值 20%/12%/18%，三根均值柱均为15%。
2. 选东区，仅甲/乙保留，两根均值柱仍为15%；选西区丙为18%，均值仍为15%。
3. 月份选2026-11，当前代表处实际值与均值各加1；站点选海外再各加5，同一图中所有均值柱同步。
4. URL `?state=zero` 保留0%均值；`?state=empty` 均值留空，保留实际值与折线；`?state=duplicate` / `?state=error` 控制台记录失败，图表和表格显示空态，不展示伪均值。查询完整性及迟到取消由产品行为测试补充。

真实业务页需使用已经验真的均值指标查询，确认返回零行或单行；此演示不证明真实 DQE 指标、聚合或权限已接通。

## 地图着色、散点与层级筛选

入口：`/pages/report-filters-and-queries`；[页面 JSON](report-filters-and-queries.json)。

启动：`pnpm dev:playground` 与 `pnpm sim:dqe`，或 `pnpm dev:dqe`。

结合地图着色与散点展示区域指标，体验层级维度筛选和带参链接。

合成演示

初始行可预览；动态交互需仿真

1. 查看中国地图的区域颜色与散点叠加。
2. 启动本地 DQE Sim 后体验层级筛选，并查看说明文字中的带参链接。

地图展示与筛选取数分别由组件和查询绑定声明；示例不代表真实地理业务数据。

关键声明：`filters`, `sections[].components[].props.actions`, `sections[].components[].props.links`。

关联：[ioc-project-overview](../../business/dashboard/ioc/project/ioc-project-overview.json)。

关联：[demo](../layout/demo.json)。

## 独立筛选组件：四类图表与 URL 恢复

入口：`/pages/charts-presentation-and-series`；[页面 JSON](charts-presentation-and-series.json)。

启动：`pnpm dev:playground` 与 `pnpm sim:dqe`，或 `pnpm dev:dqe`。

四类图表均迁移为 filterGroup 组件；每组只刷新绑定的查询，保留原筛选值与独立作用范围。

合成演示

交互取数需本地仿真

1. 启动本地 DQE Sim，将订单切到海外，观察其他图和全区域对照不变。
2. 渠道切到欧洲查看空结果，再切回亚太；复制当前 URL 重新打开。

每张图使用独立筛选及查询；导出状态投影由行为测试覆盖，本页没有下载按钮。

关键声明：`filters`, `sections[].components[].props.components`, `dataSources.*.source.query.filterBindings`。

关联：[dashboard-period-filter](../filters/dashboard-period-filter.json)。

关联：[report-png-export](../export/report-png-export.json)。

## 图表高级呈现配置｜柱、线、饼图

入口：`/pages/report-filters-and-queries`；[页面 JSON](report-filters-and-queries.json)。

启动：`pnpm dev:playground`。

调整柱、线、饼图的高级呈现选项，对照声明顺序、标签模板和 PDF／PNG 导出。

合成演示

可直接体验

1. 查看三种图表的高级呈现配置，比较颜色、线形和半径。
2. 调整容器宽度，再体验 PDF／PNG 导出。

内联合成数据；数据与交互仍由正式属性负责，高级选项只扩展受控的呈现能力。

关键声明：`sections[].components[].props.echartsOption`。

关联：[report-png-export](../export/report-png-export.json)。

## 柱状图统一默认16px

入口：`/pages/charts-presentation-and-series`；[页面 JSON](charts-presentation-and-series.json)。

启动：`pnpm dev:playground`。

对照普通、分组、堆叠、横向、预测和混合柱系列的16px默认宽度，保留显式宽度覆盖。

内联合成数据

无需DQE或其他服务

1. 查看普通、分组、堆叠及横向图的柱宽，默认均为16px。
2. 报告预测与柱线混合图的柱系列同样为16px。
3. 最后一张显式配置32px，作为覆盖默认值的对照；缩窄窗口后默认柱宽保持16px。

只验证公共图表呈现默认值，数据为合成样例。

关键声明：`sections[].components[].props`。

关联：[ioc-header-demo](../ioc-header/business/ioc-header-demo.json)。

关联：[chart-echarts-option-page](report-filters-and-queries.json)。

## 图表配置项常量取值

入口：[chart-constant-values-page](charts-presentation-and-series.json)，路由 `/pages/charts-presentation-and-series`。从仓库根运行 `pnpm dev:playground`；也可给 Vite 显式指定端口。全部为合成 inline 数据，纯常量仪表没有页面数据源依赖，不访问真实 DQE。

观察：折线和柱线混合的“基线”恒为2，横向柱同值；堆叠合计包括常量段。饼/环图三个已有类别均取2；地图仅北京、上海、广东记录取2，显式 nameMap 匹配底图。地图 tooltip 和地域摘要同时显示常量目标与实际字段值。无数据源仪表显示2，mini显示0；空数据源默认仪表显示横杠，showConstants 仪表显示2。空横轴折线不补造类别。

移动到折线绘图区查看轴提示，点击图例隐藏/恢复基线。浏览器自动验收：`pnpm --filter playground exec playwright test tests/charts/chart-constant-values.browser.ts`。关键错误态和预测边界由运行态/协议测试覆盖；浏览器、导出、真实服务验收边界见主计划的实施结果。
## 饼图表格式图例

完整页面 `pie-table-legend`，入口 `/pages/charts-presentation-and-series`。执行 `pnpm dev:playground` 后访问，无需额外服务或 URL 参数。显式使用 Dashboard、复用统一页头；全部为内联合成数据，非真实客户数据。实际业务区间边界由查询结果提供。

1. 「默认顺序」示例（`stable`）右侧图例有客户数量/占比列头，无分割线；区间依次 0–25%、25–50%、50–75%、75–125%，数量 96、184、72、48，默认不按数量排序。
2. 数量变化图的输入行序反向、数量改为 210、20、90、80，`categoryOrder` 仍保持上述区间顺序和颜色；后续有左侧普通饼图、显式降序和升序、自定义部分区间顺序。
3. 悬停环形图扇区可查看数据。「整体居中」和「左侧图例」示例可以点击扇区查看详情。图例为只读展示。
4. 页首环形图外径 128px，环宽 12px，环外缘到右侧类别色点的间距为 56px。图例内部各列间隔 16px。缩窄容器可观察图例换行。固定容器宽度并加长图例列头，图例可以更早换到图形下方。左右图例在并排时按声明位置展示，换行后都位于图形下方。
5. 缺失数量示例只显示“真实零”“有效”，零合计示例保留“零客户”，自动占比显示“- -”。`stable` 绑定返回占比，其他图自动计算占比。
6. 在试验场修改 JSON：把图例列字段改成类别字段 `band`，或同时声明 `sort` 与 `categoryOrder`，应收到字段角色/互斥错误，恢复后可正常渲染。不能将表格式图例与 `compactRing` 或高级原生 `legend` 混用。

关键协议：`props.legend`、`props.sort`、`props.categoryOrder`、`props.labelLine`；正式能力从 6.64 引入。真实 DQE、权限、Relay 不在本组合成验收范围。可复现数据/交互均保存在页面 JSON 中；校验、浏览器与创作包证据见 `docs/evidence/pie-table-legend/acceptance.md`。

### 饼图与表格式图例整体居中

<!-- example-guide: task=pie-table-legend-centering; page=charts-presentation-and-series; components=execution-distribution,left-pie; verified=structure,browser -->

复用用途：在半宽卡片内将环形图与表格式图例作为一组居中，另一半宽卡片可放柱状图。

参考对象：页首 `execution-distribution` 使用 `ring: "58%"` 和右侧表格式图例，右手边是 `execution-by-interval`。`left-pie` 展示左侧布局。

移植边界：用目标页的类别和数值字段替换 `band`、`customers`。合成数据只用于演示，居中由组件按实际尺寸计算。

可观察预期与环境：启动 `pnpm dev:playground` 后访问 `/pages/charts-presentation-and-series`。在宽窗口检查环形图外缘至卡片左边与图例右边至卡片右边的留白相等。缩窄窗口，图例换到环形图下方并水平居中。页首环形图外径 128px，环宽 12px，右侧图例间距 56px，换行后上下间距 16px。点击扇区可打开详情。左侧实心饼图与图例整体居中，间距 16px。

### 图例列单位与对齐

同一 `/pages/charts-presentation-and-series` 的 `stable` 将客户数量列声明为 `unit: "家"`，未声明 align，显示 `96 家` 并保持右对齐。紧接的「列呈现」图将客户数量列居中、占比列左对齐；数量变化图则将客户数量列左对齐、占比列显式右对齐。列头和数据应同步对齐。「左侧图例」示例省略 unit/align，保持原有无单位、数值列右对齐；缺省不会自动把字段元数据里的单位附到数值后。零及缺失单位的细节由行为测试补充，未执行真实查询。

## 饼图图例数字着色（6.133）

<!-- example-guide: task=pie-legend-color-rule; page=charts-presentation-and-series; components=changes; verified=structure,browser,export -->

参考对象：`/pages/charts-presentation-and-series` 的 `changes` 环形图读取区域客户数、同比、环比和占比变化。运行 `pnpm dev:playground` 后可直接访问，使用内联合成数据。

移植时保留 `legend.type: "table"`，将字段列改绑到 main 数据槽的数值度量。为每列声明颜色方向，先确认百分数刻度及显示精度。自动占比列继续用 `value: "percentage"`。

华东的同比 `+8.5%` 和环比 `-3.2%` 均为绿，华北的同比 `-3.2%` 和环比 `+5.1%` 均为红。华南的同比、环比为普通文字色，固定红色列仍显示红色的 `0 家`。西南的缺失值与华东舍入后的 `0P` 用普通文字色。类别色点与扇区配色对应。PDF、PNG 静态导出使用相同的文字着色。

## 双轴刻度对齐与单套网格线

入口：`/pages/dual-axis-alignment`；[页面 JSON](dual-axis-alignment.json)。

启动：`pnpm dev:playground`。无需 URL 参数，无需 DQE 或其他服务；数据为内联合成样例。

1. 查看双轴柱图、双轴折线图与柱线混合图：左侧数量与右侧完成率的刻度位于相同高度，只显示主轴的一套水平网格线；百分号和混合图两侧单位保留。
2. 与单轴图比较，确认原有单轴行为保留。
3. 缩窄窗口，确认刻度仍对齐，轴标签不被裁切。

自动对齐可能扩展副轴范围；显式高级范围/间隔配置仍优先，边界和覆盖由真实 ECharts SVG 渲染测试验证。页面不代表真实业务取数。相关测试还覆盖正负值、全零、空数据、数据更新和尺寸变化。

验收记录：[双轴刻度对齐](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/dual-axis-alignment-20261027/README.md)。

## 柱线图数值格式

入口：`/pages/charts-presentation-and-series`；[页面 JSON](charts-presentation-and-series.json)。启动：`pnpm dev:playground`，无需 URL 参数或 DQE。

全部为内联合成数据。依次查看普通柱图、折线图、旧分段/合计标签、旧节点标签、预测柱图及混合图；鼠标悬浮在“正值”“零”“负值”上检查提示框。

- 默认场景的标签和悬浮提示分别显示 `12345.68`、`0`、`-2345.68`，数值轴默认非整数两位小数，不带隐式万单位。
- 继承场景显示 `1.2万`，显式 `number` 覆盖场景保留原值 `12345.6789`，轴刻度和提示框使用对应格式。
- “缺失”不绘制数值节点；图例中的 `2026` 保持名称文本。缺失提示文案、混合格式同轴回退及原始值不变由行为测试补充。
- 缩窄窗口后确认页面可读；检查显示不代表真实 DQE 或 Relay 验收。

旧页面依赖隐式万单位时需显式声明 `compact-wan-0`；既有显式格式不变。

### 饼图外围百分比标签

同一 `/pages/charts-presentation-and-series` 页面追加四张内联合成饼图，保留原柱线图对照；无需 URL 参数或其他服务。

1. 比较外围标签与表格式图例：甲显示 `1.25%`、乙显示 `98.8%`、有效零显示 `0%`，缺失不生成扇区。
2. 查看零合计饼图，外围显示“- -%”，与图例缺失语义一致；均分饼图的三个类别各显示 `33.3%`，不人为凑齐 100%。
3. 调整宽度，检查外围标签与图例仍可阅读；浏览器验收保留实际画布标签文字和宽窄屏截图。

外围派生占比固定使用 `percent-1`；图例列的显式格式仍只作用于该列，原数值格式不用于派生占比。高级显式标签覆盖和紧凑环图隐藏规则保持。

## 系列条件显隐（6.87）

入口 `/pages/charts-presentation-and-series`；[完整 JSON](charts-presentation-and-series.json)。无需 URL 参数，运行 `pnpm dev:playground` 即可。Dashboard 使用内联合成数据，IOC 页头位于首分区首组件，不依赖 DQE 或外部事实服务。

1. 默认“统计范围=代表处”且勾选“显示达成率”，组合图展示销售额柱、目标额线和达成率线，副轴为百分比；右侧单线对照也显示。
2. 取消“显示达成率”或改选“全球”，达成率线、对应图例和悬浮提示项一起消失，组合图副轴消失；销售额和目标额的数值、颜色、目标额虚线保持。右侧对照保留标题及容器。
3. 返回“代表处”并勾选后恢复原折线、图例、副轴及4px样式；重复切换不残留旧系列。仅条件满足时才能由原生图例控制系列。
4. PDF/PNG 以点击导出时的筛选条件冻结显隐；单元/集成测试补充常量、全隐藏、首系列隐藏后的副轴归属、外部事实缺失/等待/错误和非法引用。

非法来源可将 `series[2].visibleWhen` 的 filter 改为未声明 ID；非法行上下文使用 `{"row":"sales","op":"gt","value":1}`；旧版将 schemaVersion 改为6.85。校验应报系列条件路径错误。浏览器验证不代表真实 DQE/Relay、权限或部署已验收。
外围派生占比默认使用 `percent-adaptive`；图例列的显式格式仍只作用于该列，原数值格式不用于派生占比。高级显式标签覆盖和紧凑环图隐藏规则保持。

### 自定义展示单位

入口 `/pages/charts-presentation-and-series`，无需 URL 参数，明细为 inline 合成数据，汇总为完整 query 的合成 initial 快照。运行 `pnpm --filter playground dev --host 127.0.0.1 --port 5183` 后打开页面：柱图和折线单系列图例分别含“审批时长（天）”与“平均用时（天）”；数字标签及悬浮提示为“12.5 天”，混合图对照金额显示“2.5 万元”。表格时长含单位，零为“0 天”，缺失为“—”；置顶汇总为“10.5 天”。点击时长排序仍按原数值，点击导出表格后 Excel 保留原值并展示单位。饼图图例显示“12 家”。窄屏检查完整文字与表内滚动。该场景验证展示和本地导出，不证明真实 DQE/Relay。

整数单位组合：`chart-table-unit` 的零与负值分别显示 `0 天`、`-2 天`，小数 `12.5 天` 保留；图表标签、悬浮提示、表格与 Excel 同步。

空值字符验收：`/pages/charts-presentation-and-series` 的“缺失”行时长、金额、比率三个主单元格均为单个长横线 `—`（U+2014），不追加百分号或单位。图表悬浮提示使用同一符号。明细与汇总仍为合成数据。


## 数值轴单位统一

入口 `/pages/charts-presentation-and-series`，无需 URL 参数或数据服务，运行 `pnpm dev:playground`。页面使用 inline 合成数据，对照普通柱图、折线、双轴混合图、横向条形图、常量基线和高级覆盖。普通数字单位“天”、自适应计数“万人”、金额“万元”在数值轴末端水平显示，纵向左轴与刻度数字右对齐、右轴左对齐，单位与数字距离轴线相同，默认字号下单位与下方最高刻度数字的文字净距为16px；百分比直接显示在每个刻度后（如“10%”“20%”），轴顶不再单独显示“%”；横向数值轴的单位在右端，字节为“GB/s”。零和负值沿用同一轴的单位，5000人的刻度显示为0.5，轴顶为“万人”；数据及标签/提示的格式保持。最后一图显式覆盖为“定制天数”和带“天”的刻度，验证高级呈现优先。

切换页头“显示闭环率”，混合图副轴及其百分比刻度随系列隐藏、恢复；将窗口缩窄，单位不被裁切、页面无横向溢出。参考对象为本页六张图及其现有系列绑定，无需移植轴单位补丁。`apps/playground/tests/charts/chart-axis-unit.browser.ts` 直接消费本页，验证实际 ECharts 轴、系列显隐和宽窄屏；数值格式边界由 widgets 行为测试覆盖。本页不代表真实 DQE 或部署验收。
