# 具名算子

compute按声明顺序处理归一化行集。ratio逐行相除，零/缺分母按null或zero处理，缺分子取空；scale缺省原比率，100将其变成百分刻度。delta做减法，任一输入空则空。

groupSubtotal在每组明细后插小计；grandTotal只累计明细、不重复累计小计；两者只使用collapsible:true度量。rowKind字段是可空string维度，subtotal/total标记汇总行。pivot按有序类别列表匹配首个类别，把行转列。

所有产出字段必须就地声明，不能伪装成原始输入或queryField。这是封闭算子系统，显示格式、任意公式及通用脚本均不是算子。

<a id="conditional-compute-demand"></a>

## 条件显隐与按需关联计算

表格列、柱图／折线图系列、指标卡变化项及当前展示的地图共同决定本轮需要的字段。引擎先合并执行范围内所有消费者的需求，再反向追踪 `joinAggregate` 的输出、关联键与上游字段。仅当某个关联值没有任何消费者时才裁剪该值；关联的所有值均无消费者时，不执行该关联及其独占依赖。页面保存的查询、完整结果字段契约、具名算子和筛选声明保持不变，不新增 `allowPartial` 或其他配置，也不要求升级旧页面版本。

查询业务条件、查询结果绑定、排序、筛选、动作、快照详情及其他计算使用的字段必须保留。非 `joinAggregate` 算子先保守保留其执行与输入，不能因隐藏度量改变 `unionKeys` 等算子决定的业务行域。无法确定字段消费范围的组件保留完整来源；共享消费者仍需要某个隐藏字段时，该关联继续执行。`keys:[]` 的全局均值等可见基线照常取数。

`periodPolicy.kind:"selection"` 继续严格拒绝不支持的期间。以月、季、年分别提供变化值的三个关联为例，月份只展示月变化且无其他消费者时，季、年关联不进入本轮依赖图，因此不发请求，也不影响主源；若另一个消费者仍需要季变化，则其期间拒绝仍传播为主源错误。网络、权限、结果契约、完整性及真实计算失败均保持诊断；`DQE_QUERY_REJECTED` 不作为空结果处理。

活动 Tab、当前查询视图和已应用条件共同确定屏幕需求；切换后取消失去全部消费者的请求，迟到响应不能覆盖当前结果。单次页面执行采用默认活动 Tab；完整报告导出沿用其既有全部 Tab 范围，单表 Excel 仅消费该表的冻结声明。屏幕、查询捕获、初始快照、计算及导出使用同一投影规则，不能持久化裁剪后的不完整 initial；初始查询预检拒绝产生数据源错误态，不直接中断页面初始化。

合成验收入口 `/pages/conditional-compute-demand`：IOC 页头切换月／季／年后，柱线图和共享表格保留当前值、全局均值及对应变化字段，每组只请求一个变化源；Excel 冻结当前期间并保留相同字段。共享需求、后续计算、查询视图、取消及错误传播由运行时回归补充。数据由浏览器测试注入，不代表真实 DQE 验真。

<a id="独立单行指标关联683"></a>

## 独立单行指标关联（6.83）

`joinAggregate.keys: []` 显式把完整依赖源的单行度量用于全部现有主行。只允许 `aggregate: "unique"`：整体均值、目标值等指标由查询提供，不在前端求和或平均。主行身份、顺序与 totalCount 保持，空主行集不制造类别。

```json
{"op":"joinAggregate","source":"global-average","keys":[],"values":[{"field":"average","output":"average","aggregate":"unique"}],"onMissing":"null"}
```

依赖只能返回零行或一行；多行（即使值相同）失败。空行集按既有逐度量 onMissing 规则取空，已返回 null 保持空，真实零值保留；失败、截断及 totalCount 与返回行数不一致不能作为单值使用，显示兼容的零总数也不适用于无键关联依赖。字段类型、单位、币种、依赖环和完整结果约束沿用键关联。6.82及以下不得使用空键关联，省略 keys 仍非法，既有非空键语义保持。

均值查询的范围由自身 filterBindings 明确决定。全局均值不绑定区域筛选；期间和站点可与代表处查询绑定同一筛选。依赖更新沿统一 SourceProgram 批次隔离、取消、完整读取和导出路径，不向页面行写固定常量、不添加假关联键。

完整合成场景 `/pages/chart-global-benchmark` 展示代表处实际值柱、同高全局均值柱及同环比折线；切地区部保留全局均值，切月份或站点同步更新。错误、空值、零值及重复行步骤见图表示例目录 README。

## 组织键并集（6.74）

完整声明见 `/pages/union-keys-demo`。以下 `scores` 是 `dataSources` 中的一项，`a`、`b` 是页面已声明的完整来源，各含相同类型、单位的 `org` 标量维度：

```json
{
  "fields": {"org":{"type":"string","role":"dimension"}},
  "source": {"type":"inline","rows":[]},
  "compute": [{"op":"unionKeys","sources":["a","b"],"keys":["org"]}]
}
```

`sources` 是非空、无重复的数据源 ID 数组，`keys` 是非空、无重复的同名页面维度字段数组，可组成组合键；均为显式引用，不猜测字段或组织名称。unionKeys 只能是空 inline 数据源的首个算子，产出只含键，键须在本源 fields 声明且不得带 queryField。其余字段可由后续 joinAggregate、sumFields 等产出。6.73 及以下不得使用。

按 sources 顺序及各来源行首次出现顺序生成唯一键并集；跨来源相同键合并，单来源重复键报错。键保持原始类型，数值0和布尔false有效；null、空/空白文本按下述空组织键兼容处理；非有限值、复杂值和已降级的异常维度仍报错。多个来源都空则无行，不制造组织。所有来源均无某组织时，并集不会产生该组织，需要完整组织目录时另行声明该目录来源。

