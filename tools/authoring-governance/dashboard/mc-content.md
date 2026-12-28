# Dashboard（看板/报表）产品资源总入口

> **工具调用与防截断铁律（必守）**：
> ① **单次校验**：改后一律只调 **`page.dry-run({ "document": <整页JSON>, "expectedLayout": "dashboard", "evaluation": {"instant":"2026-10-19T00:00:00Z","timeZone":"Asia/Shanghai"} })`**（一步完成 `validate`+`lint`+`intentCheck`；修错优先传紧凑 `patch`）。**严禁同轮并行 `page.validate`+`page.lint` 或省去 `document` 包装**；`ok:true` 即交付，勿重复扫描。含 `disableFuture`/`presets`/`display:"modes"` 时须传 `evaluation`（键名 `instant`）。
> ② **并行读卡**：多卡同轮并行（≤2 轮）；`schemas` 下组件带 `components/` 前缀。
> **双快车道路由**：
> - **快车道 A（首选 `page.scaffold`）**：覆盖 10 种 `header.filters` 预设（`keyOffice`/`currency`/`period`/`yearOnly`/`monthRange`/`timeModes`/`monthPoint`/`datePoint`/`region`/`numberRange`）、`header.dropdowns`/`dataAsOf`/`officeNavigateHref`/`paramDim`、`currency`（页面默认币种，未传默认 `CNY`，基础单位金额度量自动标 `money` 并在中英文下按万/亿或 K/M/B 展示）、`sectionGroups`/`i18n` 及常用槽位特性。常规页一步编译 0 残留 DQE 骨架（`ok:true` 且 `pendingSlots:[]` 直接交付；叠高阶特性用 `page.dry-run(patch)`，勿从零手写）。
> - **快车道 B（多源表/高阶派生）**：`pagedJoin`/`pagedUnion`/`pinnedTop` 直调 `table.scaffold`；高阶特性按需 1 轮并行读 1–2 张 `specs/` 或示例（禁带扩展名）。
> **看板美观 6 条红线**：1.单组件分区不写 `section.title`，`compositeCard` 有标题时单数据子组件不重复标题；2.`tabContainer` 外层 `container:"plain"`；3.`metricCard` 行独立 `container:"plain"`；4.中国地图禁挂 `rowFilter(in:"region-dept")`，地图与右侧排名表 `8:4`；5.本地 10 行表不硬编码 `<620` 高度，不加未要求副标题/`identity.code`/假列开关/页头 `search`，详情弹窗居中 `modal`；6.看板禁 `rankingCard`/`rankingDetailCard`。

## 1. 按任务进入流程（`topic: "workflows"`）

| 你的任务 | 精确 `key` |
| :--- | :--- |
| 从零新建看板（快车道 A 直调 `page.scaffold`；复杂多源表走 `table.scaffold`） | `new-page` |
| 已有页调整样式、格式、单位、多语言 | `edit-style` |
| 已有页调整数据源、关联表、筛选与参数 | `edit-data` |
| 排查或修复当前数据异常（`dataErrors`；改标题等无关任务不进入） | `repair-data-error` |
| 校验报错或运行时搜索/排序/分页排障 | `debug` |

## 2. 纯白话业务需求 & 高阶特性 → 精确直读入口（1 轮并行命中，禁盲翻）

| 业务需求关键词（含日常中文词典词条） | 1 轮直读（`topic` / `key`）或直调算子 |
| :--- | :--- |
| **总览页**：重点国代开关 + 标准期间 + 区域筛选 + 币种按钮切换 + 6 指标卡带定义气泡 + 8:4 中国地图与地区部排名表（全屏 + 代表处下钻） | 常规总览直调 `page.scaffold`；需定义气泡/完整下钻并行读 `examples` / `golden-ioc-contract-business-overview` |
| **治理专题页**：客户分类多选 + 多级表头 + 居中趋势弹窗 + 同卡组合（卡内按钮切换口径 + 双轴达标红线柱线图） | `examples` / `golden-ioc-governance-efficiency-board` + `specs` / `data-sources` |
| **商业市场 / 多币种 / 动态列标题**：仅按月选 + 币种按钮切换 + 金额区间 + 超 4 项折叠更多筛选 + 蓝色截止日期标签 + 环图表格图例 + **动态列标题拼币种** + 复合增长率 CAGR + 多语言 | `examples` / `golden-dashboard-charts-and-filters` + `specs` / `formats-and-conditions`（动态表头用 `{"parts":[...,{"filter":"currency"},...]}`） |
| **代表处下钻 / 页内联动**：URL 参数 + 自动返回 + **点指标卡切 Tab/筛表** + 多页签明细 + 父子行展开 + 按钮跨页跳转 | `examples` / `golden-ioc-rep-office-drilldown` + `specs` / `interactions-and-export`（`selectTab` 仅挂 `metricCard`，不挂 `button`） |
| **单项目全景档案页**：无页头筛选 + 动态单行标题 + 紧凑计数条 + 满宽档案/预测表 + 三栏等高长文本叙述卡 | 直调 `page.scaffold(archetype:"profile")` 或读 `examples` / `golden-ioc-project-detail-profile` |
| **横向补列宽表**（按 ID 拼列 / 一对多明细 / 豁免月份筛选 / 居中详情弹窗） | 优先调 `table.scaffold`；按需读 `examples` / `golden-multi-metric-record-join` 或 `golden-multi-metric-paged-join` |
| **纵向合并台账**（多表上下合并 / 来源徽标 / 按来源分流跳转） | 优先调 `table.scaffold`；按需读 `examples` / `golden-multi-object-paged-union` |
| **仅按年选 + 多源聚合算达成率 + 独立汇总槽置顶 + 下拉切换搜索字段** | `examples` / `golden-multi-slot-pinned-table` + `specs` / `data-sources` |
| **日/周/月多模式时间 + 先查 Top N 再查走势（级联查数）+ 自动补全缺失日期 / 月度起止区间快捷预设 / 整页视角切换** | 同轮并行读 `specs` / `filters-and-params` + `specs` / `data-sources`（含现成合法 `time-modes`、`month-range` 预设、`resultBindings` 与 `timeFill`；月度区间绑查询须含 `dsl.filter.time.period:"month"`） |

## 3. 四层知识目录

- **路由目录**：`topic:"root", key:"catalog"`（决策树与 14 份纯 DQE 黄金示例索引，13/13 组件全覆盖）。
- **整页拼装与场景范式（`topic:"patterns"`）**：总蓝图 `page-assembly`；其余见 `topic:"patterns"` 列表。
- **组件契约卡（`topic:"components"`，13 类）**：路由表 `index`，单卡如 `table`、`metricCard`、`barChart`、`filterGroup`、`iocHeader`（`rankingCard`/`rankingDetailCard` 属 `report` 专属）。
- **横切机制卡（`topic:"specs"`，4 张，含紧凑 `mc-valid` 正例）**：`data-sources`、`filters-and-params`、`formats-and-conditions`、`interactions-and-export`。
- **协议真源（`topic:"protocols"`）**：`invariants`（高频跨节点约束与 `page.dry-run` 联动）、`map-regions`（中国 31 省/世界 177 国标准名空间）、`version-policy`。
- **精确 Schema 分片（`topic:"schemas"`，仅在 `specs/` 与示例不足时点查）**：`spec`、`executions`、`page-root`、`filters-and-params`、`data-sources/query`、`data-sources/dqe-query`、`data-sources/multi-source`、`components/<componentType>`、`shared`。
