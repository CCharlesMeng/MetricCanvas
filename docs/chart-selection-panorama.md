# MetricCanvas 组件选型与组合全景规范

本文沉淀 MetricCanvas（Report / Dashboard）已确认的**数据特征 → 组件选型阈值、易混边界裁决与多组件组合规范**，供协议维护、`component_selection.py` 选型引擎及创作 Skill 共用。

## 1. 六项已确认硬阈值与协议护栏

| 规则项 | 已确认阈值 / 策略 | 适用场景 |
| :--- | :--- | :--- |
| **多线折线图合并上限** | 同时间轴 + 同单位 + 同量级 `2~6` 条曲线默认合并为单张多线 `lineChart`；`> 6` 条转 Top 5 多线 + 完整 `table`（或拆图） | 宽表多度量、长表 `seriesField`（6.149） |
| **同单位量级差拆图红线** | 同一单位多系列极值相差 `≥ 10` 倍时，强制拆图或主图 + 明细表，避免小曲线贴近 0 轴 | `lineChart` / `barChart` |
| **饼图基数与正负上限** | 仅 `2~8` 类 + **全部非负** + **全量完整（`returned === total`）** 允许 `pieChart`；`> 8` 类、含负值或截断自动降级为横向 `barChart` 或 `table` | `pieChart` |
| **竖柱转横向条形阈值** | 离散类别 `> 10` 个，或最长类目名 `> 6` 个汉字（ASCII 字符按 0.5 计）时优先启用 `horizontal: true` | `barChart` |
| **长表分组 `seriesField` 与重复键策略** | `lineChart` 与 `barChart` 同步支持 `props.seriesField`（6.149）；同一 `(xField/categoryField, seriesField)` 出现重复行时**保留首个值并输出脱值控制台告警** | 单源长表多线 / 分组柱 / 堆叠柱 |
| **图表禁 `match` 护栏** | `lineChart` / `barChart` / `pieChart` 的字段绑定全面禁止 `fieldBinding.match`（`match` 仅用于单值组件定位单行）；长表多系列统一使用 `seriesField` 或 `compute.pivot` | 全量图表校验 |

## 2. 按数据特征的 8 类核心选型矩阵

| 业务类 | 数据特征 | 首选组件与变体 | 边界降级 / 禁止误用 |
| :--- | :--- | :--- | :--- |
| **单值总览 KPI** | 0 维单行（或单源多行按 `match` 定位已知 2~4 对象），含主值与同环比 | `metricCard`（`primaryDetail` / `compactSummary` / `dualSummary`） | 对象 `> 4` 或动态未知改 `barChart` / `table`；禁把变化拆成裸数字卡 |
| **单一达成率** | 0 维单行 + 1 个有明确上下限（0–100%）的比率度量 | `gauge` | 无上界的绝对金额/数量禁画 `gauge` |
| **单记录属性清单** | 0 维单行 + 4~12 个异构字段（文本/日期/数值） | `keyValuePanel`（`columns: 1~6`） | 多行记录禁读首行冒充全表，改 `table` |
| **时间趋势（单线/多线）** | 1 时间维（`≥ 4` 点）+ 1~6 同单位同量级度量，或 `时间维 × 分类维(≤6) × 1度量` | `lineChart`（宽表多 `series`；长表 `seriesField`）；仅 2~3 点改竖柱 | 禁止拆多张单折线图；禁止用 `match`；无序分类禁连线 |
| **双量纲趋势/对比** | 1 维度 + 2 组不同单位（绝对量 + 比率） | `barChart` 柱线混合（`kind` + `dualAxis: true`）或 `lineChart(dualAxis: true)` | 超过 2 种单位拆图；字段契约须声明 `unit` |
| **离散类别对比** | 无序分类维 + 1~3 同单位度量（长表支持 `seriesField`）；非负可加总看整体+构成用 `stacked: true` | `barChart`（短名 `≤10` 竖柱；`>10` 或名 `>6` 汉字转 `horizontal: true`） | 负值或比率/均值禁堆叠；混合双轴禁 `order` |
| **占比构成** | `2~8` 类 + 非负 + 全量完整 | `pieChart`（推荐 `ring` + 原生表格图例，或组合卡配 `categoryBreakdown(swatches)`） | `>8` 类、含负值、截断结果强制退化横向条形或 `table` |
| **排名、地图与核对表** | 排序榜单 / 地理区域 / 高基数宽表与多源拼表 | 简洁榜 `rankingCard`；带徽标/原因双榜 `rankingDetailCard`；地理 `mapChart`；精确核对与多源分页 `table`（`pagedJoin` / `pagedUnion` / `pinnedTop`） | 原因长或列多改 `table`；多阶段用分组表头单表，不拆重复小表 |