查询依赖须 resultScope: complete，无分页窗口，不能使用 pagedJoin/pagedUnion 的窗口结果；使用同轮筛选条件。依赖未完成时等待，失败时传播错误。页面显示时，普通完整查询的 totalCount 为0且有返回行，可基于这些行继续执行 unionKeys、joinAggregate 与后续求和；原查询总数0保留，TOTAL_COUNT_MISMATCH 诊断仍标记 completeness: unverified。该兼容不证明服务已返回全部组织；非零总数矛盾、非法总数、查询窗口、重复或类型异常键及查询失败仍拒绝并集。严格完整读取不启用此显示兼容；对象完整导出和查询结果绑定仍检查完整性。依赖图不得成环，筛选改变及迟到回执沿统一运行时的批次隔离与取消规则处理。产出 totalCount 是本轮实际并集行数，不改写上游查询的业务总数。

<a id="period-detail-union"></a>

### 明细表键并集渐进显示与期间裁剪

表格独占的主数据源以 `unionKeys` 为首个算子、其单一业务键与表格 `rowKey` 一致，且后续算子均为按该键（或标量无键）关联的 `joinAggregate` 时，屏幕可渐进展示明细行：任意 `unionKeys` 成员先返回即按到达顺序渲染已有行，已就绪的 `joinAggregate` 补列立即填值（即使其来源未列入 `unionKeys.sources` 亦同样生效，且不凭额外补列源扩行），待返回指标显示加载状态，同键原位补值，新键追加。用户设置的排序、搜索和表头筛选继续生效；已配置的独立置顶结果遵循表格原有的搜索与筛选规则。

当 `unionKeys` 成员同时包含期间专属查询（其 `periodPolicy.supportedPeriods` 与对应唯一键关联指标列的 `visibleWhen` 指向同一期间）时，引擎仅在该期间条件明确不成立、且该成员的所有关联指标均已按消费需求裁剪时跳过该成员；普通隐藏列仍保留其来源贡献的业务键。切换期间沿用同一个表格组件 ID。成员先按类别透视时，服务返回的总数与透视前的原始记录数核对，通过后按透视结果中的业务键取并集。严格读取与导出等待完整结果，使用声明的成员顺序，并继续校验重复键、完整性和查询错误。


随后用 joinAggregate 的 unique 关联补单项，缺行输出 null，再用 sumFields.onMissing: zero 算分类与总分。**单项保留 null 以显示 `—`，不能先把单项覆盖成0**；全缺项总分0，真实0及负分保留。查询数值空/空白字符串经归一化成为 null，不保留空文本展示回退。非空非法文本仍有告警和原文证据；字段属性省略是映射错误，不等于业务缺项。

页面试验场 `/pages/union-keys-demo` 用 inline 合成结果显示3个组织，单项缺失 `—`、真实0、全缺总分0及负数；并集 Mock 合成夹具复用正式 partner-health 的11项查询及计算声明，验证1/10/13行形成15个组织。正式 `/pages/partner-health` 保持真实 DQE 网关。数据源计算产物可统一供表格、图表和导出消费，不改变表格默认主集合左对齐规则。

其中 `state=zeroTotal` 将合成响应的 total_count 均设为0，地区部、代表处仍显示15个组织，顶部卡片按独立整体行计算。`empty`、`truncated`、`duplicate`、`error` 分别核对真实空结果、非零总数矛盾、重复键和查询失败。页面 JSON 无需新增开关或升级 Schema；只升级运行时即可应用兼容。


## 空组织键兼容

引擎统一处理 `unionKeys` 与 `joinAggregate` 的空组织键，无需新增页面字段、开关或升级 Schema。键中含 null、缺失属性或空/空白文本时，排除整行；组合键任一项为空即排除整行。`joinAggregate` 同时处理主集合与被关联来源。查询响应缺少映射的维度属性仍是字段契约错误，不会被计算阶段绕过。

只处理没有组织归属的记录，不把它们归入未知组织或有效组织，不补零。数值0、布尔false键及有效组织的零分、负分均保留。非空类型异常、带降级展示证据的异常键、并集单来源重复键、unique关联重复键、查询失败及非零总数矛盾仍失败；sum关联继续按原规则聚合重复键。

计算快照带 `COMPUTE_MISSING_KEY_ROWS` 告警，包含来源 ID、键字段 ID 与跳过数量，不包含业务值或原始行。同一来源同一键组在并集和关联中不重复累计；告警沿后续计算依赖传播，表格显示可用结果及异常说明，导出沿用异常说明工作表。全部行被排除时产生带告警的空态。上游查询行及 totalCount 不变，计算结果 totalCount 按剩余实际行数更新。

验收入口 `/pages/missing-organization-key` 使用已有6.74声明与 inline 合成数据：上表显示甲0、乙缺项、丙-2及跳过数量，下表验证全部组织键为空的空态与告警。正式伙伴健康度页保持原有完整真实查询与6.77声明，升级引擎即可兼容；不查询声音闭环率的版本仅用于排查，不作为正式完整得分。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。

## 汇总的全空结果（6.12）

`groupSubtotal`和`grandTotal`可声明`allMissing: "null" | "zero"`。省略或null保持原行为：某项度量整组没有数值时输出null；zero仅将全部为null/缺失的汇总输出0，不改明细。无效非空输入不因此变成0；溢出仍为null。空行集不生成汇总，总计继续排除小计行。策略属于该次计算，不属于字段的全局缺失规则。6.11不能使用该声明。

## 多度量透视与有限主集合左关联 6.14

pivot.columns可指定valueField覆盖算子默认字段。同类别可用于不同度量，重复的有效valueField与类别组合拒绝；新多度量透视的分组键与类别必须唯一。缺阶段产出null，0保持0。有限主结果仅在被结果绑定引用且声明正整数limit、无offset/查询分页时允许左关联；辅助源仍须complete，无分页窗口。导出保持此选择范围并使用本轮原始结果重建明细输入。

## 字段求和与缺项归零（6.71）

