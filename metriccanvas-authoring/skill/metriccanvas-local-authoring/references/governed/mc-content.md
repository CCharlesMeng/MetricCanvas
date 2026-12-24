# Dashboard（看板/报表）产品资源总入口

> **工具调用与防截断铁律（必守）**：
> ① **单次校验铁律**：校验修改后的页面一律只调 **`page.dry-run({ "document": <整页JSON>, "expectedLayout": "dashboard", "evaluation": {"instant":"2026-10-19T00:00:00Z","timeZone":"Asia/Shanghai"} })`**（1 次调用同时完成 `validate` + `lint` + `intentCheck`；修错时优先传紧凑 `patch` 拿回修补后 `document`）。**严禁在同一轮并行调用 `scripts/cli.mjs validate` 与 `scripts/cli.mjs lint`（重吐两份整页 JSON 必触发参数截断），也严禁省去外层 `{ "document": ... }` 包装！** `ok: true` 后立即交付，不再重复校验/扫描；
> ② **并行读卡铁律**：需读多张卡时同一轮并行读取（最多 2 轮读完即构建，禁 6+ 轮串行读卡）；读 `schemas` 下组件键须带 `components/` 前缀（如 `components/table`）。
> **双快车道直达路由（常规看板 1 跳直出，拒绝 400 行盲手写）**：
> - **快车道 A（首选 `page.scaffold` 一步编译）**：`header.filters` 已覆盖全部 10 种常用筛选预设（`keyOffice`/`currency`/`period`/`yearOnly`/`monthRange`/`timeModes`/`monthPoint`/`datePoint`/`region`/`numberRange`），且支持 `header.dropdowns`/`dataAsOf`/`officeNavigateHref`/`paramDim`、`sectionGroups`/`i18n`，以及槽位直出 `definitionTip`/`yoyMetric`/`momMetric`/`selectTab`/`colorRule:"inverse"`/`table(expand,export,search,dynamicCurrencyTitle,drillHref)`/`pieChart(legendTable)`/`barChart(referenceLine)`/`button(href)`。**凡常规总览、专题、下钻、单项目档案与视角切换，均先用 `page.scaffold` 一步编译 0 残留真 DQE 骨架**（`ok: true` 且 `pendingSlots: []` 且无需再改时直接交付；若还需叠高阶特性，在 `page.scaffold` 产物上用 `page.dry-run(patch)` 局部增强，切勿从零手写整页）！
> - **快车道 B（多源复杂表 / 高阶派生）**：横向补列 `pagedJoin`、纵向合并 `pagedUnion`、置顶汇总 `pinnedTop` 直接调 ``scripts/cli.mjs scaffold``；高阶特性（`queryModes`/`resultBindings`/`timeFill`/`compute.cagr`/`rowExpansion`/`openDetail`）按需 1 轮并行只读 1–2 张 `specs/` 或参考示例（按 `topic`/`key` 读取严禁带扩展名）。
> **看板视觉美观硬红线（6 条）**：
> 1. **零双层标题**：单组件分区不写 `section.title`（由组件 `props.title` 负责），`compositeCard` 带 `title` 时单数据子组件不重复写 `props.title`；
> 2. **页签不套卡**：`tabContainer` 外层 `section` 一律使用 `container: "plain"`，禁套 `container: "card"`；
> 3. **KPI 独立成排**：`metricCard` 行独立使用 `container: "plain"`，绝不与图表/表格混塞同一 `container: "card"`；
> 4. **地图防空与黄金比例**：中国地图严禁挂 `rowFilter(in:"region-dept")`（地区部仅挂表格源），地图与右侧排名表默认 `8:4`；
> 5. **表格不截断、页头不画蛇添足、弹窗默认居中**：本地分页 10 行表不硬编码 `< 620` 截断高度；不添加未要求的页头副标题、`identity.code`、假列开关或页头 `search` 框；详情弹窗默认居中 `modal`（非 `drawer`）；
> 6. **严禁排行卡**：`rankingCard` / `rankingDetailCard` 属 `report` 专属，看板严禁使用（排行改用 `table` 或横向 `barChart`）。
> **时间约束校验铁律**：页面含 `disableFuture`、`presets` 或 `display:"modes"` 时，调用 `scripts/cli.mjs validate` / `scripts/cli.mjs associate page.presentation` 须同时传 `evaluation: { "instant": "2026-10-19T00:00:00Z", "timeZone": "Asia/Shanghai" }`（键名必须是 `instant`，不是 `now`）。

## 1. 按任务进入流程（`topic: "workflows"`）

