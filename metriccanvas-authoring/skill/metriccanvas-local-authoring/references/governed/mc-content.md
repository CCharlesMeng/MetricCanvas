# Dashboard（看板/报表）产品资源总入口

> **资源读取寻址铁律**：按 `topic` 与 `key` 读取时**严禁带 `.md`/`.json` 扩展名**（如 `topic:"workflows", key:"new-page"`、`topic:"root", key:"catalog"`）。`.md` 主题（`workflows`/`patterns`/`components`/`specs`）读 `data.content`；`.json` 主题（`schemas`/`examples`/`protocols`/`root`）读 `data.json`；省略 `key` 列该主题全部可用键。
> **高效纪律**：按下方速查表精准读取 **1 份最接近黄金示例 + 1–2 张涉及的 `specs/`** 后即可动手装配并调用 `scripts/cli.mjs validate` + `scripts/cli.mjs lint`，禁止遍历全部 `schemas/`。
> **时间约束校验铁律**：页面含 `disableFuture`、`presets` 或 `display:"modes"` 时，调用 `scripts/cli.mjs validate` / `scripts/cli.mjs associate page.presentation` 须同时传 `evaluation: { "instant": "2026-10-19T00:00:00Z", "timeZone": "Asia/Shanghai" }`（键名必须是 `instant`，不是 `now`）。

## 1. 按任务进入流程（`topic: "workflows"`）

| 你的任务 | 精确 `key` |
| :--- | :--- |
| 从零新建看板/报表（克隆黄金示例或复杂表脚手架） | `new-page` |
| 已有页调整样式、格式、单位、多语言 | `edit-style` |
| 已有页调整数据源、关联表、筛选与参数 | `edit-data` |
| 校验报错或运行时搜索/排序/分页排障 | `debug` |

## 2. 高频能力 → 精确直读入口（Dashboard 词典速查）

| 业务需求关键词 | 首选直读（`topic` / `key`） |
| :--- | :--- |
| 币种按钮切换（`display:"tabs"`）+ `byFilter` + 金额区间单位 `units` / 单月 `timePoint` / `i18n` | `examples` / `golden-dashboard-charts-and-filters` + `specs` / `filters-and-params` |
| 表格全屏 `expand` + 多级表头 `kind:"group"` + 徽标 `badgeField` + 详情弹窗 `detailViews`/`openDetail` | `examples` / `golden-dashboard-detail-table` + `specs` / `interactions-and-export` |
| 卡内按钮切换 `filterGroup` + 单源多口径 `queryModes` + 柱线双轴红线 | `examples` / `golden-ioc-governance-efficiency-board` + `specs` / `data-sources` |
| 月度区间 `presets` + 级联下拉 `candidateContext` + `CAGR` + 地区部序 `region-dept` | `specs` / `filters-and-params` + `specs` / `data-sources` |
| 日/ISO周/月 `timeRange(display:"modes")` + 跨源结果集级联 `resultBindings` + `timeFill` 补全日期 | `specs` / `filters-and-params` + `specs` / `data-sources` |
| 地图选代表处跳页 `officeNavigate` + 视角切换 `sectionGroups`/`sectionAnchors` + `unionKeys`/`joinAggregate` | `specs` / `interactions-and-export` + `specs` / `data-sources` |
| IOC 总览（6 指标卡 + 区域树 + 地图排名表）/ 代表处下钻 / 单项目档案 | `examples` / `golden-ioc-contract-business-overview`、`golden-ioc-rep-office-drilldown`、`golden-ioc-project-detail-profile` |
| 多源后端分页联表（横向补列 `pagedJoin` / 纵向合并 `pagedUnion` / 独立置顶汇总） | 优先调 ``scripts/cli.mjs scaffold``，规则查 `specs` / `data-sources` |

## 3. 四层知识目录

- **路由目录**：`topic:"root", key:"catalog"`（决策树与 14 份零 `inline` 黄金示例索引，15/15 组件全覆盖）。
- **整页拼装与场景范式（`topic:"patterns"`）**：总蓝图 `page-assembly`；其余见 `topic:"patterns"` 列表。
- **组件契约卡（`topic:"components"`，15 类）**：路由表 `index`，单卡如 `table`、`metricCard`、`barChart`、`filterGroup`、`iocHeader`。
- **横切机制卡（`topic:"specs"`，4 张，含紧凑 `mc-valid` 正例）**：`data-sources`、`filters-and-params`、`formats-and-conditions`、`interactions-and-export`。
- **协议真源（`topic:"protocols"`）**：`invariants`（高频跨节点约束与 `page.dry-run` 联动）、`map-regions`（中国 31 省/世界 177 国标准名空间）、`version-policy`。
- **精确 Schema 分片（`topic:"schemas"`，仅在 `specs/` 与示例不足时点查）**：`spec`、`executions`、`page-root`、`filters-and-params`、`data-sources/query`、`data-sources/dqe-query`、`data-sources/multi-source`、`components/<componentType>`、`shared`。