`sumFields` 的 `fields` 是有序、不重复的数值字段列表；6.71 起允许单个输入，`onMissing:"zero"` 将 null 或缺失按 0 相加，全部缺失也输出数值 0。负分直接相加，不重新计算权重、不折叠不同行。非法非空值和溢出仍取 null；空行集不生成行，查询失败不等于缺项。旧 `null`（任一缺项为空）与 `ignore`（部分缺项忽略、全部缺项为空）保持原行为。新策略和单字段列表在 6.70 及以下拒绝。

最小声明：`{"op":"sumFields","fields":["a","b"],"output":"category","onMissing":"zero"}`。输出字段须声明为数值度量，不能带 queryField 或嵌入输入行。多个算子顺序执行，可先算分类、再算总分。单字段分类可用同一策略将缺项归零。

Playground `/pages/sum-fields-missing-values` 使用 inline 合成数据验证部分缺项得分 8、风险 -2、总分 6，以及全部缺项和真实零值总分 0；`/pages/partner-health` 的地区部、代表处使用现有各项查询的组织键并集逐行计算；顶部11项查询同时获取 `国内或海外` 为国内、海外的整体记录，对象查询只输出得分和范围字段，不输出地区部；普通指标沿用原指标查询形式，按同名范围维度分组。先按范围键取并集、unique关联单项，逐范围计算分类与总分，再通过已有 `pivot` 与 `selectField` 选择顶部按钮对应的分数；两组记录共用查询缓存，切换顶部不重发整体查询，不把组织得分纵向相加冒充整体分。单项/全缺分类保留 null，真实0保留，总分对缺项按0相加。成功无记录保持空态，查询失败不输出部分总分。全球时中国区/海外按钮仅控制顶部，不影响下方取数或页签。区域树选择具体地区部或代表处后隐藏按钮，5张卡复用相应组织计算结果；图表只保留代表处页签，表格两套页签始终展示。清空区域恢复全球，判断以values为空为准；已有visibleWhen读取组织values/level，levelQueryFields下推具体组织条件，无新增算子。正式页面使用集成应用注入的 DQE 网关，未配置 Mock 接口或合成业务行；真实 DQE 的整体粒度、字段与权限仍需单独验真。

## 比较期缺记录策略（6.77）

查询分页下的比较参见下节“查询分页组合结果逐行计算（6.78）”；本节的 unionKeys 路径仍按完整集合执行。

`joinAggregate.values[]` 可逐度量声明 `onMissing: "null" | "zero"`，省略为 `null`。它只处理成功查询中没有匹配记录的情况，覆盖该度量的默认缺行输出；已返回的 null 单元格、异常值和失败查询绝不被替换成零。算子顶层 `onMissing: "null"` 保持兼容。

```json
{"op":"joinAggregate","source":"previous","keys":[{"local":"customer","foreign":"customer"}],"values":[{"field":"sales","output":"previous-sales","aggregate":"unique","onMissing":"zero"},{"field":"rate","output":"previous-rate","aggregate":"unique"}],"onMissing":"null"}
```

先用 `unionKeys` 对本期/上期/去年同期的完整行集取键并集，再关联各期值。增长率为 delta(本期,基期) 后 ratio(差额,基期,scale=100,onZeroDenominator=null)，基期为零包括0/0均产出null；该相对变化声明的负基期同样产出null；普通ratio保留负分母相除。百分点差值只用delta，数值使用0–100刻度，用 `points-1-signed` 显示。表格绑定计算结果，允许全表排序和筛选；空值始终排在有效值之后。见 `/pages/period-comparison-demo` 和查询模块的“自动同比环比查询”。

<a id="paged-join-row-compute"></a>

## 查询分页组合结果逐行计算（6.78）

显式 `pagedJoin.source.pagination.mode:query`、无 records 的组合数据源，可在与 fields/source 同层声明 compute；仅允许 delta、ratio。算子按声明顺序消费已投影字段及前序计算产出，output 就地声明为允许空的数值度量且不得声明 queryField；不能覆盖投影、行键、序号和前序产出。零分母、负基期、刻度和百分点继续使用原算子规则，不新增表达式或公式语言。

## 按声明键严格去重（6.152）

Schema 6.152 起，完整结果数据源（`inline` 或声明 `resultScope: "complete"` 且无查询分页窗口的 `query` 源）可在 `compute` 中声明 `{"op":"distinct","keys":["<字段ID>"]}`：

- `keys` 必须非空、无重复，且全部引用当前数据源已声明的非 `detail` 标量字段。
- 运行时按 `keys` 保留首次出现顺序合并完全一致的重复行，并同步更新快照 `totalCount`；若去重键为空/非法，或同键多行除键外的任意字段值不一致，直接报错拦截，不静默吞错。
- 禁止用于服务端分页源或有限选择源；6.151 及以下版本拒绝声明该算子。

```json
{"compute":[{"op":"delta","minuend":"current-sales","subtrahend":"previous-sales","output":"previous-sales-delta"},{"op":"ratio","numerator":"previous-sales-delta","denominator":"previous-sales","output":"previous-growth","scale":100,"onZeroDenominator":"null"}]}
```

组合先完成当前页的选页、按键补列和投影，再由共享计算阶段执行一次逐行计算，保留主查询 totalCount、行序和当前页长度；完整导出逐页读取相同范围并执行同一计算。计算字段不能用于后端全局排序、表头筛选、候选或搜索，不能把本页计算结果作为完整跨源输入。unionKeys、joinAggregate、timeFill、小计、总计等算子在该位置拒绝，原有完整跨源计算契约保持。

缺记录策略声明在 `source.projection` 的具体字段：`{"member":"previous","field":"sales","onMissing":"zero"}`；省略或null取空，仅数值度量允许zero。仅成功查询没有该键记录时补零；存在记录中的null/降级标量不补零，查询失败、截断或重复键整轮失败。比较组合的initial不在缺少可信事实证明时复用或采集。完整声明、合成操作和边界见 `/pages/period-comparison-query-page`。


