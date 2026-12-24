# 数据获取与查询模型

**实例数据诊断（[ADR-0135](../0135-instance-data-inspection.md)）**　运行态、编辑态和 Embed 复用执行证据与实例读取器。当前失败以屏幕采纳为准，候选、试跑及导出独立记录。

**普通数值默认千分位（[ADR-0131](../0131-default-number-grouping-with-explicit-format-opt-out.md)）：** 用户确认旧页面随引擎使用分组默认，精度和原值保持，6.123新增ungrouped格式显式关闭；本次限定修订0051的既有字段语义兼容原则，不能援用零使用或作为其他语义变更的通用许可。

**近一年字段聚合（Schema 6.97）：** 普通指标查询可显式声明 `periodAggregation` 的业务分组及逐字段 sum/avg。统一数据执行层复用已定义的完整月度查询，取得十二个月结果后执行受控跨月聚合；这是既有“不自动折叠已返回数据”规则的显式授权扩展，不根据字段名或页面角色推断可加性。首版限 complete 普通查询及本地分页，不恢复独立计算数据集或任意 SQL。声明、限制和验收见[期间字段聚合](../../page-metadata/queries-and-bindings.md#period-aggregation)。

**表头参数初始化（[ADR-0130](../0130-table-header-parameters-seed-session-view.md)）：** 6.85 的 initialParam 仅声明实例初值，TableSession 拥有用户当前选择；allBehavior 显式区分全选值集合与不限。共享执行先归一化再检查组合成员，恢复空视图与清空不补初值，导出冻结当前视图。参数、视图和 DQE HTTP 形状不变；缺少视图证明的远程快照继续拒用。此条扩充0128，保持0108/0125约束。


**列头筛选默认值（[ADR-0128](../0128-table-header-filter-declared-defaults.md)）：** 6.82 的 select 列以 defaultValues 声明固定原始值；共享执行层在首次有效读取前转为既有表格视图，TableSession 拥有实际已提交状态。远程源须独占，本地完整结果按实例隔离；按需 pagedJoin 的默认排序与默认筛选须同成员。显式恢复的空视图保持清空，候选缺项不撤销条件；无视图证明的远程 initial/执行回执不复用。此条只扩充初始化意图，保持0108/0114/0125的执行与候选约束。

**期间比较查询分页（[ADR-0127](../0127-query-paged-period-comparison-and-row-computation.md)）：** 6.78复用按需pagedJoin，由当期业务行域选页、历史成员按本页键补查；组合数据源同层仅开放逐行delta/ratio，投影可按度量声明缺记录策略。SourceProgram拥有期间事实、预检和执行上下文；主查询决定totalCount，完整导出逐页补查，计算列不冒充全局排序筛选。局部扩展0108/0125的组合结果计算位置，保持0095完整跨源计算及0107普通结果绑定窗口语义。真实DQE另验。

**2026-10-29 组合表格结果容错裁决：** 用户确认页面与导出均允许缺项并显式 warning。本轮局部修订 ADR-0108/0121 的结果异常整轮失败边界，以及 ADR-0120 对组合查询内部结构失配的严格处理：按有界完整整理保留可用行、重复身份留首条，页面提示来源，Excel 附异常说明；普通 query/inline/持久化 initial、配置、权限、网络和资源规则保持。现行语义见[组合表格异常兼容](../../page-metadata/data-sources.md#table-result-recovery)，本地实施证据见[验收记录](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/table-data-recovery/result.md)。

**2026-11-03 按需补列空键兼容：** 复用现有结果告警，不新增 Schema；仅忽略当前页补充来源的空关联键行，保留有效主行与缺项策略。选页和主行域身份、原始数量、重复或范围外有效键、资源及执行错误仍严格，页面和完整导出均保留告警；不恢复完整整理。现行边界及合成入口见[按需组合分页](../../page-metadata/data-sources.md#按需组合查询分页676)。

**表格标量容错和独立汇总：** [ADR-0120](../0120-table-scalar-fallback-and-independent-pinned-row.md) 保留有效类型值与原文展示证据；计算、行键和查询输入不消费降级文本，结构及授权规则保持。中国区汇总独立查询，不依赖明细行域；两源共同条件显式绑定，地区选择不传给汇总。


> 演进链条最长、最容易读错现状的一组：从预定义指标到内嵌 DQE 查询定义，当前实际生效模型与版本策略。

**现成数值的页面角色（[ADR-0117](../0117-query-projections-and-page-measure-roles.md)）：** 自 6.56 起，DQE `output_dims` 中已存储的数值可显式声明为 `number/money + measure`，不改变查询与行粒度；不自动把数值维度提升为度量。图表仍消费度量，筛选目标仍由显式绑定决定，可加总性仍需单独授权。此条局部修订下文 ADR-0017 的输出位置与页面角色一一对应规则。

**表格候选规则（本仓实现及本地验收完成，真实接入待验）：** [ADR-0114](../0114-table-column-candidates-use-matching-results.md) 确认已有和新建表格统一从本表完整匹配结果取列候选，保留其他条件并仅排除自身表头条件，无 scope 开关；页面维度筛选器保持原语义。失配已选值保留，稳定值保留原始类型，首批不提供 null“空白”选项；保留 NO_PERMISSION 带非空数据消费，完整性另验。该决策局部修订 ADR-0086，并对 ADR-0051 的既有字段语义兼容规则作本次限定例外，不通过新主版本分流旧表格行为；下文一般版本策略仍约束其他变更。共享执行已在本仓实现并通过本地验收；真实 DQE 编码、权限和 Relay 接入仍待核验，不能从本地通过推断。

**查询预检的新裁决（[ADR-0091](../0091-query-validation-policy-and-public-semantic-projection.md)）：** 创作查询的可选语义严格校验默认关闭，按可信配置每批固定并可快速切换。宽松模式将可确定构造且已授权的能力证明不足交给 DQE 验证并返回警告；严格模式恢复预检。身份权限、结构、结果契约、真实执行和保存规则仍必需。发现须提供规范业务域、维度和时间能力；公共模块拥有通用语义投影，适配器只供给真实源事实及接线。此条部分修订下文 ADR-0032 的全量名称/取值闭集前置规则。


这是 37 份 ADR 里演进链条最长、也最容易读错现状的一组决策,按时间顺序梳理如下,**只有最后给出的"当前实际生效模型"可直接采信**:

1. `schemaVersion 2.0`([ADR-0011](../0011-derive-query-fields-from-catalog.md)、[ADR-0012](../0012-query-dp-and-verify-data-service-for-metric-fulfillment.md)):页面引用预定义指标/维度,`query` 字段由结构化查询 + 元数据目录解析,指标履约需要查 DP 并向数据服务验真。**已被 0014 完全取代。**
2. [ADR-0014](../0014-query-artifacts-replace-metrics.md):治理对象从"预定义指标"改为"可执行且可复现的查询"。此时的模型是页面只持有精确**查询执行引用**,不提交 SQL/DQE 原文,原文由服务端解析已验真的"查询产物"修订。
3. [ADR-0015](../0015-defer-cascading-data-source-input-semantics.md)(status: proposed):在"只提交查询执行引用"的前提下设计级联数据源语义,因找不到能覆盖实际后端能力的输入绑定方式,**保持提议状态,未实现**。
4. [ADR-0016](../0016-send-embedded-query-definitions.md):**推翻 0014 和 0015 "只提交查询执行引用,不得提交查询原文"的边界**,改为页面直接内嵌 DQE 查询定义(`{ language: "dqe", body }`),浏览器直接提交原文,服务端每次执行时校验权限与安全边界。"查询产物"作为独立修订资产的模型至此不再是当前实现。
5. [ADR-0017](../0017-page-schema-v3-hard-cutover.md):把 0016 的内嵌查询定义落地为 `schemaVersion: "3.0"`,一次性删除旧结构化查询、指标目录和指标履约的全部代码路径,字段角色改为 `dimension`/`measure`,新增 `queryField` 显式映射和 `filterBindings` 显式筛选绑定。
6. [ADR-0020](../0020-embedded-initial-rows-and-query-pagination.md):在 0017 的 `query` 数据源上补充可选的内嵌初始行(`source.initial`,字段键用 DQE 原始输出名)用于首屏免查询呈现,以及基于 DQE `order.offset/limit` 和 `total_count` 的查询分页。
7. [ADR-0026](../0026-controlled-nested-detail-fields.md):在不放开任意 JSON 的前提下,以 `recordList/detail` 支持项字段契约与查询字段映射均就地显式的一层嵌套明细。
8. [ADR-0028](../0028-controlled-semantic-html-detail-fields.md):对 DQE 已完成内容组合的明细,以 `semanticHtml/detail` 传递受控标签、文本和语义类;数据网关保持字符串不透明,显式前端消费者负责白名单解析、节点渲染和样式映射。
9. [ADR-0031](../0031-metrics-as-data-context-discovery-anchor.md) 与 [ADR-0032](../0032-authoring-time-query-verification.md):补齐查询**怎么被形成**这一段。指标以发现条目与口径锚点身份进入数据上下文快照(Schema 元数据升到 `1.1`,条目含业务名、别名、口径说明、单位、是否比率、**可加性与时间聚合方式**、可用维度与所属业务域),但不回到页面协议、不作为建页或问数的强制前置,0014 拒绝预定义指标的结论未被推翻;业务域只是路由标签,各域共用同一个数仓与同一个 DQE 执行环境,不产生第二套端点或凭据;发现层描述的是 DQE 语义面(中文指标名、维度名、维度取值域、时间粒度能力、指标维度可组合性)而非 ADS 物理表与字段,检索按名称/别名精确匹配加口径说明向量匹配的混合方式进行。创作期的操作对象是**取数单元**(业务语言描述的指标 × 维度 × 时间 × 筛选,暂命名),查询定义与结果字段契约是它经真实执行后的派生物;取数单元是随分析会话存在的创作期状态,不产生独立 id、修订与发布治理,因此不构成 ADR-0033 拒绝的第二个聚合根。任何进入页面文档的 `query` 数据源,其查询定义必须先经清单校验 → 真实执行 → 结果字段契约物化;闭集是**分层**的:指标名、维度名、维度取值与时间粒度必须取自数据上下文闭集,而 `output_metrics` 内嵌 `formula` 是**有意保留的开放面**,允许模型自由生成,代价由留痕、可加性校验与沉淀设闸承担而非事前禁止。契约的字段名来自真实执行输出,类型与语义来自数据上下文,不以样例值推断,`origin.md` 的"不从查询返回样例推断字段契约"继续成立。
10. [ADR-0033](../0033-suspend-dataset-runtime.md)(status: proposed):曾设计服务端**计算数据集**(Transform 层 join/lookup/group/timeAlign/rank + Compute 层 `ratio`/`pctChange`/`cagr` 等具名算子)来补齐 DQE 表达不了的 30%–40% 派生计算,**挂起**。挂起理由是它要求领域层出现第二个聚合根(实质修订 0006/0007)、它的 Transform 边界语义正是 0015 挂起的那一批、且其正确性依赖尚未在真实数据侧补齐的可加性与时间聚合方式。派生计算改由 DQE formula 承担;结论"不提供通用 `arithmetic`,只提供具名算子"被保留以备恢复。
11. [ADR-0034](../0034-graphql-rest-as-data-gateway-adapters.md):DQE 表达不了的取数场景经 GraphQL/REST **数据网关适配器**接入,组件与浏览器不得直连,0014 的"新增执行环境必须接入数据网关"原样适用。`query.language` 从字面量 `'dqe'` 升级为判别联合,`dqe` 分支形状不变、存量页面无需迁移;端点与凭据不进页面文档;响应到行集的摊平路径必须显式声明,不按样例推断。这些路径的发现面是操作名、参数与响应字段,需另备一份发现描述,缺失时只能人工建页。

12. [ADR-0044](../0044-first-class-metric-entries.md):补齐 0031 从未落地的那一半。指标条目成为**业务域级一等结构**(`schema.metrics`),不再是 `roleHints: ['measure']` 的字段,`roleHints` 闭集收窄为 `dimension | time`;可加性与时间聚合方式由 `description` 里的受控中文散文变为结构化闭集,`formatVersion` 一次性切到 `1.1`。可加性维持三档,但 `不可加` 的含义明确为"不得折叠已返回的数据行,可在目标粒度重新查询"(本仓的粒度变化在架构上永远是一次重新查询,不存在客户端折叠)。语义面投影 `SemanticSurfaceMetric` 的既有字段一个未动,故问数链路未受影响;可加性的**消费**留给 ADR-0039 的实现批次。

[ADR-0092](../0092-authoring-tolerance-and-turn-metadata-snapshots.md) 明确创作输入先吸收轻微展示偏差、查询与内容块局部失败隔离，最终页面仍严格合法；接入快照复用的 Adapter 在同一可信创作轮次内复用已发布元数据（完整或显式带缺口的可用部分；首次发布前仅补取失败 dataset 一次），新轮次或可信范围/配置变化重新读取，实时撤权仍由集成上下文和授权提供方负责。结果引用维持原轮次隔离，直接字符串映射合法，保存未知不重发。

**当前实际生效模型:** `query` 页面数据源直接内嵌 DQE 查询定义并可选内嵌首屏初始行,标量字段角色为 `dimension`/`measure`,受控的一层对象数组使用 `recordList/detail`,受控语义 HTML 使用 `semanticHtml/detail`,通过外层、必要时项级 `queryField` 以及 `filterBindings` 显式声明与外部协议的对应关系;页面数据源可另有封闭具名算子阶段,算子产出字段就地声明在同一份结果字段契约里但不带 `queryField`。不存在需要提前注册的预定义指标或独立版本化的"查询产物"资产;数据网关按查询定义分发执行并归一化返回,算子在归一化之后作用于行集。[ADR-0022](../0022-page-data-sources.md)(原编号 0008)记录的是这条演进链之前的"命名数据源 + `inline`/`query` 判别式取数"结构性基线,这部分结构仍然有效,但其正文对 `query` 字段模型和首查语义的具体描述已经过时,读它时必须结合本节时间线,不要单独采信。该 ADR 原先把"仅含 inline 数据源的页面"称为静态页面并禁止其 `filters` 与 action,**这条约束已按新不变量改写**:不变量是**交互必须在页面自己能观察到的状态上产生可见效果**,而不是"inline 页面不许有交互"。因此**仅内联页面**可以声明筛选器(含驱动地图下钻的层级维度筛选器)与 `navigate`,被拒的只有 `writeFilter`(没有生效查询可以响应它)与远程分页。

**`filterBindings` 补齐到 ADR-0050 闭集的五类,判据是消灭静默错数据。** [ADR-0050](../0050-filter-type-closure-and-hierarchical-dimensions.md) 把筛选器收成六类,但绑定侧长期只接住 `dimension` 与 `time`(且 `time` 硬限定对应 timeRange),另外三类在协议上写不出绑定;层级维度虽然在筛选状态里带了 `level`,查询侧却只有一个恒定 `queryField`。这两处漏接**都不表现为"不起作用"**:切到下层选值会发出「上层字段 + 下层取值」的谓词,上游照常返回、页面照常渲染、没有一处报错。[ADR-0084](../0084-hierarchical-filter-bindings-declare-a-query-field-per-level.md) 与 [ADR-0085](../0085-query-binding-targets-for-the-non-dimension-filter-types.md) 因此都选了**判别联合新增分支**而不是"可选字段 + 回落":层级绑定改为 `levelQueryFields` 逐级声明(键集合必须与 `hierarchy` 的层级 id 全等,与恒定 `queryField` 互斥),`timePoint` 必须显式声明 `valueFormat`(`iso`/`compact`,让运行时猜格式就是把同一类失败换个地方重开),`boolean` 用 `whenTrue`/`whenFalse` 两个字段而不由运行时取反(不勾选是"全都看",不是"只看反面"),`numberRange` 落在 `filter.metrics` 上、两端各自可缺席。运行时侧统一取失败安全:按当前层级取不到字段就整条不下推,不换个字段去接收本层取值。`search` 仍无绑定目标,继续走客户端 `inline-search`——它在分页下会退化成"只筛当前页",是已知的剩余缺口。顺带一提,0084 第二次行使了 ADR-0051 的零使用例外(收紧恒定 `queryField`),那条例外每用一次都在消耗自身约束力,所以它要求的零使用扫描测试留在仓里作为守卫,不是一次性证明。

[ADR-0099](../0099-raw-query-result-bindings-and-bounded-left-joins.md)限定恢复DQE查询结果集合输入：query.resultBindings读取上游原始归一化维度，编排器生成普通维度谓词并复用现有执行机制。空集合跳过下游请求、失败传播、声明上限最大1000，原始查询与计算阶段分图校验。[ADR-0106](../0106-filter-query-result-input-rows-per-binding.md)允许各下游绑定用where独立筛选原始行后提取维度集合，上游结果保持不变。[ADR-0107](../0107-query-page-windows-drive-result-dependencies.md)进一步允许显式查询分页窗口作为绑定输入，任意列查询排序、翻页或页大小变化按依赖图更新下游，排序及受影响下游分页回到第一页；导出保留捕获的窗口范围。自动结果不写入用户筛选状态；[ADR-0105](../0105-shared-page-data-execution-and-initial-consumption.md)修订首屏规则为已有initial直接使用、缺失补查，接受同条件刷新失败时保留旧采集行，参数条件变化先清除受影响源及下游。ADR-0015中通用SQL/任意结果输入仍未恢复。

**已生效的扩展:** [ADR-0046](../0046-controlled-computation-with-named-operators.md) 在数据源上引入计算阶段,第一批是单数据源内的 `ratio`/`delta`/`groupSubtotal`/`grandTotal`/`pivot`;query 字段契约放宽为「查询字段或算子产出字段」。0046 对 ADR-0033 是部分恢复:采纳其"不提供通用 arithmetic,只提供具名算子"的保留结论,不恢复其计算数据集聚合根与 Transform/Compute 分层,**因此 ADR-0033 的三条恢复条件仍然未满足,挂起未解除**。[ADR-0095](../0095-cross-source-computation-and-ioc-schema-compatibility.md)已明确joinAggregate完整结果规则；ADR-0099只放开显式有限主集合的左关联，辅助源继续完整核验，并增加pivot列级度量取值。

**仍为提议的扩展:** [ADR-0045](../0045-graphql-query-branch-with-structured-predicates.md) 落地 ADR-0034 留白的 GraphQL 分支,筛选条件以结构化谓词(封闭算子 + 绑定筛选器或页面参数 + 空值省略)表达,排序以排序绑定表达,总条数由计数声明复用主查询谓词。**本批未落地,`QUERY_LANGUAGES` 仍只有 `dqe`。**

当前 `versionPolicy.current` 是 `6.9`（[ADR-0068](../0068-plain-url-navigation-protocol.md)：URL 导航与普通查询值的显式主版本切换，5.x 能力进入 6.0 基线；5.x 读取兼容由 ADR-0081 恢复；以下 5.x 为历史演进）(见 `packages/page/src/version.ts`,该文件是版本与能力表的真源,本段只转述)。**6.5–6.9 增量:** 6.5 按百万呈现数值、6.6 分组参数与多个独立时间区间(这两项无独立 ADR,形状见 `PAGE-PARAMETERS.md`),6.7 层级筛选绑定逐级声明谓词字段、6.8 相应收紧恒定 `queryField`(均由 ADR-0084 承载,6.8 只含收紧故能力表里没有 minor=8 的条目)、6.9 三类非维度筛选器的绑定目标(ADR-0085)。主版本 5 由 [ADR-0038](../0038-section-container-and-row-alignment-invariant.md) 记录(分区容器 `container` 取代 `section.variant`/`section.layout` 的硬切换);5.1 是 [ADR-0051](../0051-additive-minor-versions-for-page-schema.md) 策略下的第一次次版本递增。历史上 3.0→4.0 的切换没有专门 ADR——4.0 版本内新增的能力(AI 总结组件、内嵌初始行与查询分页等)由 [ADR-0019](../0019-internalize-ai-summary-generation.md)、[ADR-0020](../0020-embedded-initial-rows-and-query-pagination.md) 分别承载,未触发新的整版本切换记录。那是 ADR 记录里的一处已知空白,不是本文件的误读。**5.4 历史能力**（当前 `supportedVersions()` 返回5.0—5.4及6.0—6.4）:[ADR-0053](../0053-composite-card-component-level-grouping-container.md) 的 `compositeCard` 与 `categoryBreakdown` 是 5.2 能力,同批还有地图分档图例与 tooltip 扩展字段、`ratio.scale` 与 `keyValuePanel.columns: 1`;[ADR-0054](../0054-section-weighted-column-tracks.md) 的受控权重列轨，以及同批的筛选 `emptyLabel`、紧凑/嵌入式呈现闭集、指标短上下文、键值单位与地域固定摘要是 5.3 增量能力；指标行值级导航、多表 Tab、`analysisStack`、紧凑只读页头与 `compositeCard.metricGrid` 是 5.4 增量能力。5.x 时期采用同主版本兼容；6.0 的导航迁移与当前读取例外分别由ADR-0068/0081记录。

**已生效的版本策略:** [ADR-0051](../0051-additive-minor-versions-for-page-schema.md) 把版本演进规则正式化——次版本递增只用于纯增量变更(新增可选字段、判别联合新增分支、闭集新增成员、放宽既有约束),主版本递增用于破坏性变更且**必须单独写 ADR 论证为什么无法以增量表达**。理由是硬切换与本仓自己的生命周期模型冲突:页面修订不可变([ADR-0008](../0008-immutable-page-revisions-and-publish-leases.md))、模板引用精确的已发布修订([ADR-0010](../0010-page-templates-reference-published-revisions.md))、报告冻结在采集时点([ADR-0030](../0030-transient-page-state-for-ask-and-explore.md)),三者都要求旧文档长期可读,而「迁移一份不可变修订」的产物是一个新修订,模板与报告指向的仍是旧那个。ADR-0017 与 ADR-0038 在各自时点可行,是因为当时没有生产内容;该策略不追溯改写它们。上一段记为「已知空白」的 3.0→4.0 版本内增长,事后看正是这条策略描述的行为。当前 `versionPolicy` 接受5.0—5.4及6.0—6.4；5.x按[ADR-0081](../0081-read-schema-5-x-with-6-x-runtime.md)在读取边界转换为6.x，其他旧主版本仍由原引擎读取或显式迁移为新修订。

**统一运行时按实际配置读取**（[ADR-0132](../0132-read-pages-with-understated-capability-versions.md)）。对于 `supportedVersions()` 接受的当前主版本，结构、引用和语义有效时，页面声明低于能力引入版本只记录调试诊断。独立校验与写入继续严格检查能力下限。运行时支持范围与 5.x 的只读兼容按实际 `supportedVersions()` 与校验器执行。

该策略有**一条例外**(2026-08-25 补入 ADR-0051):**从未被任何存量文档行使的开放面,可以按次版本收紧。** 判据是零使用、可证(测试或脚本随收紧一并落地)、并承认形式超集让位于真实文档集合上的超集。它被刻意限定得很死——"很少使用"不是判据,只有"零使用且可证"才是——否则它就是绕过版本策略的后门。第一个适用对象是组件 `layout` 对象补 `.strict()`(每个组件的 `props` 都是 strict,`layout` 不是,写错键名会静默通过),该收紧已随 5.2 行使,零使用证明是 `packages/page/tests/layout-strict-zero-usage.test.ts`。

[ADR-0108](../0108-paged-join-and-unified-source-program.md) 增加 6.22 组合查询源，引用普通查询定义并独立产出窗口结果；全局同源选页补列与有界完整关联由 SourceProgram.read 执行，固定结果绑定不变。TableSession 唯一持有已提交视图，纯 TableView 求值；普通、组合、单次和完整导出共用规则。仅作组合成员的普通定义不额外成为单次普通执行根；新 Python 规则经产品 Node Bridge。真实 DQE/Relay 验收单列。

[ADR-0112](../0112-unified-presentation-conditions.md) 的一般节点隐藏不自动停查，筛选通过既有绑定刷新；[ADR-0122](../0122-table-column-visibility-and-view-reconciliation.md) 于 2026-11-12 局部修订列及图表系列：无其他消费者或执行依赖的数据停止取数，共享查询保留类别粒度及必要依赖，恢复按当前筛选读取，不新增字段。层级空选保留显式level且不生成空谓词，URL可只恢复层级。完整本地表格行条件是组件私有展示投影，不改变raw/compute/resultBindings；远程分页使用查询条件改变全局范围。统一运行时在同一实例接收展示输入并更新展示条件。实际身份切换由集成应用管理页面及数据网关的会话生命周期。

[ADR-0121](../0121-paged-union-field-projection-and-global-order.md) 引入 6.61 分页合并源 `pagedUnion`：成员显式投影到统一字段，逐行保留重复内容，默认排序作用全部来源，再归并计数并取全局页。SourceProgram 复用稳定有序流，接受实时 offset 和冷深页开销，并对检查点、缓存、扫描及完整导出设置限制；6.72增加成员rowKeyFields非空组合身份，旧编码及排序保持；6.73允许成员显式选择临时UUID，业务行与分页正确性由上游保证；真实服务验收单列。

[ADR-0123](../0123-explicit-hierarchy-selection-and-complete-child-export.md) 在6.70以显式 `rowExpansion.selection` 声明独立父级定位和父行私有投影，父整体指标不绑定层级选择。仅启用分支保留共同条件刷新的展开/收起与合法会话，显式完整 Excel 补齐未展开子表；旧页面、旧输入失败语义和页面 PDF/PNG 限制保持。

[ADR-0125](../0125-paged-join-query-pagination-and-member-operations.md)在6.76为组合查询源增加显式按需查询分页、最后操作成员生效与能力不足拒绝；保留原有完整执行分支、固定结果绑定与普通结果隔离。新模式不自动完整预热候选，菜单使用预期提交上下文；显式为空条件在未确认后端完整能力时拒绝。局部修订0108的回退策略与0114的新模式候选规则，真实DQE单源分页另验。

[ADR-0126](../0126-folded-child-table-session-cache.md) 局部修订0113/0123的折叠生命周期：成功query子表在当前页面会话内有界缓存，重开恢复已提交视图；条件、父行、上下文、刷新及权限失效仍清理，不持久化initial，不放宽完整导出。
