# Dashboard（看板/报表）产品资源总入口

> **工具调用入参铁律**：调用 `scripts/cli.mjs validate` / `scripts/cli.mjs lint` 时，请求体**必须显式包一层 `document` 键**（如 `{ "document": <整页JSON>, "expectedLayout": "dashboard" }`），严禁直接传裸页面 JSON 或使用 `page` 键名。
> **双快车道直达路由（禁止无谓反复读卡与整页克隆）**：
> - **快车道 A（常规新建看板，1 跳闭环）**：将需求中的审批范式（`overview`/`topic`/`detail`/`profile`/`custom`）、页头筛选、各槽位组件与真实业务维度/指标名**一次填入 `page.scaffold`**（槽位直填 `dim`/`dims`/`metric`/`metrics`/`progressMetric`/`extraMetrics`，同排多指标卡自动合并为单 KPI 源 `ds-kpi-strip`）→ 一步编译出完整真实 DQE 页面（`pendingSlots: []`）与 `intentSummary` → 调 `scripts/cli.mjs validate` + `page.lint(intentCheck)` 全绿即交付！**此路径无需反复查阅组件卡、无需克隆黄金示例、也无需逐个手工拼装数据源**。
> - **快车道 B（复杂多源表、高阶特性或已有页编辑）**：复杂多源表（`pagedJoin`/`pagedUnion`/`pinnedTop`）直接调 ``scripts/cli.mjs scaffold``；仅当需高阶特性（`queryModes`/`timeModes`/`compute`）或已有页修改时，按需只读 1 张对应 `specs/` 或参考示例（按 `topic` 与 `key` 读取时**严禁带 `.md`/`.json` 扩展名**，`.md` 读 `data.content`，`.json` 读 `data.json`）。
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

## 2. 快车道 B 高阶参考 → 精确直读入口（仅复杂多源表或高阶特性按需只读）

| 高阶业务需求关键词 | 按需只读（`topic` / `key`） |
| :--- | :--- |
| L1 经营总览（6 指标卡 + 重点国代/期间/三级区域树 + 8:4 中国地图与地区部排名表） | `examples` / `golden-ioc-contract-business-overview` + `patterns` / `ioc-contract-overview` |
| L2 行权治理专题（多级表头 + 居中趋势弹窗 `modal` + 卡内双 `filterGroup` + `queryModes` + 2 天红线双轴柱线图） | `examples` / `golden-ioc-governance-efficiency-board` + `specs` / `data-sources` |
| L2 商业市场多币种 + CAGR（单月 `timePoint` + 币种 `display:"tabs"` + `byFilter` + `numberRange.units` + `candidateContext` + `cagr` + `region-dept` 序 + `i18n`） | `examples` / `golden-dashboard-charts-and-filters` + `specs` / `filters-and-params` |
| L3 代表处下钻多 Tab（URL 代表处参数 + `back:"auto"` + 指标卡 `selectTab`/`filterTable` + `plain` `tabContainer` + 环图/横向柱图/父子展开表） | `examples` / `golden-ioc-rep-office-drilldown` + `patterns` / `ioc-rep-office-drilldown` |
| L4 单项目档案（无页头筛选 + 单行动态标题 + `compactStrip` + 满宽档案/预测表 + 三栏等高 `fieldText`） | `examples` / `golden-ioc-project-detail-profile` + `patterns` / `ioc-project-detail-profile` |
| L4 多源横向补列宽表 `pagedJoin`（一对多 `records` + `notApplicableFilters` + 居中 `modal`；一键一行同筛选见 `paged-join`） | `examples` / `golden-multi-metric-record-join` 或 `golden-multi-metric-paged-join`（优先调 ``scripts/cli.mjs scaffold``） |
| L4 多对象纵向合并台账 `pagedUnion`（组合键/单键/uuid + `badgeField` + `navigateBySource` + `byMember` 置顶汇总） | `examples` / `golden-multi-object-paged-union`（优先调 ``scripts/cli.mjs scaffold``） |
| 纯年度 `periodModes:["year"]` + `unionKeys/joinAggregate/ratio` 跨源聚合 + `plain` 图表切换 + `pinnedTop` 多槽置顶表 + `toolbar.search.options` | `examples` / `golden-multi-slot-pinned-table` + `specs` / `data-sources` |
| 日/ISO周/月 `timeRange(display:"modes")` + `resultBindings` + `timeFill` / 视角切换 `sectionGroups` / `officeNavigate` | `specs` / `filters-and-params`、`specs` / `data-sources`、`specs` / `interactions-and-export` |

## 3. 四层知识目录

- **路由目录**：`topic:"root", key:"catalog"`（决策树与 14 份纯 DQE 黄金示例索引，13/13 组件全覆盖）。
- **整页拼装与场景范式（`topic:"patterns"`）**：总蓝图 `page-assembly`；其余见 `topic:"patterns"` 列表。
- **组件契约卡（`topic:"components"`，13 类）**：路由表 `index`，单卡如 `table`、`metricCard`、`barChart`、`filterGroup`、`iocHeader`（`rankingCard`/`rankingDetailCard` 属 `report` 专属）。
- **横切机制卡（`topic:"specs"`，4 张，含紧凑 `mc-valid` 正例）**：`data-sources`、`filters-and-params`、`formats-and-conditions`、`interactions-and-export`。
- **协议真源（`topic:"protocols"`）**：`invariants`（高频跨节点约束与 `page.dry-run` 联动）、`map-regions`（中国 31 省/世界 177 国标准名空间）、`version-policy`。
- **精确 Schema 分片（`topic:"schemas"`，仅在 `specs/` 与示例不足时点查）**：`spec`、`executions`、`page-root`、`filters-and-params`、`data-sources/query`、`data-sources/dqe-query`、`data-sources/multi-source`、`components/<componentType>`、`shared`。