## 3. 指标卡（`metricCard`）形态收敛与反模式规范

指标卡同时承载现代白卡与早期报告两套视觉体系，新建页面必须显式声明 `variant`，按三级梯队收敛选型：

| 梯队 | `variant` | 典型数据特征与适用场景 | 边界与禁止误用 |
| :--- | :--- | :--- | :--- |
| **第一梯队（通用主力）** | `primaryDetail`（默认首选） | 0 维单行，1 个主指标 + 1~2 个同环比 `changes` + 0~N 个附属次级指标 `secondaryRows` + 可选右侧 `progress` 进度环 | `rows` 必须恰好 1 行；同环比必须放 `rows[0].changes[]`，禁塞进无趋势色的 `secondaryRows`，禁拆成独立裸变化卡 |
| **第一梯队（通用主力）** | `compactStack` | 紧凑单值、多主指标纵排，或结构等式拆解（配合 `layout.before: { text: "="\|"+"\|"其中", gap }`） | `layout.before` 仅支持 Dashboard `plain`/`card` 顶层 12 列相邻指标卡 |
| **第一梯队（通用主力）** | `compactStrip` | 同卡 2 个强相关主指标中轴虚线并排 + 胶囊底色变化项，支持 `rows[].context` 短上下文与行级点击联动（`selectTab`/`filterTable`/`scrollTo`） | 同一行 `action` 与 `link: true` 互斥；单卡主行宜控制在 1~2 个 |
| **第二梯队（场景专用）** | `compactSummary` / `dualSummary` | 报告「年累计 + 同比 / 当月 + 环比」三列横排或双面板对照；单源多对象通过 `fieldBinding.match` 定位 `2~4` 个已知对象 | 对象 `> 4` 或动态未知禁止用 `match` 硬拆多卡，改 `barChart`/`table` |
| **第二梯队（场景专用）** | `activityProgress` | 报告大字单指标 + 右侧固定 `ProgressRing` 环形完成率（图形裁至 0–100%，文字保留真实超百值） | 现代看板场景带进度环优先用 `primaryDetail + progress` |
| **第三梯队（历史兼容）** | `summary` / 省略 `variant` | 早期渐变浅蓝块 / 依赖外部容器边框的旧默认态 | 仅保留存量兼容，新页面不作为默认推荐 |

- **定义气泡与着色规范**：行级气泡统一使用结果字段 `metricCode` + `rows[].showDefinition: true`（与旧卡级 `tipCode` 互斥）；主值着色用 `rows[].colorRule`，负向指标红绿反转用 `changes[].colorRule`，按期间切换同比/环比显隐用 `changes[].visibleWhen`。

## 4. 多组件组合与容器边界

- **总—分趋势**：上排 3~4 张 `metricCard`（`span: 3/4`）+ 下排通栏多线 `lineChart`（`span: 12`），紧贴短结论 `text(plain)` 或 `aiSummary`。
- **图—表互证**：`lineChart` / `barChart` 与同源 `table` 并排（`plain` 分区内 `compositeCard(6~7)` + 普通 `table(5~6)`）或上下通栏展开。
- **构成—明细**：双主题独立白卡 `6+6` 并排，优先使用 `pieChart` 原生表格图例；需多伴随度量时用 `compositeCard` 内 `pieChart + categoryBreakdown(swatches: true)`。
- **容器边界**：整章共用阅读面用 `section.container: "card"|"panel"`；同行独立白卡用 `plain + compositeCard`（白名单禁套 `table` / `text` / 嵌套 `compositeCard`）；互斥视角用 `tabContainer`，需同屏对比的证据不藏进 Tab。