页面协议 6.152。结构真源为本册[schema.json](schema.json)，SHA256 `c0cb09407783dbee4b40068faf36bdee4acb7267b6657f57b27478908e01cc6a`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-232f646566696e6974696f6e732f636f6d70757465"></a>

### `@compute`

Schema位置：`#/definitions/compute`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 类型/分支 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 页面数据源的受控计算阶段；算子按声明顺序作用于已归一化的行集 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574652f6974656d73"></a>

### `@compute[]`

Schema位置：`#/definitions/compute/items`。目标：[#/definitions/computeOperator](compute.md#schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f72)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/computeOperator | 每个数组项 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f72"></a>

### `@computeOperator`

Schema位置：`#/definitions/computeOperator`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f30"></a>

### `@computeOperator · oneOf[0]`

Schema位置：`#/definitions/computeOperator/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","source","keys","values","onMissing"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[0].op`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="joinAggregate" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "joinAggregate" | 用于选择@computeOperator · oneOf[0].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f736f75726365"></a>

### `@computeOperator · oneOf[0].source`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/source`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 此处声明的数据来源，分支由type选择。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f6b657973"></a>

### `@computeOperator · oneOf[0].keys`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/keys`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 按 local/foreign 显式声明跨源匹配字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f6b6579732f6974656d73"></a>

### `@computeOperator · oneOf[0].keys[]`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/keys/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["local","foreign"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f6b6579732f6974656d732f70726f706572746965732f6c6f63616c"></a>

### `@computeOperator · oneOf[0].keys[].local`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/keys/items/properties/local`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 当前数据源关联键字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f6b6579732f6974656d732f70726f706572746965732f666f726569676e"></a>

### `@computeOperator · oneOf[0].keys[].foreign`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/keys/items/properties/foreign`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 被关联数据源的匹配字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f76616c756573"></a>

### `@computeOperator · oneOf[0].values`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/values`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 聚合字段、输出字段及封闭聚合方式。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f76616c7565732f6974656d73"></a>

### `@computeOperator · oneOf[0].values[]`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/values/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["field","output","aggregate"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f76616c7565732f6974656d732f70726f706572746965732f6669656c64"></a>

### `@computeOperator · oneOf[0].values[].field`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/values/items/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f76616c7565732f6974656d732f70726f706572746965732f6f7574707574"></a>

### `@computeOperator · oneOf[0].values[].output`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/values/items/properties/output`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 算子写入的已声明页面字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f76616c7565732f6974656d732f70726f706572746965732f616767726567617465"></a>

### `@computeOperator · oneOf[0].values[].aggregate`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/values/items/properties/aggregate`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["unique","sum"] | Schema未设默认；装配/运行时默认见语义说明 | unique 要求唯一值，sum 按可加度量求和；不推断口径。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "unique" | 要求唯一非空值，歧义时拒绝计算。 |
| "sum" | 按声明可加度量求和。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f76616c7565732f6974656d732f70726f706572746965732f6f6e4d697373696e67"></a>

### `@computeOperator · oneOf[0].values[].onMissing`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/values/items/properties/onMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["null","zero"] | Schema未设默认；装配/运行时默认见语义说明 | 单个度量缺关联记录时null或zero，省略null；不替换已返回的空值或失败。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "null" | 零/缺分母时输出空值。 |
| "zero" | 零/缺分母时输出0。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f302f70726f706572746965732f6f6e4d697373696e67"></a>

### `@computeOperator · oneOf[0].onMissing`

Schema位置：`#/definitions/computeOperator/oneOf/0/properties/onMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="null" | Schema未设默认；装配/运行时默认见语义说明 | 明确关联或字段缺失时的处理方式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "null" | 零/缺分母时输出空值。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31"></a>

### `@computeOperator · oneOf[1]`

Schema位置：`#/definitions/computeOperator/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","fields","output","onMissing"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f312f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[1].op`

Schema位置：`#/definitions/computeOperator/oneOf/1/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="sumFields" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "sumFields" | 用于选择@computeOperator · oneOf[1].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f312f70726f706572746965732f6669656c6473"></a>

### `@computeOperator · oneOf[1].fields`

Schema位置：`#/definitions/computeOperator/oneOf/1/properties/fields`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 结果字段契约；对象键就是页面字段id。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f312f70726f706572746965732f6669656c64732f6974656d73"></a>

### `@computeOperator · oneOf[1].fields[]`

Schema位置：`#/definitions/computeOperator/oneOf/1/properties/fields/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f312f70726f706572746965732f6f7574707574"></a>

### `@computeOperator · oneOf[1].output`

Schema位置：`#/definitions/computeOperator/oneOf/1/properties/output`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 算子写入的已声明页面字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f312f70726f706572746965732f6f6e4d697373696e67"></a>

### `@computeOperator · oneOf[1].onMissing`

Schema位置：`#/definitions/computeOperator/oneOf/1/properties/onMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["null","ignore","zero"] | Schema未设默认；装配/运行时默认见语义说明 | 明确关联或字段缺失时的处理方式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "null" | 零/缺分母时输出空值。 |
| "ignore" | 忽略缺失输入；其余值参与求和。 |
| "zero" | 零/缺分母时输出0。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f32"></a>

### `@computeOperator · oneOf[2]`

Schema位置：`#/definitions/computeOperator/oneOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","beginning","ending","periods","output"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f322f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[2].op`

Schema位置：`#/definitions/computeOperator/oneOf/2/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="cagr" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "cagr" | 用于选择@computeOperator · oneOf[2].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f322f70726f706572746965732f626567696e6e696e67"></a>

### `@computeOperator · oneOf[2].beginning`

Schema位置：`#/definitions/computeOperator/oneOf/2/properties/beginning`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 复合增长率的起始字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f322f70726f706572746965732f656e64696e67"></a>

### `@computeOperator · oneOf[2].ending`

Schema位置：`#/definitions/computeOperator/oneOf/2/properties/ending`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 复合增长率的结束字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f322f70726f706572746965732f706572696f6473"></a>

### `@computeOperator · oneOf[2].periods`

Schema位置：`#/definitions/computeOperator/oneOf/2/properties/periods`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 复合增长率的正周期数。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f322f70726f706572746965732f6f7574707574"></a>

### `@computeOperator · oneOf[2].output`

Schema位置：`#/definitions/computeOperator/oneOf/2/properties/output`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 算子写入的已声明页面字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f322f70726f706572746965732f7363616c65"></a>

### `@computeOperator · oneOf[2].scale`

Schema位置：`#/definitions/computeOperator/oneOf/2/properties/scale`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | const=100 | Schema未设默认；装配/运行时默认见语义说明 | ratio输出刻度；显式100转换为百分刻度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| 100 | ratio输出乘100，匹配百分比原值展示。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f33"></a>

### `@computeOperator · oneOf[3]`

Schema位置：`#/definitions/computeOperator/oneOf/3`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","timeField","granularity","format","range","measures"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[3].op`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="timeFill" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "timeFill" | 用于选择@computeOperator · oneOf[3].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f74696d654669656c64"></a>

### `@computeOperator · oneOf[3].timeField`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/timeField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 补齐时间轴的时间字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f6772616e756c6172697479"></a>

### `@computeOperator · oneOf[3].granularity`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/granularity`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["day","month"] | Schema未设默认；装配/运行时默认见语义说明 | 时间值的粒度。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "day" | YYYY-MM-DD日范围及匹配静态day查询。 |
| "month" | 月粒度；timePoint使用YYYY-MM。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f666f726d6174"></a>

### `@computeOperator · oneOf[3].format`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/format`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["iso","compact"] | Schema未设默认；装配/运行时默认见语义说明 | 显示格式，不修改原始数据。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "iso" | 时间点原样送 YYYY-MM / YYYY-MM-DD。 |
| "compact" | 时间点去掉分隔符后送出，例如 202604。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e6765"></a>

### `@computeOperator · oneOf[3].range`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 受控范围结构。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e67652f616e794f662f30"></a>

### `@computeOperator · oneOf[3].range · anyOf[0]`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["from","to"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e67652f616e794f662f302f70726f706572746965732f66726f6d"></a>

### `@computeOperator · oneOf[3].range · anyOf[0].from`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range/anyOf/0/properties/from`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围起点；与to的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e67652f616e794f662f302f70726f706572746965732f746f"></a>

### `@computeOperator · oneOf[3].range · anyOf[0].to`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range/anyOf/0/properties/to`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 范围终点；与from的顺序和精度须匹配。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e67652f616e794f662f31"></a>

### `@computeOperator · oneOf[3].range · anyOf[1]`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["currentYearOffset"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e67652f616e794f662f312f70726f706572746965732f63757272656e74596561724f6666736574"></a>

### `@computeOperator · oneOf[3].range · anyOf[1].currentYearOffset`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range/anyOf/1/properties/currentYearOffset`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "integer" | 本分支必填 | minimum=-100; maximum=100 | Schema未设默认；装配/运行时默认见语义说明 | 相对打开页面时自然年的显式偏移。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e67652f616e794f662f32"></a>

### `@computeOperator · oneOf[3].range · anyOf[2]`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range/anyOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["filter"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f72616e67652f616e794f662f322f70726f706572746965732f66696c746572"></a>

### `@computeOperator · oneOf[3].range · anyOf[2].filter`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/range/anyOf/2/properties/filter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 显式引用本页筛选器状态。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f6d65617375726573"></a>

### `@computeOperator · oneOf[3].measures`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/measures`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 度量字段集合或分组。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f6d656173757265732f6974656d73"></a>

### `@computeOperator · oneOf[3].measures[]`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/measures/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f67726f75704279"></a>

### `@computeOperator · oneOf[3].groupBy`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/groupBy`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 折叠分组的维度字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f332f70726f706572746965732f67726f757042792f6974656d73"></a>

### `@computeOperator · oneOf[3].groupBy[]`

Schema位置：`#/definitions/computeOperator/oneOf/3/properties/groupBy/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f34"></a>

### `@computeOperator · oneOf[4]`

Schema位置：`#/definitions/computeOperator/oneOf/4`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","filter","cases","defaultMode","output"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f342f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[4].op`

Schema位置：`#/definitions/computeOperator/oneOf/4/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="selectField" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "selectField" | 用于选择@computeOperator · oneOf[4].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f342f70726f706572746965732f66696c746572"></a>

### `@computeOperator · oneOf[4].filter`

Schema位置：`#/definitions/computeOperator/oneOf/4/properties/filter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 显式引用本页筛选器状态。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f342f70726f706572746965732f6361736573"></a>

### `@computeOperator · oneOf[4].cases`

Schema位置：`#/definitions/computeOperator/oneOf/4/properties/cases`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | propertyNames={"type":"string","minLength":1}; minProperties=1 | Schema未设默认；装配/运行时默认见语义说明 | 按筛选值显式映射要投影的字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f342f70726f706572746965732f63617365732f6164646974696f6e616c50726f70657274696573"></a>

### `@computeOperator · oneOf[4].cases{key}`

Schema位置：`#/definitions/computeOperator/oneOf/4/properties/cases/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f342f70726f706572746965732f63617365732f70726f70657274794e616d6573"></a>

### `@computeOperator · oneOf[4].cases · propertyNames`

Schema位置：`#/definitions/computeOperator/oneOf/4/properties/cases/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f342f70726f706572746965732f64656661756c744d6f6465"></a>

### `@computeOperator · oneOf[4].defaultMode`

Schema位置：`#/definitions/computeOperator/oneOf/4/properties/defaultMode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 无匹配筛选值时的声明模式。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f342f70726f706572746965732f6f7574707574"></a>

### `@computeOperator · oneOf[4].output`

Schema位置：`#/definitions/computeOperator/oneOf/4/properties/output`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 算子写入的已声明页面字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f35"></a>

### `@computeOperator · oneOf[5]`

Schema位置：`#/definitions/computeOperator/oneOf/5`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","numerator","denominator","output","onZeroDenominator"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f352f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[5].op`

Schema位置：`#/definitions/computeOperator/oneOf/5/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="ratio" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "ratio" | 用于选择@computeOperator · oneOf[5].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f352f70726f706572746965732f6e756d657261746f72"></a>

### `@computeOperator · oneOf[5].numerator`

Schema位置：`#/definitions/computeOperator/oneOf/5/properties/numerator`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | ratio分子数值字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f352f70726f706572746965732f64656e6f6d696e61746f72"></a>

### `@computeOperator · oneOf[5].denominator`

Schema位置：`#/definitions/computeOperator/oneOf/5/properties/denominator`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | ratio分母数值字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f352f70726f706572746965732f6f7574707574"></a>

### `@computeOperator · oneOf[5].output`

Schema位置：`#/definitions/computeOperator/oneOf/5/properties/output`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 算子写入的已声明页面字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f352f70726f706572746965732f6f6e5a65726f44656e6f6d696e61746f72"></a>

### `@computeOperator · oneOf[5].onZeroDenominator`

Schema位置：`#/definitions/computeOperator/oneOf/5/properties/onZeroDenominator`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["null","zero"] | Schema未设默认；装配/运行时默认见语义说明 | 分母为零或缺失时取空还是取零；必须显式声明，默认值会静默改数 |

| 允许值 | 解释与适用条件 |
|---|---|
| "null" | 零/缺分母时输出空值。 |
| "zero" | 零/缺分母时输出0。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f352f70726f706572746965732f7363616c65"></a>

### `@computeOperator · oneOf[5].scale`

Schema位置：`#/definitions/computeOperator/oneOf/5/properties/scale`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | const=100 | Schema未设默认；装配/运行时默认见语义说明 | 输出刻度；缺省产出 0–1 分数，100 产出 0–100。闭集只有 100，开放数值等于在算子里引入乘法表达式 |

| 允许值 | 解释与适用条件 |
|---|---|
| 100 | ratio输出乘100，匹配百分比原值展示。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f36"></a>

### `@computeOperator · oneOf[6]`

Schema位置：`#/definitions/computeOperator/oneOf/6`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","minuend","subtrahend","output"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f362f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[6].op`

Schema位置：`#/definitions/computeOperator/oneOf/6/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="delta" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "delta" | 用于选择@computeOperator · oneOf[6].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f362f70726f706572746965732f6d696e75656e64"></a>

### `@computeOperator · oneOf[6].minuend`

Schema位置：`#/definitions/computeOperator/oneOf/6/properties/minuend`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | delta被减数数值字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f362f70726f706572746965732f73756274726168656e64"></a>

### `@computeOperator · oneOf[6].subtrahend`

Schema位置：`#/definitions/computeOperator/oneOf/6/properties/subtrahend`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | delta减数数值字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f362f70726f706572746965732f6f7574707574"></a>

### `@computeOperator · oneOf[6].output`

Schema位置：`#/definitions/computeOperator/oneOf/6/properties/output`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 算子写入的已声明页面字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f37"></a>

### `@computeOperator · oneOf[7]`

Schema位置：`#/definitions/computeOperator/oneOf/7`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","groupBy","measures","rowKind"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f372f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[7].op`

Schema位置：`#/definitions/computeOperator/oneOf/7/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="groupSubtotal" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "groupSubtotal" | 用于选择@computeOperator · oneOf[7].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f372f70726f706572746965732f616c6c4d697373696e67"></a>

### `@computeOperator · oneOf[7].allMissing`

Schema位置：`#/definitions/computeOperator/oneOf/7/properties/allMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["null","zero"] | Schema未设默认；装配/运行时默认见语义说明 | 折叠输入全为空时显式选择 null 或 zero，缺省 null。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "null" | 零/缺分母时输出空值。 |
| "zero" | 零/缺分母时输出0。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f372f70726f706572746965732f67726f75704279"></a>

### `@computeOperator · oneOf[7].groupBy`

Schema位置：`#/definitions/computeOperator/oneOf/7/properties/groupBy`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 折叠分组的维度字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f372f70726f706572746965732f6d65617375726573"></a>

### `@computeOperator · oneOf[7].measures`

Schema位置：`#/definitions/computeOperator/oneOf/7/properties/measures`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 度量字段集合或分组。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f372f70726f706572746965732f6d656173757265732f6974656d73"></a>

### `@computeOperator · oneOf[7].measures[]`

Schema位置：`#/definitions/computeOperator/oneOf/7/properties/measures/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f372f70726f706572746965732f726f774b696e64"></a>

### `@computeOperator · oneOf[7].rowKind`

Schema位置：`#/definitions/computeOperator/oneOf/7/properties/rowKind`。目标：[#/definitions/rowKindMark](compute.md#schema-232f646566696e6974696f6e732f726f774b696e644d61726b)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/rowKindMark | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 算子写入汇总行类别的声明。 |

<a id="schema-232f646566696e6974696f6e732f726f774b696e644d61726b"></a>

### `@rowKindMark`

Schema位置：`#/definitions/rowKindMark`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["field","value"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 折叠行写入的行类别字段与取值；表格按同一闭集识别呈现档位 |

<a id="schema-232f646566696e6974696f6e732f726f774b696e644d61726b2f70726f706572746965732f6669656c64"></a>

### `@rowKindMark.field`

Schema位置：`#/definitions/rowKindMark/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f726f774b696e644d61726b2f70726f706572746965732f76616c7565"></a>

### `@rowKindMark.value`

Schema位置：`#/definitions/rowKindMark/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["subtotal","total"] | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "subtotal" | 分组小计行标记。 |
| "total" | 全局合计行标记。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f372f70726f706572746965732f6c6162656c537566666978"></a>

### `@computeOperator · oneOf[7].labelSuffix`

Schema位置：`#/definitions/computeOperator/oneOf/7/properties/labelSuffix`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 分组小计标签后缀。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f38"></a>

### `@computeOperator · oneOf[8]`

Schema位置：`#/definitions/computeOperator/oneOf/8`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","measures","rowKind","label"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[8].op`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="grandTotal" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "grandTotal" | 用于选择@computeOperator · oneOf[8].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f616c6c4d697373696e67"></a>

### `@computeOperator · oneOf[8].allMissing`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/allMissing`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | enum=["null","zero"] | Schema未设默认；装配/运行时默认见语义说明 | 折叠输入全为空时显式选择 null 或 zero，缺省 null。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "null" | 零/缺分母时输出空值。 |
| "zero" | 零/缺分母时输出0。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f6d65617375726573"></a>

### `@computeOperator · oneOf[8].measures`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/measures`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 度量字段集合或分组。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f6d656173757265732f6974656d73"></a>

### `@computeOperator · oneOf[8].measures[]`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/measures/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f726f774b696e64"></a>

### `@computeOperator · oneOf[8].rowKind`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/rowKind`。目标：[#/definitions/rowKindMark](compute.md#schema-232f646566696e6974696f6e732f726f774b696e644d61726b)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/rowKindMark | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 算子写入汇总行类别的声明。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f6c6162656c"></a>

### `@computeOperator · oneOf[8].label`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/label`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | required=["field","value"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 人类可读标签，不代替稳定id。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f6c6162656c2f70726f706572746965732f6669656c64"></a>

### `@computeOperator · oneOf[8].label.field`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/label/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f382f70726f706572746965732f6c6162656c2f70726f706572746965732f76616c7565"></a>

### `@computeOperator · oneOf[8].label.value`

Schema位置：`#/definitions/computeOperator/oneOf/8/properties/label/properties/value`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 当前分支的固定值或绑定取值。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f39"></a>

### `@computeOperator · oneOf[9]`

Schema位置：`#/definitions/computeOperator/oneOf/9`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","categoryField","valueField","columns"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[9].op`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="pivot" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "pivot" | 用于选择@computeOperator · oneOf[9].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f63617465676f72794669656c64"></a>

### `@computeOperator · oneOf[9].categoryField`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/categoryField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 类别维度字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f76616c75654669656c64"></a>

### `@computeOperator · oneOf[9].valueField`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/valueField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 主要数值字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f636f6c756d6e73"></a>

### `@computeOperator · oneOf[9].columns`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/columns`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1 | Schema未设默认；装配/运行时默认见语义说明 | 列或透视输出列的有序声明，按所属分支解释。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f636f6c756d6e732f6974656d73"></a>

### `@computeOperator · oneOf[9].columns[]`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/columns/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 每个数组项 | required=["output","categories"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f636f6c756d6e732f6974656d732f70726f706572746965732f76616c75654669656c64"></a>

### `@computeOperator · oneOf[9].columns[].valueField`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/columns/items/properties/valueField`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 主要数值字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f636f6c756d6e732f6974656d732f70726f706572746965732f6f7574707574"></a>

### `@computeOperator · oneOf[9].columns[].output`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/columns/items/properties/output`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 算子写入的已声明页面字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f636f6c756d6e732f6974656d732f70726f706572746965732f63617465676f72696573"></a>

### `@computeOperator · oneOf[9].columns[].categories`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/columns/items/properties/categories`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 有序类别取值，取第一个命中的 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f636f6c756d6e732f6974656d732f70726f706572746965732f63617465676f726965732f6974656d73"></a>

### `@computeOperator · oneOf[9].columns[].categories[]`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/columns/items/properties/categories/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f6b65794669656c6473"></a>

### `@computeOperator · oneOf[9].keyFields`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/keyFields`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支可选 | uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | pivot保留的分组键字段。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f392f70726f706572746965732f6b65794669656c64732f6974656d73"></a>

### `@computeOperator · oneOf[9].keyFields[]`

Schema位置：`#/definitions/computeOperator/oneOf/9/properties/keyFields/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f3130"></a>

### `@computeOperator · oneOf[10]`

Schema位置：`#/definitions/computeOperator/oneOf/10`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","sources","keys"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31302f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[10].op`

Schema位置：`#/definitions/computeOperator/oneOf/10/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="unionKeys" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "unionKeys" | 用于选择@computeOperator · oneOf[10].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31302f70726f706572746965732f736f7572636573"></a>

### `@computeOperator · oneOf[10].sources`

Schema位置：`#/definitions/computeOperator/oneOf/10/properties/sources`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 按声明顺序参与组织键并集的完整结果数据源 ID |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31302f70726f706572746965732f736f75726365732f6974656d73"></a>

### `@computeOperator · oneOf[10].sources[]`

Schema位置：`#/definitions/computeOperator/oneOf/10/properties/sources/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31302f70726f706572746965732f6b657973"></a>

### `@computeOperator · oneOf[10].keys`

Schema位置：`#/definitions/computeOperator/oneOf/10/properties/keys`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 各来源及产出字段契约中同名、类型与单位相容的标量维度键；只投影键 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31302f70726f706572746965732f6b6579732f6974656d73"></a>

### `@computeOperator · oneOf[10].keys[]`

Schema位置：`#/definitions/computeOperator/oneOf/10/properties/keys/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f3131"></a>

### `@computeOperator · oneOf[11]`

Schema位置：`#/definitions/computeOperator/oneOf/11`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["op","keys"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31312f70726f706572746965732f6f70"></a>

### `@computeOperator · oneOf[11].op`

Schema位置：`#/definitions/computeOperator/oneOf/11/properties/op`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="distinct" | Schema未设默认；装配/运行时默认见语义说明 | 选择具名算子，不接受表达式。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "distinct" | 用于选择@computeOperator · oneOf[11].op分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31312f70726f706572746965732f6b657973"></a>

### `@computeOperator · oneOf[11].keys`

Schema位置：`#/definitions/computeOperator/oneOf/11/properties/keys`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "array" | 本分支必填 | minItems=1; uniqueItems=true | Schema未设默认；装配/运行时默认见语义说明 | 用于严格去重的标量字段引用列表；同键多行其他字段值必须完全一致 |

<a id="schema-232f646566696e6974696f6e732f636f6d707574654f70657261746f722f6f6e654f662f31312f70726f706572746965732f6b6579732f6974656d73"></a>

### `@computeOperator · oneOf[11].keys[]`

Schema位置：`#/definitions/computeOperator/oneOf/11/properties/keys/items`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 每个数组项 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

## 语义规则与反例（生成）

- `compute-operator-inputs`：算子引用的字段已声明、角色相容、数值算子输入为数值类型。反例：`compute-undeclared-field`、`compute-role-mismatch`、`compute-non-numeric-input`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-operator-outputs`：算子产出字段已声明、不重名、不来自外部响应。反例：`compute-duplicate-output`、`compute-output-with-query-field`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-folding-collapsible`：折叠算子只能作用于显式声明 collapsible 的度量字段。反例：`compute-fold-non-collapsible`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-row-kind-field`：行类别字段必须是可空的 string 维度。反例：`compute-row-kind-not-string`、`compute-row-kind-not-nullable`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-pivot-categories-unique`：透视类别取值只能映射到一个目标列。反例：`compute-pivot-duplicate-category`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-output-not-in-rows`：算子产出字段不得出现在数据行中。反例：`compute-output-in-inline-rows`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [compute-page](examples/compute-page.json)：完整合法页面；查询仅为静态契约证据。
- [cross-source-page](examples/cross-source-page.json)：完整合法页面；查询仅为静态契约证据。
- [union-keys-demo](examples/union-keys-demo.json)：完整合法页面；查询仅为静态契约证据。
- [reference-export-compute-branches](examples/reference-export-compute-branches.json)：完整合法页面；查询仅为静态契约证据。
- [period-comparison-demo](examples/period-comparison-demo.json)：完整合法页面；查询仅为静态契约证据。
- [period-comparison-query-page](examples/period-comparison-query-page.json)：完整合法页面；查询仅为静态契约证据。
- [missing-organization-key](examples/missing-organization-key.json)：完整合法页面；查询仅为静态契约证据。
- [chart-global-benchmark](examples/chart-global-benchmark.json)：完整合法页面；查询仅为静态契约证据。
- [conditional-compute-demand](examples/conditional-compute-demand.json)：完整合法页面；查询仅为静态契约证据。
- [data-source-distinct](examples/data-source-distinct.json)：完整合法页面；查询仅为静态契约证据。

## 联合分支见证（生成）

- `#/definitions/computeOperator/oneOf/0`：[合法完整页面](examples/query-cascade-page.json)，JSON Pointer `#/dataSources/project-efficiency-bottom5/compute/0`。
- `#/definitions/computeOperator/oneOf/1`：[合法完整页面](examples/time-binding-branches-page.json)，JSON Pointer `#/dataSources/main/compute/0`。
- `#/definitions/computeOperator/oneOf/2`：[合法完整页面](examples/reference-export-compute-branches.json)，JSON Pointer `#/dataSources/calc/compute/1`。
- `#/definitions/computeOperator/oneOf/3`：[合法完整页面](examples/reference-export-compute-branches.json)，JSON Pointer `#/dataSources/fill-0/compute/0`。
- `#/definitions/computeOperator/oneOf/3/properties/range/anyOf/0`：[合法完整页面](examples/reference-export-compute-branches.json)，JSON Pointer `#/dataSources/fill-0/compute/0/range`。
- `#/definitions/computeOperator/oneOf/3/properties/range/anyOf/1`：[合法完整页面](examples/reference-export-compute-branches.json)，JSON Pointer `#/dataSources/fill-1/compute/0/range`。
- `#/definitions/computeOperator/oneOf/3/properties/range/anyOf/2`：[合法完整页面](examples/reference-export-compute-branches.json)，JSON Pointer `#/dataSources/fill-2/compute/0/range`。
- `#/definitions/computeOperator/oneOf/4`：[合法完整页面](examples/reference-export-compute-branches.json)，JSON Pointer `#/dataSources/calc/compute/2`。
- `#/definitions/computeOperator/oneOf/5`：[合法完整页面](examples/query-numeric-tolerance.json)，JSON Pointer `#/dataSources/samples/compute/0`。
- `#/definitions/computeOperator/oneOf/6`：[合法完整页面](examples/period-comparison-demo.json)，JSON Pointer `#/dataSources/comparison/compute/4`。
- `#/definitions/computeOperator/oneOf/7`：[合法完整页面](examples/compute-page.json)，JSON Pointer `#/dataSources/targets/compute/2`。
- `#/definitions/computeOperator/oneOf/8`：[合法完整页面](examples/compute-page.json)，JSON Pointer `#/dataSources/targets/compute/3`。
- `#/definitions/computeOperator/oneOf/9`：[合法完整页面](examples/query-cascade-page.json)，JSON Pointer `#/dataSources/project-efficiency-bottom5-stages/compute/0`。
- `#/definitions/computeOperator/oneOf/10`：[合法完整页面](examples/period-comparison-demo.json)，JSON Pointer `#/dataSources/comparison/compute/0`。
- `#/definitions/computeOperator/oneOf/11`：[合法完整页面](examples/data-source-distinct.json)，JSON Pointer `#/dataSources/region-dept-rules/compute/0`。
