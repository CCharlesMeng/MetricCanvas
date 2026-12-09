# 数据槽、字段绑定与格式

data槽把组件关联到页面数据源；字段绑定引用该槽中的结果字段，可用显式source指定受支持的其它槽。match按声明维度取值选择对应行，不能充当通用查询表达式。

**对象字段绑定默认 main（6.116）**

字符串字段绑定 `"change"` 始终引用组件的 `main` 数据槽。从6.116起，共用字段绑定的表格、指标卡、图表等组件中，对象写法也可省略 `data`：

```json
{"title":"变化量","field":{"field":"change","format":"number-2-signed"}}
```

等价于显式写 `{"data":"main","field":"change","format":"number-2-signed"}`。省略始终固定指向 `main`，多数据源组件也相同；引用补充数据槽时继续显式填写 `data`。组件自己的 `data` 绑定仍按原规则声明，不因只有一个数据源而推断任意槽名。`data:null`、空字符串、未知槽及 main 中不存在的字段继续报错，不会尝试其他槽。只放宽 `FieldBinding` 的静态对象及 `byFilter.cases` 叶子；用于搜索、选择等位置的 `FieldReference` 对象仍须声明 `data`。

`format`、`missingText`、`match` 和字段默认格式的优先级保持。引擎只在解析后的运行态补齐 `main`，不改写输入、持久化简写、数据行、导航输入或 `echartsOption` 的任意对象。显式旧声明继续可读；6.115及更早版本不能声明对象省略槽的新写法。字段净增0，默认槽解析由引擎统一承担。

合成入口 `/pages/number-precision-five` 覆盖单源表格显式/省略槽对照、多源明确读取 main、指标卡与柱图；来源全为 inline，不代表真实 DQE/Relay 验收。表格对照的 `explicitChange` 是与 `change` 相同原值的独立字段，避免重复绑定同一列。


显式格式、精度与百分刻度见下文“显式数值格式与精度”；时间、单位及货币选择分别由对应章节定义。

text不执行HTML，日期格式只格式化日期值。语义HTML须用专用字段类型。

<a id="time-format"></a>

## 时间格式串与固定 UTC+8（6.102）

组件字段绑定的 `format` 继续接受原有字符串预设，新增结构 `{"type":"time","pattern":"YYYY-MM-DD HH:mm:ss"}`。不增加表格列级字段，不配置其它时区。仅显式采用此对象的绑定转换；旧 `date`、`date-month-day` 与文本行为保持。`defaultFormat` 和参数/筛选文本引用继续使用原有字符串预设。

```json
{"title":"创建时间","field":{"data":"main","field":"createdAt","format":{"type":"time","pattern":"YYYY-MM-DD HH:mm:ss"}}}
```

按固定 UTC+8 换算后再格式化，不依赖运行机器时区，也不采用历史夏令时。`2026-11-09T18:30:00Z` 显示为 `2026-11-10 02:30:00`。`pattern` 为1—100字符，支持区分大小写的 `YYYY`、`MM`、`DD`、`HH`、`mm`、`ss`，以及连字符、斜杠、冒号、点、空格、T、年月日时分秒；至少一个有效 token。示例：`YYYY-MM-DD`、`YYYY/MM/DD HH:mm`、`HH:mm:ss`、`YYYY年MM月DD日`。不执行脚本或任意格式表达式。

输入支持以下明确结构，不调用浏览器的宽松日期字符串解析：

- ISO 日期时间，含 `Z`、`±HH:mm`、`±HHmm` 或无时区；秒可省略，小数秒支持1—9位并截取毫秒。明确偏移按实际时刻换算，不重复加八小时。
- 年在前的日期：`YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY.MM.DD`、`YYYY年MM月DD日`（分隔形式的月日允许单数位），以及 `YYYYMMDD`；后接空格或 T 及 `HH:mm[:ss]` / `HHmm[ss]`，紧凑的 `YYYYMMDDHHmm[ss]` 也支持。空格后缀 UTC/GMT 表示 UTC。
- 10位 Unix 秒或13位 Unix 毫秒时间戳，支持数值或数字字符串、负值及最多3位小数；零也有效。8位数字只按紧凑日历日期解释，11/12位及微秒/纳秒时间戳不猜测单位。

**无时区输入统一解释为 UTC**；纯日期按 UTC 零点解释。需要表示本地时刻时，来源须携带 `+08:00`，例如 `2026-11-10T02:30:00+08:00`。字段可保持来源已有的 string/number/datetime 类型；查询标量失配保留的原文证据也可在此展示格式下解析，但不提升为有效业务值。

严格检查日历、时分秒和偏移（最大±14:00）；错误日期、歧义日/月顺序、越界年份及无法识别的输入保留原文，表格沿用格式不兼容诊断。空值沿用 `missingText`，默认 `—`。不重写结果快照、查询、排序、筛选、行键或导航。

表格、PDF/PNG 和 Excel 共用格式化逻辑；Excel 将转换结果写为文本，空值沿用原有空单元格/缺失文案规则，避免集成应用再次解释时区。枚举名称仍优先于普通格式；原始值和交互编码保持。

完整合成入口 `/pages/table-time-format` 展示原始值、UTC+8 时间与日期、跨年、非法值和空值，并提供 Excel；不依赖后端，也不代表真实 DQE/Relay 验收。

<a id="dictionary-format"></a>

## 展示字典格式（6.145）

标量 `string` / `number` 字段的 `defaultFormat` 与组件字段绑定的 `format` 支持声明 `{"type":"dictionary","id":"<字典标识>"}`，与字符串预设及 `{"type":"time",...}` 并列。字典标识遵循标准 `id` 格式，引用集成应用通过 Embed 挂载参数 `displayDictionaries` 全局注册的具名展示字典（支持静态映射对象或纯函数），页面元数据不写字符串裁剪或正则语法。

```json
{
  "org-key": {
    "type": "string",
    "role": "dimension",
    "queryField": "代表处",
    "defaultFormat": { "type": "dictionary", "id": "rep-office-short" }
  }
}
```

- **仅作用于展示与导出**：用于明细表单元格、地图散点标签/悬浮标题/固定摘要，以及 Excel（浏览器与集成应用导出）和 PDF/PNG 静态导出；不改写结果快照、`rowKey`、页头候选、点击回写、底图地理匹配、排序、筛选或 DQE 查询值。
- **显式生效与覆盖**：仅显式声明 `dictionary` 格式的字段或绑定生效，未声明页面与字段保持原值。单组件/单列可在绑定处用 `"format": "text"` 局部恢复原文。表格列同时声明 `enumValues` 时，`enumValues` 优先；地图同时收到旧集成应用 `regionMap.displayNames` 时，页面显式 `dictionary` 格式优先。
- **安全回退与导出冻结**：集成应用未注册对应 `id`、函数抛错或返回空白/非字符串时自动回退原值。触发导出时，引擎在生成导出视图或工作簿前对当次数据行的取值预求值冻结为纯静态映射。6.144 及更早版本不得声明；`boolean`、`date`、`datetime`、`money` 等字段不可声明。

## 显式数值格式与精度

6.123 起普通数值默认使用英文逗号千分位：未声明格式的真实数字、`number`、`number-0/1/2/3/4/5` 及已有 `-signed` 格式均分组。`number` 只分组，不引入精度截断，科学计数文本保持；其他格式保留原最大精度、去尾零、半值远离零与舍入零规则。`number-grouped` / `number-grouped-signed` 兼容原有最多三位小数规则，不作为其他格式的替代。

显式关闭复用 format/defaultFormat：`number-ungrouped`、`number-0/1/2/3/4/5-ungrouped`；带符号版本为 `number-ungrouped-signed`、`number-1/2/3/4/5-ungrouped-signed`，没有 `number-0-ungrouped-signed`。例如 `{"data":"main","field":"amount","format":"number-2-ungrouped"}` 显示 `12345.68`，同值 `number-2` 显示 `12,345.68`。字段默认、组件绑定、组件常量、数字参数与筛选文本引用共用这些预设；新预设要求 Schema6.123，旧版本不得声明。未声明格式的字符串不转为数字，显式 text 保持原文；percent-*、百分点、日期、期间、金额及数量缩放仍沿用各自规则。年份和数字编号需要原样显示时应显式采用 ungrouped。