| 你的任务 | 精确 `key` |
| :--- | :--- |
| 从零新建看板（快车道 A 直调 `page.scaffold`；复杂多源表走 ``scripts/cli.mjs scaffold``） | `new-page` |
| 已有页调整样式、格式、单位、多语言 | `edit-style` |
| 已有页调整数据源、关联表、筛选与参数 | `edit-data` |
| 校验报错或运行时搜索/排序/分页排障 | `debug` |

## 2. 纯白话业务需求 & 高阶特性 → 精确直读入口（1 轮并行命中，禁盲翻）

| 业务需求关键词（含日常中文词典词条） | 1 轮直读（`topic` / `key`）或直调算子 |
| :--- | :--- |
| **总览页**：重点国代开关 + 标准期间 + 区域筛选 + 币种按钮切换 + 6 指标卡带定义气泡 + 8:4 中国地图与地区部排名表（全屏 + 代表处下钻） | 常规总览直调 `page.scaffold`；需定义气泡/完整下钻并行读 `examples` / `golden-ioc-contract-business-overview` |
| **治理专题页**：客户分类多选 + 多级表头 + 居中趋势弹窗 + 同卡组合（卡内按钮切换口径 + 双轴达标红线柱线图） | `examples` / `golden-ioc-governance-efficiency-board` + `specs` / `data-sources` |
| **商业市场 / 多币种 / 动态列标题**：仅按月选 + 币种按钮切换 + 金额区间 + 超 4 项折叠更多筛选 + 蓝色截止日期标签 + 环图表格图例 + **动态列标题拼币种** + 复合增长率 CAGR + 多语言 | `examples` / `golden-dashboard-charts-and-filters` + `specs` / `formats-and-conditions`（动态表头用 `{"parts":[...,{"filter":"currency"},...]}`） |
| **代表处下钻 / 页内联动**：URL 参数 + 自动返回 + **点指标卡切 Tab/筛表** + 多页签明细 + 父子行展开 + 按钮跨页跳转 | `examples` / `golden-ioc-rep-office-drilldown` + `specs` / `interactions-and-export`（`selectTab` 仅挂 `metricCard`，不挂 `button`） |
| **单项目全景档案页**：无页头筛选 + 动态单行标题 + 紧凑计数条 + 满宽档案/预测表 + 三栏等高长文本叙述卡 | 直调 `page.scaffold(archetype:"profile")` 或读 `examples` / `golden-ioc-project-detail-profile` |
| **横向补列宽表**（按 ID 拼列 / 一对多明细 / 豁免月份筛选 / 居中详情弹窗） | 优先调 ``scripts/cli.mjs scaffold``；按需读 `examples` / `golden-multi-metric-record-join` 或 `golden-multi-metric-paged-join` |
| **纵向合并台账**（多表上下合并 / 来源徽标 / 按来源分流跳转） | 优先调 ``scripts/cli.mjs scaffold``；按需读 `examples` / `golden-multi-object-paged-union` |
| **仅按年选 + 多源聚合算达成率 + 独立汇总槽置顶 + 下拉切换搜索字段** | `examples` / `golden-multi-slot-pinned-table` + `specs` / `data-sources` |
| **日/周/月多模式时间 + 先查 Top N 再查走势（级联查数）+ 自动补全缺失日期 / 月度起止区间快捷预设 / 整页视角切换** | 同轮并行读 `specs` / `filters-and-params` + `specs` / `data-sources`（含现成合法 `time-modes`、`month-range` 预设、`resultBindings` 与 `timeFill`；月度区间绑查询须含 `dsl.filter.time.period:"month"`） |

## 3. 四层知识目录

- **路由目录**：`topic:"root", key:"catalog"`（决策树与 14 份纯 DQE 黄金示例索引，13/13 组件全覆盖）。
- **整页拼装与场景范式（`topic:"patterns"`）**：总蓝图 `page-assembly`；其余见 `topic:"patterns"` 列表。
- **组件契约卡（`topic:"components"`，13 类）**：路由表 `index`，单卡如 `table`、`metricCard`、`barChart`、`filterGroup`、`iocHeader`（`rankingCard`/`rankingDetailCard` 属 `report` 专属）。
- **横切机制卡（`topic:"specs"`，4 张，含紧凑 `mc-valid` 正例）**：`data-sources`、`filters-and-params`、`formats-and-conditions`、`interactions-and-export`。
- **协议真源（`topic:"protocols"`）**：`invariants`（高频跨节点约束与 `page.dry-run` 联动）、`map-regions`（中国 31 省/世界 177 国标准名空间）、`version-policy`。
- **精确 Schema 分片（`topic:"schemas"`，仅在 `specs/` 与示例不足时点查）**：`spec`、`executions`、`page-root`、`filters-and-params`、`data-sources/query`、`data-sources/dqe-query`、`data-sources/multi-source`、`components/<componentType>`、`shared`。