这是用户确认的存量展示语义调整：旧页面随新引擎默认分组，不按旧 schemaVersion 保留无千分位；原值、查询、计算、排序、导航值与权限保持。XLSX 保留原始数字和数值类型，数字格式同步分组与 ungrouped，小于1e-6的无精度数字沿用科学计数以免精度截断。实现由共享格式化与导出模块承担，无新增字段。完整合成场景 `/pages/number-default-grouping` 对照未配置格式、精度、显式关闭、带符号、字段默认、常量和数字参数；旧 `/pages/number-precision-five`、`/pages/chart-number-format` 无需迁移即可观察新默认。

组件绑定的显式format优先；未声明时先按可信字段类型、币种、单位及语义格式选择统一规则，再回退字段defaultFormat；不从指标名或字段id猜测。number保留数值语义，number-0四舍五入显示整数，number-1/2/3/4/5控制最多小数位，number-grouped千分位；compact-wan/yi是数量单位缩放。percent-*直接以原数值加百分号，0.42不自动变42%；需要ratio.scale:100或正确的原始刻度。

6.113 新增 `number-0`，绑定可写 `{"data":"main","field":"amount","format":"number-0"}`，字段默认用 `defaultFormat:"number-0"`，数字参数及筛选文本引用也可使用。默认加千分位、不缩放，四舍五入到整数（半值远离零）：`12.4 → 12`、`12.5 → 13`、`-12.5 → -13`，`±0.4` 与负零均显示 `0`，缺失仍显示 `—`。只改变展示，原值、计算、排序不变；Excel 保留数值原值，使用原生整数数字格式，编辑后仍按整数显示。6.112 及更早版本不能声明，未新增 `number-0-signed`。合成场景 `/pages/number-precision-five` 覆盖表格显式格式、字段默认、指标卡、柱图及数字参数标题。

6.107 补齐 `number-3`、`number-4`、`number-5` 及对应的 `-signed` 格式，分别最多保留三、四、五位小数，四舍五入后去掉末尾零，不补零、默认加千分位、不缩放。格式名仍为封闭枚举，不支持 `number-6` 或 `number-6-signed`。组件 `format`、字段 `defaultFormat`、数字参数及筛选文本引用共用这些预设；6.106 及更早版本不能声明新预设，旧格式的其他精度和舍入规则保持。

组件显式 `percent-0/1/2` 保持对应最大精度，微小非零值如 `0.0001` 显式用 `percent-2` 显示 `0%`；作为来源默认建议时按统一语义规则自适应显示 `0.0001%`。零与缺失分别显示 `0%` 与缺失文案。格式仅改变展示，不修改原始数值、计算、排序或筛选；只改组件显示时保留共享字段契约及其他消费者。

<a id="numeric-value-display"></a>

## 整数与缺失值的统一显示

系统缺失占位符统一为单个长横线 `—`（U+2014）。表格、指标卡、进度环、仪表、图表画布及悬浮提示使用同一文案。百分比缺失也显示 `—`，不追加百分号或单位。旧 `--`、`–`、`-`、`- -`、`--%`、`- -%` 仅在作为缺失占位配置时归一，其他显式业务 `missingText` 保留。真实字符串不改写。null、undefined 和非有限数值是缺失，0 和 false 仍为真实值。空结果沿用“暂无数据”。已有页面随引擎生效，无需修改 Schema 版本。用 `/pages/numeric-value-display` 和 `/pages/semantic-numeric-display` 的合成数据验收。

屏幕数值预设在原精度、千分位及单位换算后，舍弃小数末尾零；若小数部分全为零，就省略小数点。例如 `number-2` 的 50 显示 `50`，`percent-1/2` 的 50 均显示 `50%`，`compact-wan-1` 的 10000 显示 `1万`。舍入后成为整数也遵循此规则；非整数按声明精度四舍五入后舍弃小数末尾零，如 `number-2` 的 12.5 显示 `12.5`。带符号、金额、百分点与图表默认格式共用这一规则，仅改变展示文本，不改变原值、计算、排序或导出数值类型。

XLSX 保留数值单元格的原始值及数值类型。基础 `number-0/1/2/3/4/5`、`number-signed` 及其已有带符号/千分位版本统一使用原生数字格式，最多小数位、去尾零、千分位及正负号与页面一致。普通数值舍入为零时统一显示 `0`，不显示负零；带符号数字的正负号同样以舍入结果判断。Excel 中有小数精度的列通过原生条件数字格式去掉整数后多余的小数点，并去掉舍入零的符号；规则按同列、同格式合并连续区域，父子表按最终工作表位置生成，编辑数值后继续生效。条件格式不写回原始值，不使用 TEXT 公式替代数字。固定单位和百分比复用 Excel 原生数字格式。百分比字段 `12.5` 仍保存为 `12.5`，显示 `12.5%`。`yoy-p-signed` 的小数比例按原始比例使用 Excel 的百分比格式，超限仍显示阈值。自适应格式按可表达的档位复用格式。Excel 无法原生表达万、亿等除数时，按原始数值和单位导出，并在列标题标注原始单位或「原值」。工作簿最多写入 200 种自定义数字格式，包含条件格式。格式预算用完时，比例复用基本比例格式，其他数字使用 Excel 常规显示，日期格式优先保留。真实横杠保留为文本，默认缺失导出为空单元格，显式缺失文案仍导出为文本。

完整合成场景 `/pages/numeric-value-display` 覆盖表格、指标卡、缺失进度环、整数百分比、真实零、负数、单位缩放和自定义缺失文案；图表标签、提示和坐标轴在 `/pages/chart-number-format` 对照。


## 统一语义格式（6.93）

不增加字段；复用 `format` / `defaultFormat` 和现有类型、币种、单位，补充封闭格式预设。组件显式 `format` 始终优先；新语义预设的 `defaultFormat` 可显式区分单位相同但用途不同的指标，其次才按字段语义选档。money 的 currency 决定 CNY/USD，原始金额保持基本货币单位。数值的百分号单位或百分比来源格式表示 0–100 刻度。人/户/个默认计数，核/卡/台默认资源量，分钟默认套餐时长，条默认消息；Bytes/KB至YB及对应bit或每秒单位默认容量/速率。没有可信单位的普通number沿用既有格式，不猜测。

所有阈值先按原始绝对值选档，再四舍五入，保留负号；小数末尾零舍弃。移动端按集成应用视口宽度不超过760px识别，PC/SSR默认使用PC档；窄PC组件仍按PC档。人民币1万至10万仅此一档在移动端和PC有精度差异。

| 类型/格式 | 按原始绝对值选档 |
|---|---|
| `cny-adaptive` | <1万：整数元；1万至10万：移动最多1位/PC最多2位小数万；10万至1亿：整数万；1亿至10亿：最多2位小数亿；10亿起：最多1位小数亿 |
| `usd-adaptive` | <1万：整数美元；1万至100万：最多1位小数K；100万至1亿：整数K；1亿起：整数M。两端一致，不换汇 |
| `percent-adaptive` / `percent-adaptive-signed` | <10%：最多2位小数，微小非零值增加到首个非零小数位，0.001%保留；10%至100%：最多1位；100%至500%：整数。原始绝对值严格超过500%时，正值显示 `>500%`，负值显示 `<-500%`。signed在阈值内的正值加+，零无符号；两端一致 |
| `percent-raw` | 个性化百分比保留原始精度并附加%，99.999显示99.999%，0.001显示0.001%；不乘100 |
| `count-adaptive` | <1万：整数；1万至10万：最多1位小数万；10万起：整数万，保留声明单位 |
| `resource-adaptive` | <1万：整数原单位；1万至1亿：最多2位小数万原单位；1亿起：最多2位小数亿原单位 |
| `bytes-adaptive` | 按声明输入单位做1024级进，Bytes、KB、MB、GB、TB、PB、EB、ZB、YB；基本单位取整，其余最多2位小数。bit和byte不互换，/s不丢失；超过YB仍以YB显示 |
| `minutes-adaptive` | <1000分钟：整数分钟；1000至10000分钟：最多2位小数千分钟；10000起：最多2位小数万分钟 |
| `messages-adaptive` | <1万条：整数条；1万起：最多2位小数万条 |
| `billing-hours` | 明确以秒为原值，除以3600显示最多2位小数小时；即使原始field.unit为秒，展示也为小时。不得对已是小时的值再次使用 |

资源TB和存储TB使用相同基础单位时，通过 `defaultFormat:"resource-adaptive"` 显式选择前者；默认TB为存储容量。计费必须显式选择 `billing-hours`，不能仅看到秒就推断为计费。人力精确到个人时，组件写 `format:"number-grouped"` 并声明单位“个”；不会缩放为万。资源率明确写 `format:"percent-2"` 保持最多两位精度；SLO/SLA可写 `format:"percent-raw"`，保留99.999或0.001等原始精度。小于1e-20的自适应百分比保留原始科学计数文本，避免归零。

同比/环比沿已有 `delta` 后 `ratio(scale:100)` 声明：当 ratio 的分子引用前序 delta 输出，分母与该 delta 的减数字段相同时，引擎识别为相对变化；基期缺失、零或负数时返回null并显示 `—`，不依赖 `onZeroDenominator` 伪造零。一般 ratio 相除保留原有正负分母及零处理。比率变化项显示正负号，指标卡默认不显示趋势箭头，表格按显式 `arrowRule` 决定；绝对变化项沿原规则。展示格式和单位缩放不改变计算、筛选、排序、原始行或Excel数值类型；Excel的自适应文字为导出时冻结的显示格式。

百分比与百分点在舍入前判断。所有 `percent-*` 格式和普通数字配展示单位 `%`、`％` 或 `P` 都默认生效。超过 500% 显示 `>500%`，低于 -500% 显示 `<-500%`；百分点使用 P 后缀，比例输入的 `yoy-p-signed` 按原值 ±5 判断。恰好等于端点按原精度和符号展示。金额、数量及普通数字沿用各自格式。指标卡、地图提示、表格及 Excel 共用此规则；表格列显式声明 `absoluteDisplayLimit` 时优先使用该列原值阈值。方向箭头由组件的独立规则控制，表格列见 [列级上下箭头](components/table.md#table-trend-arrows)。已有页面随引擎采用本规则，百分数原值、精度档位和 Schema 版本保持。

完整内联合成入口 `/pages/semantic-numeric-display` 展示上述规则、移动/PC切换、显式例外、增长基期和图表缺失字符；不代表真实DQE或线上发布。

<a id="english-unit-localization"></a>

## 英文数值单位换算与量词隐藏（ADR-0133）

切换至英文运行态（如 `locale: "en-US"`）时，渲染引擎直接基于原始数值与现有格式预设完成英文展示换算，不新增任何页面元数据字段：

- **非金额数值千/万/亿换算**：`compact-wan*`、`compact-yi*`、`count-adaptive`、`resource-adaptive`、`messages-adaptive`、`minutes-adaptive` 按原始基础数值映射到英文国际分档：`1,000 → K`、`10,000 → 10K`、`1,000,000 → M`、`100,000,000 → 100M`、`1,000,000,000 → B`（如 `25,000` 显示 `25K`，`150,000,000` 显示 `150M`，`1,200,000,000` 显示 `1.2B`）。
- **中文量词自动隐藏**：英文下不展示仅用于中文计数习惯的量词（`个`、`家`、`户`、`条`、`人`、`次`），如 `2.5万家` 在英文下显示 `25K`。
- **真实物理/业务单位映射**：`天 → d`、`分钟 → min`、`小时 → h`、`核 → cores`、`卡 → cards`；百分点后缀（`points-1-signed`、`yoy-p-signed`）在中文保持大写 `P`，英文切换为小写 **`p`**（如 `+1.2p`、`>500p`）；`%` 及 `Bytes/KB/MB/GB/s` 等国际标准单位保持不变。
- **金额与币种解耦**：语言切换不自动触发换汇或变更真实币种。英文下 `CNY` 使用 `¥` 前缀配 `K/M/B`（`-no-yuan` 在小额下省略符号）；`USD` 在 `< 10,000` 区间由中文「美元」后缀转为 `$` 前缀，并补齐 `≥ 10^9` 的 `B` 档位。
- **导出冻结**：表导出（XLSX）与报告导出（PDF/PNG）在触发瞬间冻结当前 `locale`，导出期间页面切换语种不影响进行中的导出任务。
- 完整内联可观察场景见 `/pages/page-i18n-demo`。


## 百分比创作与覆盖边界

创作工具使用可信 `scale: "percent"`，或无冲突的 `%` / `％` 原始单位，确认原值已是百分数刻度。完整、部分和未知覆盖均可默认采用 `percent-2`；覆盖率只限制依赖全量分布的紧凑尺度推断。来源 `defaultFormat: "number*"` 是显示建议，不能覆盖已确认的百分数刻度；工具改用 `percent-2` 并返回 `PRESENTATION_FORMAT_ADJUSTED`，关联数据源和字段身份。来源原始描述保留。`fraction`、`unknown` 和已缩放刻度不能据名称猜为百分数，也不自动乘100。

已有页面或没有来源描述的显式默认格式保持；本批不重写已有页面或保存规则。显式百分格式的精度与原值边界见“显式数值格式与精度”。工具保留百分号及原值，并返回 `PRESENTATION_PRECISION_LIMIT`，不改成无单位的 number 来掩盖限制；需要核对时可在明细列显式用 `number` 查看原值。

场景 `/pages/authoring-percent-coverage` 使用程序格式决策对应的 inline 合成数据：12.5 显示 12.5%，微小正负值按自适应精度显示，在相邻原值列可核对，显式 `percent-1` 显示 12.5%。它验证渲染与覆盖优先级；真实查询覆盖、格式调整和精度告警由查询回归验证，不代表真实 DQE 或 Relay 已接入。local 直接编辑页面沿此相同格式语义，静态校验不宣称已验证来源业务刻度。

## 带符号普通数值（6.17起）

除 `number-0` 外，现有 `number` 格式都有对应的带符号版本，保留原格式的精度与千分位规则。`number-signed` / `number-1-signed` 从6.17起可声明，`number-2-signed` / `number-grouped-signed` 从6.18起可声明；三至五位格式及版本边界见“显式数值格式与精度”。`number-grouped-signed` 沿用当前千分位格式默认最多三位小数的舍入策略。

`number-signed` 保留 `number` 的原始数值精度，正数加 `+`、负数保留 `-`、零无符号；`number-1-signed` 保留一位小数后判断符号。`1.24` 显示 `+1.2`，`-1.24` 显示 `-1.2`，`0.04`、`-0.04` 与负零均显示 `0`。不乘100、不追加百分号，适用于天数或次数的绝对变化。单位仍由组件的单位声明提供。空值及非有限数值显示缺失文案。

```json
{ "data": "main", "field": "avg-decision-time-change", "format": "number-1-signed" }
```

表格数字列与指标卡变化项采用以上格式时，`colorRule.mode: "sign"` 的颜色及变化箭头与展示精度一致：舍入后零为普通文字且无箭头；显示非零才按正负映射颜色和方向。字段 `defaultFormat` 继承后遵循相同规则，显式绑定 `format` 仍优先。`fixed` 颜色继续按声明包含有效零。既有格式（包括 `percent-2-signed`）继续按原始值判断方向。仅影响展示，不修改查询、原始数据、计算或排序；6.16 可读但不能声明这些新格式。

## 带符号普通数值示例

| 原格式 | 带符号格式 | 版本下限 | 正数示例 | 零值示例 |
|---|---|---|---|---|
| `number` | `number-signed` | 6.17 | `+1.234` | `0` |
| `number-1` | `number-1-signed` | 6.17 | `+1.2` | `0` |
| `number-2` | `number-2-signed` | 6.18 | `+1.23` | `0` |
| `number-3` | `number-3-signed` | 6.107 | `+1.235` | `0` |
| `number-4` | `number-4-signed` | 6.107 | `+1.2346` | `0` |
| `number-5` | `number-5-signed` | 6.107 | `+1.23457` | `0` |
| `number-grouped` | `number-grouped-signed` | 6.18 | `+1,234.568` | `0` |

例如 `number-5-signed` 的 `1.234567` 显示 `+1.23457`，`1.2` 显示 `+1.2`，`±0.000004` 均显示 `0`，`±0.000005` 分别显示 `+0.00001`、`-0.00001`。三、四位格式以各自展示精度判断零。合成场景 `/pages/number-precision-five` 对照六种预设、表格字段默认、指标卡颜色与箭头、图表标签；操作见页面所在目录的 README.md。

`number-2-signed` 的 `±0.004` 均显示 `0`，`±0.005` 分别显示 `+0.01`、`-0.01`。`number-grouped-signed` 的 `±0.0004` 均显示 `0`，`±0.0005` 分别显示 `+0.001`、`-0.001`。所有带符号普通数值格式共用零值的符号、正负颜色及变化箭头规则。

## 按百万呈现

数值格式 `compact-million-0`、`compact-million-1`、`compact-million-2` 将原始值除以1,000,000，分别保留0、1、2位小数，使用千分位并附加“百万”。例如1,234,567分别显示“1百万”“1.2百万”“1.23百万”。仅改变展示，不改写数据源、查询或计算输入；小值仍按百万显示，不自动切回万/亿。空值显示“—”。

字段绑定示例（组件的 `main` 数据槽需绑定含 `revenue` 字段的数据源）：

```json
{ "data": "main", "field": "revenue", "format": "compact-million-2" }
```

也可在结果字段声明 `defaultFormat: "compact-million-2"`，由支持字段默认格式的组件继承；显式 `format` 优先。数值参数的文本引用可写 `{ "param": "target", "format": "compact-million-2" }`。当前 Schema 6.11 支持以上格式。

原始值必须以基础单位提供：金额字段若存人民币元，1,234,567元显示“1.23百万”，货币含义由字段标签或标题说明。不要把已经换算为百万的数据再次应用该格式；`unit: "百万"` 只是单位描述，不执行换算。`cny-adaptive` 按统一语义金额规则呈现。

<a id="numeric-value-color"></a>

## 显式数字颜色与图表标签（6.16）

表格列从6.99起可独立声明 `arrowRule`，支持与 `colorRule` 对称的固定规则和按正负映射规则：上箭头、下箭头或不显示均由声明决定，不由颜色推导。sign 的零/缺失不显示，fixed 包含有效零但排除缺失；精度判断复用数值方向语义。默认箭头前置，`position:"after"` 可后置，屏幕与 Excel 顺序一致。声明与导出见[列级上下箭头](components/table.md#table-trend-arrows)，入口 `/pages/table-trend-arrows`。

表格数字列及指标卡变化项可就地声明 `colorRule`。`{"mode":"fixed","color":"green"}` 对全部有效数字（包括零）固定染色；`{"mode":"sign","positive":"red","negative":"green"}` 按原始正负值映射；6.17新增的带符号普通数值格式按展示精度判断，见上节。颜色只接受 `red` / `green`；正负模式的零和所有模式的缺失值保持普通文字颜色。字段绑定必须为 `number` / `money`。同一字段在不同展示位置可使用不同规则，不从数据源或页面继承颜色。

`colorRule` 与表格 `visual: "signed"`、`dangerValues` 或指标卡旧 `tone` 同时声明时校验失败。旧页未使用新规则时保留旧染色与箭头行为；使用新规则的指标卡箭头独立按方向显示 ↑ / ↓；6.17新增的带符号普通数值格式按展示精度，其余按原始正负值，颜色不控制方向。

6.133 起，饼图表格式图例的数值字段列也使用同一颜色规则，声明见[图例数字着色](components/pieChart.md#pie-legend-color-rule)。

6.134 起，柱状图、折线图与柱线组合图的字段系列在[悬浮提示](components/barChart.md#chart-tooltip-color-rule)中也可使用该颜色规则。

柱状图、折线图和柱线混合图可声明 `categoryLabels: {"mode":"all","rotate":45}`，全部展示完整类别名称，不自动抽样隐藏或默认缩放到前20个类别。`mode: "auto"` 保留原有类别显示策略；`rotate` 范围为 -90—90。横向柱状图作用于类别Y轴。

同类图表可声明 `showValueLabels: true`，逐柱或逐节点常驻显示对应格式化数值，零值显示，缺失不伪造节点。混合图逐系列显示。堆叠柱显示各段值。数字格式服从字段绑定 `format` 优先于 `defaultFormat`，与 tooltip 一致。不得同时开启旧 `showPointLabels` / `showSegmentLabels` / `showStackTotalLabels`，以免重复显示。旧开关继续可读。

常驻数字贴近对应柱端或折线节点；密集场景也不把数字移到远离节点的交错行，不使用全局垂直避让拉开距离。图例和绘图区的空间仍独立预留，不能用移动数字代替图例布局。

表格需要优先在正常尺寸容器内展示全部列时，显式声明 `fit: "container"`。列 `width` 在此模式下作为比例权重，表头及内容允许完整换行；保留文字和短数字所需的最小列宽，窄容器允许表格内部横向滚动，不强制均分或无限压缩。普通表格高度可随内容增长，适配不删除列、不以省略号替代正文；embedded 与 forecastMatrix 仍保留其专用呈现约束。`fit: "content"` 保留内容及像素列宽优先的行为。

旋转标签与数值标签可以使图表高度增加，数字标签不会通过隐藏重叠标签自动省略。系列图例、坐标轴名称与绘图区的间距由统一运行时根据直接容器计算；页面不声明像素位置。静态导出保留这些标签。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。

6.15 新增 `period`：用于时间输入的统一展示，单点原值显示，范围“开始 至 结束”，同端点折叠为单点。`{filter, format:"period"}` 读取已应用状态；`{param, format:"period"}` 读取打开时的参数值。没有 period-compact 或自定义连接词。

<a id="field-selection"></a>

## 静态货币字段选择（6.38）

FieldBinding增加非递归`{byFilter:{filterId,cases:{RMB:{data:"main",field:"base-cny",format:"number-grouped"},USD:{data:"main",field:"base-usd",format:"number-grouped"}}}}`。cases叶子是原StaticFieldBinding（字符串或data/field/format/missingText/match对象），不能再次byFilter。控制筛选必须是required单选封闭枚举，cases穷尽有效选项，无默认货币兜底。FieldReference、导航行字段和compute输入仍是静态字段，不接受该分支。

校验遍历每个一致选择组合，覆盖非默认case的字段、槽、role、match、表格冲突及图表同轴货币。组合数量最多4096，超过时拆分页面。字段选择仅用于静态money字段；units存在时同case货币必须一致。运行和静态导出统一按已应用/捕获的筛选投影成静态叶子；没有合法选择时相关呈现等待选择，导出拒绝，不从首case猜货币。

所选字段的标签、单位和格式一起投影，覆盖对应表格列和金额消费者的旧单位文案；依赖该选择的表格清掉旧排序、表头条件、搜索和页码。XLSX在首次等待前冻结组件、筛选和所选case，保留基本单位数值与对应货币标题。图表、表格和计算仍保留两套静态字段，不将不同currency输入混加，也不用selectField制造伪CNY输出。

结果字段money支持显式CNY（元）和USD（美元）；currency不执行汇率转换。`usd-adaptive`按统一美元/K/M档位显示，并非汇率换算；`cny-adaptive`继续人民币元/万/亿规则。金额格式必须与静态货币一致。已有组件另显示单位时优先number-grouped等纯数字格式，避免重复单位。

完整场景：[金额与币种](examples/currency-selection-page.json)。

字段选择投影只替换表格字段列标题与单位；显式指标行label、系列label/name和组件业务标题保持上下文含义。money自适应格式已带货币单位时不再追加独立unit，避免双重单位。

<a id="chart-constant-values"></a>

## 图表配置项常量取值（6.59）

柱图与折线图的每个 series 使用 field 或 value 二选一；饼图、地图与仪表的主数值使用 valueField 或 value 二选一。保留全部旧字段写法，不能将 value 嵌在 field 下。常量为有限数字或 null；地图 tooltipFields 和 pinnedSummary.fields 的展示项也支持标量 value。

```json
{"series":[{"field":"actual","label":"实际值"},{"value":2,"label":"基线"}]}
```

value:0 是有效常量；null 遵循该图表的缺失行为。常量可同级声明 format、unit、currency 和 missingText；字段分支的格式仍写在原绑定中。常量不继承其他系列的格式，不自动换算刻度；cny-adaptive/usd-adaptive 要求显式匹配的 CNY/USD。显式混合图的常量系列需要 unit，并继续校验同轴单位和币种。常量与普通系列一样参与堆叠、合计、图例、标签和tooltip；actual/forecast 仍受统计月边界约束。

多行位置沿当前行集逐项取常量，不改变查询或数据快照。饼图为每个现有类别取同一个值；地图为现有地域取值，不给底图中缺少记录的地域补数。结构字段（横轴、类别、地域身份、匹配、层级和 action 行引用）继续要求真实字段。仪表 props.value 可在未声明组件 data 时独立显示。

图表级 emptyBehavior 缺省/default 保持原空态；showConstants 在查询成功零行时允许呈现常量。该策略不绕过加载和错误，不补造类别、地域或业务行；空横轴折线仍保留空图。数据有行但数值均为 null 不属于零行；常量系列仍沿这些类别呈现。无数据源的纯常量仪表直接显示，不需要 showConstants。

沿真实行展开的常量点保留原行点击上下文；没有真实行时不制造字段或行身份。运行时和静态导出共用取值及空态规则。场景：[chart-constant-values-page](examples/chart-constant-values-page.json)，浏览器入口与步骤见 pages/capabilities/chart/README.md。

## 百分点差值（6.77）

`points-1-signed` 将已计算的百分点差值显示为 `+10P`、`-2.5P` 或 `0P`，保留一位小数，不乘100。输入比例若采用0–1刻度须先在指标契约中明确转换为百分点刻度；不自动猜测。空值显示缺失文案，舍入为零时不带正负号，方向和颜色同样为中性。展示在舍入前判断原值。大于 500 显示 `>500P`，小于 -500 显示 `<-500P`，恰好等于 ±500 显示 `+500P` 或 `-500P`。计算、排序、筛选及 Excel 单元格保留原始数值。常规示例 `/pages/period-comparison-demo`，阈值示例 `/pages/metric-card-value-color`。

<a id="chart-number-format"></a>

## 柱线图数值格式一致性

柱状图、折线图及柱线混合图的数值标签和悬浮提示统一调用通用格式化：组件字段绑定 `format` 优先，其次字段 `defaultFormat`；常量使用自身 `format`。字段或常量均未声明格式时，默认采用 `number-2`，非整数保留两位小数；不自动分组或缩放为万。显式 `number` 可保留原值。真实零保留；缺失节点不补零，悬浮提示使用绑定的 `missingText` 或“—”。系列图例显示名称，名称中的数字不作为度量格式化。

柱图、折线图、柱线混合图和横向条形图共用数值轴呈现：单位默认水平显示在轴末端（纵向图为轴顶，双轴分别显示），纵向左轴的单位与刻度数字右对齐，右轴左对齐，并保持相同的轴边间距。默认12px刻度字号下，轴顶单位与下方最高刻度数字的文字边界净距为16px；横向数值轴保持末端间距。除百分号外，刻度只显示数字。单位优先使用系列显式 `unit`，未声明时读取字段单位或格式明确拥有的单位；显式空字符串不显示轴单位。没有单位依据时不猜测。同轴单位冲突时不取第一系列的单位，也不自动分轴。

同轴格式一致时保留其精度、正负号及换算口径，将单位从刻度移到轴标题。自适应金额、计数、资源、字节和时长依据本轴全部有效系列输入的最大绝对值选择统一缩放档位，零、负值及较小刻度沿用该档位，不逐刻度换单位；例如输入125000人，轴顶显示“万人”，5000刻度显示“0.5”。自适应轴至少保留两位小数的表达能力，避免小刻度被取整为零。百分比不乘100，每个刻度值后显示“%”（如“10%”“20%”），不再单独显示轴顶百分号。坐标轴刻度维持数值表达，标签和悬浮提示沿用各自格式的阈值文案。同轴格式不一致时采用不带缩放的 `number-2`，有一致单位时仍显示该单位；不同百分比格式可共用百分比轴。隐藏轴同时隐藏单位标题，显式 `echartsOption` 继续优先。

系列标签和悬浮提示继续使用各自完整格式，可按单值自适应选档。图例、数据、查询、计算及排序保持。轴单位不通过删除格式化字符串后缀实现；轴和单值格式共享缩放档位定义，分别负责数字和单位的布局。

旧 `showSegmentLabels`、`showStackTotalLabels`、`showPointLabels` 也遵循上述优先级；`reportForecast` 不再隐式将无格式的轴和标签缩放为万。依赖旧隐式万单位的页面需在字段或绑定中显式声明 `compact-wan-0`；已声明格式的页面行为不变。本次修正呈现默认行为，不新增字段或 Schema 版本，也不改变原始数值、查询和排序。

验收入口：`/pages/chart-number-format` 覆盖默认两位小数、零、负值、缺失、格式继承和显式保留原值；`/pages/chart-axis-unit` 覆盖普通柱图、折线、双轴混合图、横向条形、常量基线、系列显隐及高级覆盖。均为内联合成数据，不代表真实数据服务验收。

## 同比格式（6.87）

`yoy-p-signed` 是固定的同比展示预设，先将原始数值四舍五入保留两位小数，再乘100，以无千分位的整数追加大写 `P`。例如 `0.123456 → 0.12 → +12P`、`-0.05678 → -0.06 → -6P`、`0.29 → +29P`。它不执行同比计算，也不猜测输入刻度；只改变展示，计算、排序和筛选仍使用原值。阈值按原始比例乘 100 后、舍入前的百分点判断。原始比例大于 5 显示 `>500P`，小于 -5 显示 `<-500P`，恰好等于 ±5 显示 `+500P` 或 `-500P`。已经换算为百分点的差值使用 `points-1-signed`。

表格列示例：

```json
{
  "field": { "data": "main", "field": "yoy", "format": "yoy-p-signed" },
  "colorRule": { "mode": "sign", "positive": "red", "negative": "green" }
}
```

也可声明数值结果字段的 `defaultFormat: "yoy-p-signed"`，显式绑定格式优先。正负号、按正负着色和变化箭头共用舍入后的方向；`±0.004`、`0` 和负零均显示 `0P`，无符号、普通颜色、无箭头；`±0.005` 分别显示 `+1P`、`-1P`。固定颜色规则仍按已有约定为有效零着色。缺失值显示 `—` 或绑定的 `missingText`。仅6.87及以后可声明，旧版本使用时报能力版本错误，原有格式保持原行为。

合成验收入口 `/pages/yoy-p-format-demo`，无需查询服务或URL参数。运行 `pnpm dev:playground` 后打开该路由，核对原值列、显式格式列和字段默认列；正值红色、负值绿色，零与缺失值普通颜色。

## 金额去尾零与美元KM（6.88）

新增三种显式格式；`cny-adaptive` 和 `usd-adaptive` 从6.93起遵循上面的统一语义规则；本节三个显式个性化格式保留自身精度和单位。基础金额仍为元或美元，不执行汇率换算。按币种选择两个静态 money 字段，不能仅给同一个数值换符号。万元/K 预缩放数据须在进入货币金额字段前还原基本单位，不能重复缩放。

| 格式 | 币种 | 规则 |
|---|---|---|
| `cny-adaptive-trimmed-no-yuan` | CNY | 人民币 A：小额无“元”，万/亿带单位 |
| `cny-adaptive-trimmed` | CNY | 人民币 B：小额带“元”，万/亿带单位 |
| `usd-adaptive-km` | USD | 美元 $/K/M，符号均在数字后 |

人民币两种格式都按原始绝对值选档：＜1万取整；1万～＜10万除1万，最多1位小数；10万～＜1亿除1万取整；1亿～＜10亿除1亿，最多2位小数；≥10亿除1亿，最多1位小数。两种格式只在万元以下的“元”后缀上不同。

美元按原始绝对值选档：＜1万取整加 `$`；1万～＜100万除1000，最多1位小数加 `K`；100万～＜1亿除1000取整加 `K`；≥1亿除100万取整加 `M`。

数字部分一律去尾零、加千分位。对绝对值四舍五入后恢复负号，正数不加 `+`；原始负零和舍入后的零不带负号。舍入不重新选档：9,999.6美元显示 `10,000$`，99,999,999元显示 `10,000万`，不是重新提升单位。±105,000元分别显示 `11万`、`-11万`；±1,005,500美元分别显示 `1,006K`、`-1,006K`。这些为明确规范化的业务规则，不复刻旧系统字符串位数和负数 Math.round 的偶然行为。

```json
{
  "valueField": {
    "byFilter": {
      "filterId": "currency",
      "cases": {
        "RMB": { "data": "main", "field": "amount-cny", "format": "cny-adaptive-trimmed" },
        "USD": { "data": "main", "field": "amount-usd", "format": "usd-adaptive-km" }
      }
    }
  }
}
```

`amount-cny` 声明 `type:"money", role:"measure", currency:"CNY"`；`amount-usd` 声明相应 USD；currency 筛选为 required 单选封闭枚举。默认格式、直接组件绑定、非默认 byFilter case 和图表常量都检查币种一致性。数值参数也可显式使用这些格式；组件绑定优先于字段 defaultFormat。选择投影抑制重复的独立单位文案；小额无“元”的 A 格式也不额外补“元”。

合成页面 `/pages/operation-money-formats` 同时展示人民币 A/B、美元和旧格式，并以币种筛选驱动指标卡、图表和表格。屏幕及静态呈现消费同一格式函数；XLSX 保留基本单位原数值与币种标题，不把 `2.5亿`、`250M` 当作金额数据写回。此场景只证明本地合成数据、展示及导出，不代表真实 Operation Map、DQE、Relay 或部署验收。完整声明见[合成验收页](examples/operation-money-formats.json)，启动与操作见仓库 pages/capabilities/data/README.md。

<a id="display-unit"></a>

## 图表系列与表格列展示单位（6.94）

柱/线/混合图用 `series[].unit`：图例为“审批时长（天）”，标签及提示为“12.5 天”；非空单位使单系列也显示图例。表格字段列 `unit` 作用于主数值与置顶汇总，支持列组及展开子表；次字段、徽标、枚举、异常回退原文不追加。饼图沿用 `legend.columns[].unit`。

```json
{"type":"barChart","id":"duration-chart","layout":{"span":6},"data":{"main":"sample"},"props":{"categoryField":"category","series":[{"field":{"data":"main","field":"duration","format":"number-1"},"label":"审批时长","unit":"天"}],"showValueLabels":true}}
```

```json
{"type":"table","id":"duration-table","layout":{"span":12},"data":{"main":"sample"},"props":{"columns":[{"field":{"data":"main","field":"duration","format":"number-1"},"title":"审批时长","unit":"天"}]}}
```

以上声明要求 `sample` 含有类别与数值字段。单位是组件局部展示声明，不从结果字段契约 `unit` 自动追加到图例、标签或表格单元格，不改变查询、数值、计算、排序、筛选或货币语义；币种字段选择保留显式局部单位。空字符串表示不追加；有效零与负值追加，缺失与非数字保留原文。数值轴单位与刻度拆分，按[统一数值轴规则](#chart-number-format)优先使用系列声明，并可从字段或格式取得默认单位，不逐刻度追加。

`format` 独立负责精度及缩放。`compact-wan-1` 与 `unit:"万元"` 将原值125000显示为“12.5 万元”，运行时合并预设“万”与显式“万元”的重叠后缀；`percent-1` 与 `unit:"%"` 保持“25%”。格式已完整包含指定单位时不再追加，其他单位在格式化结果后以一个空格连接，不猜测业务换算。Excel 保留基本单位数值，通过单元格数字格式展示捕获的单位文本；PNG/PDF沿运行时呈现。

`/pages/chart-table-unit` 的 inline 合成场景覆盖柱线混合图、饼图图例、分组列、汇总、缩放、百分号、零、负值及缺失；不代表真实 DQE/Relay。


页面协议 6.148。结构真源为本册[schema.json](schema.json)，SHA256 `67c59177d0ed64d4156c7b69533f1f7a54f56cf206e6751791136f3809127c86`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

<a id="schema-232f646566696e6974696f6e732f6d657472696344617461"></a>

### `@metricData`

Schema位置：`#/definitions/metricData`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["main"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d6574726963446174612f70726f706572746965732f6d61696e"></a>

### `@metricData.main`

Schema位置：`#/definitions/metricData/properties/main`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 主数据槽，值引用已声明页面数据源。 |

<a id="schema-232f646566696e6974696f6e732f6d6574726963446174612f70726f706572746965732f636f6d70617265"></a>

### `@metricData.compare`

Schema位置：`#/definitions/metricData/properties/compare`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 对比数据槽。 |

<a id="schema-232f646566696e6974696f6e732f6d6574726963446174612f70726f706572746965732f746172676574"></a>

### `@metricData.target`

Schema位置：`#/definitions/metricData/properties/target`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 写回目标或查询绑定目标，按所在结构明确类型。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e67"></a>

### `@fieldBinding`

Schema位置：`#/definitions/fieldBinding`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e672f616e794f662f30"></a>

### `@fieldBinding · anyOf[0]`

Schema位置：`#/definitions/fieldBinding/anyOf/0`。目标：[#/definitions/staticFieldBinding](field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/staticFieldBinding | 独立分支（不合并required） | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e67"></a>

### `@staticFieldBinding`

Schema位置：`#/definitions/staticFieldBinding`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f30"></a>

### `@staticFieldBinding · anyOf[0]`

Schema位置：`#/definitions/staticFieldBinding/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f31"></a>

### `@staticFieldBinding · anyOf[1]`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f64617461"></a>

### `@staticFieldBinding · anyOf[1].data`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/data`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema default="main" | 字段绑定的数据槽；省略时固定引用 main，不按数据源数量推断 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f6669656c64"></a>

### `@staticFieldBinding · anyOf[1].field`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f6d697373696e6754657874"></a>

### `@staticFieldBinding · anyOf[1].missingText`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/missingText`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支可选 | minLength=1; maxLength=100 | Schema未设默认；装配/运行时默认见语义说明 | 字段缺值时的展示文字，不生成业务数值。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d6174"></a>

### `@staticFieldBinding · anyOf[1].format`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 本分支可选 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 只控制当前组件中这一次字段绑定的展示格式 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d61742f616e794f662f30"></a>

### `@staticFieldBinding · anyOf[1].format · anyOf[0]`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | enum=["text","number","number-0","number-1","number-signed","number-1-signed","number-2-signed","number-3-signed","number-4-signed","number-5-signed","number-grouped-signed","number-2","number-3","number-4","number-5","number-grouped","number-ungrouped","number-0-ungrouped","number-1-ungrouped","number-2-ungrouped","number-3-ungrouped","number-4-ungrouped","number-5-ungrouped","number-ungrouped-signed","number-1-ungrouped-signed","number-2-ungrouped-signed","number-3-ungrouped-signed","number-4-ungrouped-signed","number-5-ungrouped-signed","compact-wan-0","compact-wan-1","compact-million-0","compact-million-1","compact-million-2","compact-yi-1","cny-adaptive","usd-adaptive","cny-adaptive-trimmed","cny-adaptive-trimmed-no-yuan","usd-adaptive-km","count-adaptive","resource-adaptive","bytes-adaptive","minutes-adaptive","messages-adaptive","billing-hours","percent-adaptive","percent-adaptive-signed","percent-0","percent-1","percent-2","percent-raw","points-1-signed","yoy-p-signed","percent-2-signed","date","date-month-day","period"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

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

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d61742f616e794f662f31"></a>

### `@staticFieldBinding · anyOf[1].format · anyOf[1]`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["type","pattern"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d61742f616e794f662f312f70726f706572746965732f74797065"></a>

### `@staticFieldBinding · anyOf[1].format · anyOf[1].type`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/1/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="time" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "time" | 用于选择@staticFieldBinding · anyOf[1].format · anyOf[1].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d61742f616e794f662f312f70726f706572746965732f7061747465726e"></a>

### `@staticFieldBinding · anyOf[1].format · anyOf[1].pattern`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/1/properties/pattern`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | maxLength=100; pattern="^(?=.*(?:YYYY&#124;MM&#124;DD&#124;HH&#124;mm&#124;ss))(?:(?:YYYY&#124;MM&#124;DD&#124;HH&#124;mm&#124;ss)&#124;[-/: .T年月日时分秒])+$" | Schema未设默认；装配/运行时默认见语义说明 | 时间格式串；固定 UTC+8。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d61742f616e794f662f32"></a>

### `@staticFieldBinding · anyOf[1].format · anyOf[2]`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/2`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["type","id"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d61742f616e794f662f322f70726f706572746965732f74797065"></a>

### `@staticFieldBinding · anyOf[1].format · anyOf[2].type`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/2/properties/type`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="dictionary" | Schema未设默认；装配/运行时默认见语义说明 | 选择所属结构的类型分支。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "dictionary" | 用于选择@staticFieldBinding · anyOf[1].format · anyOf[2].type分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f666f726d61742f616e794f662f322f70726f706572746965732f6964"></a>

### `@staticFieldBinding · anyOf[1].format · anyOf[2].id`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/2/properties/id`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 6.145：集成应用注册的展示字典标识。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f6d61746368"></a>

### `@staticFieldBinding · anyOf[1].match`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/match`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支可选 | required=["field","equals"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 按声明维度等值选择行。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f6d617463682f70726f706572746965732f6669656c64"></a>

### `@staticFieldBinding · anyOf[1].match.field`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/match/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e672f616e794f662f312f70726f706572746965732f6d617463682f70726f706572746965732f657175616c73"></a>

### `@staticFieldBinding · anyOf[1].match.equals`

Schema位置：`#/definitions/staticFieldBinding/anyOf/1/properties/match/properties/equals`。目标：[#/definitions/scalar](fields.md#schema-232f646566696e6974696f6e732f7363616c6172)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/scalar | 本分支必填 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 显式相等匹配值。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e672f616e794f662f31"></a>

### `@fieldBinding · anyOf[1]`

Schema位置：`#/definitions/fieldBinding/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["byFilter"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e672f616e794f662f312f70726f706572746965732f627946696c746572"></a>

### `@fieldBinding · anyOf[1].byFilter`

Schema位置：`#/definitions/fieldBinding/anyOf/1/properties/byFilter`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | required=["filterId","cases"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | Schema6.38非递归字段选择；只选择已有静态money字段，所有case均校验。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e672f616e794f662f312f70726f706572746965732f627946696c7465722f70726f706572746965732f66696c7465724964"></a>

### `@fieldBinding · anyOf[1].byFilter.filterId`

Schema位置：`#/definitions/fieldBinding/anyOf/1/properties/byFilter/properties/filterId`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 控制器必须为required单选封闭枚举，无未知值或首case回退。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e672f616e794f662f312f70726f706572746965732f627946696c7465722f70726f706572746965732f6361736573"></a>

### `@fieldBinding · anyOf[1].byFilter.cases`

Schema位置：`#/definitions/fieldBinding/anyOf/1/properties/byFilter/properties/cases`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 本分支必填 | propertyNames={"type":"string","minLength":1} | Schema未设默认；装配/运行时默认见语义说明 | 穷尽启用枚举项，每个case只能为静态FieldBinding，元数据与导出同已应用case。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e672f616e794f662f312f70726f706572746965732f627946696c7465722f70726f706572746965732f63617365732f6164646974696f6e616c50726f70657274696573"></a>

### `@fieldBinding · anyOf[1].byFilter.cases{key}`

Schema位置：`#/definitions/fieldBinding/anyOf/1/properties/byFilter/properties/cases/additionalProperties`。目标：[#/definitions/staticFieldBinding](field-bindings-and-formats.md#schema-232f646566696e6974696f6e732f7374617469634669656c6442696e64696e67)。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| 引用 #/definitions/staticFieldBinding | 动态键的值 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6669656c6442696e64696e672f616e794f662f312f70726f706572746965732f627946696c7465722f70726f706572746965732f63617365732f70726f70657274794e616d6573"></a>

### `@fieldBinding · anyOf[1].byFilter.cases · propertyNames`

Schema位置：`#/definitions/fieldBinding/anyOf/1/properties/byFilter/properties/cases/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | minLength=1 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c65"></a>

### `@colorRule`

Schema位置：`#/definitions/colorRule`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| oneOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c652f6f6e654f662f30"></a>

### `@colorRule · oneOf[0]`

Schema位置：`#/definitions/colorRule/oneOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["mode","color"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c652f6f6e654f662f302f70726f706572746965732f6d6f6465"></a>

### `@colorRule · oneOf[0].mode`

Schema位置：`#/definitions/colorRule/oneOf/0/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="fixed" | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "fixed" | 用于选择@colorRule · oneOf[0].mode分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c652f6f6e654f662f302f70726f706572746965732f636f6c6f72"></a>

### `@colorRule · oneOf[0].color`

Schema位置：`#/definitions/colorRule/oneOf/0/properties/color`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["red","green"] | Schema未设默认；装配/运行时默认见语义说明 | 固定数字颜色，只接受red/green；缺失值不染色。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "red" | 统一主题的红色，业务含义由当前声明确定。 |
| "green" | 统一主题的绿色，业务含义由当前声明确定。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c652f6f6e654f662f31"></a>

### `@colorRule · oneOf[1]`

Schema位置：`#/definitions/colorRule/oneOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["mode","positive","negative"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c652f6f6e654f662f312f70726f706572746965732f6d6f6465"></a>

### `@colorRule · oneOf[1].mode`

Schema位置：`#/definitions/colorRule/oneOf/1/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | const="sign" | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "sign" | 用于选择@colorRule · oneOf[1].mode分支；同分支其它约束同时成立。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c652f6f6e654f662f312f70726f706572746965732f706f736974697665"></a>

### `@colorRule · oneOf[1].positive`

Schema位置：`#/definitions/colorRule/oneOf/1/properties/positive`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["red","green"] | Schema未设默认；装配/运行时默认见语义说明 | 原始数值大于零时使用的颜色。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "red" | 统一主题的红色，业务含义由当前声明确定。 |
| "green" | 统一主题的绿色，业务含义由当前声明确定。 |

<a id="schema-232f646566696e6974696f6e732f636f6c6f7252756c652f6f6e654f662f312f70726f706572746965732f6e65676174697665"></a>

### `@colorRule · oneOf[1].negative`

Schema位置：`#/definitions/colorRule/oneOf/1/properties/negative`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["red","green"] | Schema未设默认；装配/运行时默认见语义说明 | 原始数值小于零时使用的颜色。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "red" | 统一主题的红色，业务含义由当前声明确定。 |
| "green" | 统一主题的绿色，业务含义由当前声明确定。 |

<a id="schema-232f646566696e6974696f6e732f6669656c645265666572656e6365"></a>

### `@fieldReference`

Schema位置：`#/definitions/fieldReference`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| anyOf联合 | 类型/分支 | 无额外结构约束 | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6669656c645265666572656e63652f616e794f662f30"></a>

### `@fieldReference · anyOf[0]`

Schema位置：`#/definitions/fieldReference/anyOf/0`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 独立分支（不合并required） | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6669656c645265666572656e63652f616e794f662f31"></a>

### `@fieldReference · anyOf[1]`

Schema位置：`#/definitions/fieldReference/anyOf/1`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 独立分支（不合并required） | required=["data","field"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6669656c645265666572656e63652f616e794f662f312f70726f706572746965732f64617461"></a>

### `@fieldReference · anyOf[1].data`

Schema位置：`#/definitions/fieldReference/anyOf/1/properties/data`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 组件数据槽与页面数据源的显式关联。 |

<a id="schema-232f646566696e6974696f6e732f6669656c645265666572656e63652f616e794f662f312f70726f706572746965732f6669656c64"></a>

### `@fieldReference · anyOf[1].field`

Schema位置：`#/definitions/fieldReference/anyOf/1/properties/field`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[A-Za-z_][A-Za-z0-9_-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 页面字段引用或字段绑定。 |

<a id="schema-232f646566696e6974696f6e732f6d61696e44617461"></a>

### `@mainData`

Schema位置：`#/definitions/mainData`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["main"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f6d61696e446174612f70726f706572746965732f6d61696e"></a>

### `@mainData.main`

Schema位置：`#/definitions/mainData/properties/main`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 主数据槽，值引用已声明页面数据源。 |

<a id="schema-232f646566696e6974696f6e732f63617465676f72794c6162656c73"></a>

### `@categoryLabels`

Schema位置：`#/definitions/categoryLabels`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | required=["mode"]; additionalProperties=false | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f63617465676f72794c6162656c732f70726f706572746965732f6d6f6465"></a>

### `@categoryLabels.mode`

Schema位置：`#/definitions/categoryLabels/properties/mode`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 本分支必填 | enum=["auto","all"] | Schema未设默认；装配/运行时默认见语义说明 | 分页或其它受控结构的模式判别。 |

| 允许值 | 解释与适用条件 |
|---|---|
| "auto" | 由当前组件既有自动规则选择。 |
| "all" | 全部类别名称同时呈现，不自动隐藏或只展示前20个。 |

<a id="schema-232f646566696e6974696f6e732f63617465676f72794c6162656c732f70726f706572746965732f726f74617465"></a>

### `@categoryLabels.rotate`

Schema位置：`#/definitions/categoryLabels/properties/rotate`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "number" | 本分支可选 | minimum=-90; maximum=90 | Schema未设默认；装配/运行时默认见语义说明 | 类别标签旋转角度，范围-90到90。 |

<a id="schema-232f646566696e6974696f6e732f7461626c6544617461"></a>

### `@tableData`

Schema位置：`#/definitions/tableData`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "object" | 类型/分支 | propertyNames={"type":"string","pattern":"^[a-z0-9][a-z0-9-]*$"}; minProperties=1; required=["main"] | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7461626c65446174612f6164646974696f6e616c50726f70657274696573"></a>

### `@tableData{key}`

Schema位置：`#/definitions/tableData/additionalProperties`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 动态键的值 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

<a id="schema-232f646566696e6974696f6e732f7461626c65446174612f70726f70657274794e616d6573"></a>

### `@tableData · propertyNames`

Schema位置：`#/definitions/tableData/propertyNames`。

| 类型 | 必填性 | 允许值与约束 | 缺省行为 | 含义 |
|---|---|---|---|---|
| "string" | 条件结构 | pattern="^[a-z0-9][a-z0-9-]*$" | Schema未设默认；装配/运行时默认见语义说明 | 结合本节用途与所在结构解释；引用节点见目标类型。 |

## 语义规则与反例（生成）

- `data-slot-known-source`：组件数据槽只能引用已声明的页面数据源。反例：[data-slot-unknown-source](errors/data-slot-unknown-source.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `field-binding-resolves`：字段绑定引用组件已声明的数据槽与数据源中存在的字段。反例：[field-binding-undeclared-slot](errors/field-binding-undeclared-slot.json)、[unknown-component-field](errors/unknown-component-field.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `field-binding-role`：字段绑定的角色符合组件属性要求。反例：[field-binding-role-mismatch](errors/field-binding-role-mismatch.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `field-binding-match`：行匹配字段必须是 dimension，匹配值符合其类型。反例：[match-field-unknown](errors/match-field-unknown.json)、[match-field-not-dimension](errors/match-field-not-dimension.json)、[match-value-type-mismatch](errors/match-value-type-mismatch.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `explicit-color-local`：显式颜色只绑定数字且不与旧染色声明冲突。反例：[color-rule-legacy-conflict](errors/color-rule-legacy-conflict.json)、[color-rule-nonnumeric](errors/color-rule-nonnumeric.json)、[color-rule-tone-conflict](errors/color-rule-tone-conflict.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `chart-value-label-exclusive`：常驻数值标签不与旧标签重复启用。反例：[value-label-bar-conflict](errors/value-label-bar-conflict.json)、[value-label-line-conflict](errors/value-label-line-conflict.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `presentation-capability`：颜色与图表标签声明由6.16引入。反例：[presentation-before-6.16](errors/presentation-before-6.16.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `signed-number-format-capability`：带符号普通数值格式由6.17引入。反例：[signed-number-binding-before-6.17](errors/signed-number-binding-before-6.17.json)、[signed-number-default-before-6.17](errors/signed-number-default-before-6.17.json)、[signed-number-param-before-6.17](errors/signed-number-param-before-6.17.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `signed-number-family-capability`：两位小数与千分位带符号数值格式由6.18引入。反例：[signed-number-two-decimal-before-6.18](errors/signed-number-two-decimal-before-6.18.json)、[signed-number-grouped-before-6.18](errors/signed-number-grouped-before-6.18.json)、[signed-number-family-param-before-6.18](errors/signed-number-family-param-before-6.18.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `number-precision-five`：三至五位小数及带符号预设由6.107引入，整数预设由6.113引入，对象字段绑定省略data由6.116引入。反例：[number-precision-binding-before-6.107](errors/number-precision-binding-before-6.107.json)、[number-precision-default-before-6.107](errors/number-precision-default-before-6.107.json)、[number-precision-param-before-6.107](errors/number-precision-param-before-6.107.json)、[number-precision-six-unsupported](errors/number-precision-six-unsupported.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `currency-selection`：6.38金额范围和静态货币字段选择。反例：[currency-before-6.38](errors/currency-before-6.38.json)、[currency-case-missing](errors/currency-case-missing.json)、[currency-metric-mismatch](errors/currency-metric-mismatch.json)、[currency-negative-default](errors/currency-negative-default.json)、[currency-equal-default](errors/currency-equal-default.json)、[currency-compute-mixed](errors/currency-compute-mixed.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `adaptive-money-trimmed`：6.88 新金额格式与静态货币匹配，旧格式保持。反例：[adaptive-money-before-6.88](errors/adaptive-money-before-6.88.json)、[adaptive-money-default-currency](errors/adaptive-money-default-currency.json)、[adaptive-money-binding-currency](errors/adaptive-money-binding-currency.json)、[adaptive-money-nondefault-currency](errors/adaptive-money-nondefault-currency.json)。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [number-precision-five](examples/number-precision-five.json)：完整合法页面；查询仅为静态契约证据。
- [yoy-p-format-demo](examples/yoy-p-format-demo.json)：完整合法页面；查询仅为静态契约证据。
- [million-formats-page](examples/million-formats-page.json)：完整合法页面；查询仅为静态契约证据。
- [compute-page](examples/compute-page.json)：完整合法页面；查询仅为静态契约证据。
- [reference-branches-page](examples/reference-branches-page.json)：完整合法页面；查询仅为静态契约证据。
- [explicit-presentation-page](examples/explicit-presentation-page.json)：完整合法页面；查询仅为静态契约证据。
- [signed-number-page](examples/signed-number-page.json)：完整合法页面；查询仅为静态契约证据。
- [signed-number-family-page](examples/signed-number-family-page.json)：完整合法页面；查询仅为静态契约证据。
- [currency-selection-page](examples/currency-selection-page.json)：完整合法页面；查询仅为静态契约证据。
- [chart-constant-values-page](examples/chart-constant-values-page.json)：完整合法页面；查询仅为静态契约证据。
- [chart-constant-branches](examples/chart-constant-branches.json)：完整合法页面；查询仅为静态契约证据。
- [period-comparison-demo](examples/period-comparison-demo.json)：完整合法页面；查询仅为静态契约证据。
- [authoring-percent-coverage](examples/authoring-percent-coverage.json)：完整合法页面；查询仅为静态契约证据。
- [operation-money-formats](examples/operation-money-formats.json)：完整合法页面；查询仅为静态契约证据。
- [semantic-numeric-display](examples/semantic-numeric-display.json)：完整合法页面；查询仅为静态契约证据。
- [table-time-format](examples/table-time-format.json)：完整合法页面；查询仅为静态契约证据。

## 联合分支见证（生成）

- `#/definitions/fieldBinding/anyOf/0`：[合法完整页面](examples/component-metricCard.json)，JSON Pointer `#/sections/0/components/0/props/rows/0/valueField`。
- `#/definitions/staticFieldBinding/anyOf/0`：[合法完整页面](examples/component-metricCard.json)，JSON Pointer `#/sections/0/components/0/props/rows/0/valueField`。
- `#/definitions/staticFieldBinding/anyOf/1`：[合法完整页面](examples/component-metricCard-primaryDetail.json)，JSON Pointer `#/sections/0/components/0/props/rows/0/valueField`。
- `#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/0`：[合法完整页面](examples/component-metricCard-primaryDetail.json)，JSON Pointer `#/sections/0/components/0/props/rows/0/valueField/format`。
- `#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/1`：[合法完整页面](examples/table-time-format.json)，JSON Pointer `#/sections/0/components/0/props/columns/1/field/format`。
- `#/definitions/staticFieldBinding/anyOf/1/properties/format/anyOf/2`：[合法完整页面](examples/dictionary-format-page.json)，JSON Pointer `#/sections/0/components/0/props/columns/1/field/format`。
- `#/definitions/fieldBinding/anyOf/1`：[合法完整页面](examples/time-binding-branches-page.json)，JSON Pointer `#/sections/0/components/0/props/rows/0/valueField`。
- `#/definitions/colorRule/oneOf/0`：[合法完整页面](examples/explicit-presentation-page.json)，JSON Pointer `#/sections/0/components/0/props/columns/2/colorRule`。
- `#/definitions/colorRule/oneOf/1`：[合法完整页面](examples/business-result-metrics.json)，JSON Pointer `#/sections/4/components/0/props/components/1/props/series/2/tooltip/colorRule`。
- `#/definitions/fieldReference/anyOf/0`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/sections/0/components/2/props/actions/0/field`。
- `#/definitions/fieldReference/anyOf/1`：[合法完整页面](examples/reference-branches-page.json)，JSON Pointer `#/sections/0/components/1/props/actions/0/field`。
