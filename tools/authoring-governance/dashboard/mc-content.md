# Dashboard（看板/报表）产品资源总入口

> **`content.read` 返回字段规则**：读取 `.md` 主题（`workflows` / `patterns` / `components` / `specs`）从 `data.content` 取文本；读取 `.json` 主题（`schemas` / `examples` / `protocols` / `root`）从 `data.json` 取已解析对象；`topic: "index"` 读 `data.topics`；省略 `key` 读 `data.keys`。

先看 IOC 四层业务场景架构与整页拼装蓝图、再选无 `inline` 真实 DQE 黄金基线克隆改写、最后按需点查单卡或 Schema 切片。

## 1. 按任务进入流程（`workflows/`，纯操作步骤）

| 你的任务 | 唯一入口 |
| :--- | :--- |
| 从零新建 IOC 合同商务看板/报表（克隆黄金模板改写或复杂表脚手架） | `workflows/new-page.md` |
| 已有页局部调整样式、格式、单位、多语言 | `workflows/edit-style.md` |
| 已有页调整数据源、关联表、筛选与参数 | `workflows/edit-data.md` |
| 校验报错或运行时搜索/排序/分页不达预期 | `workflows/debug.md` |

## 2. 四层知识按需点查入口

- **整页拼装与 IOC 场景拓扑（`patterns/`）**：
  - **必读总蓝图**：`patterns/page-assembly.md`（IOC 合同商务 L1 总览 → L2 专题 → L3 代表处下钻 → L4 单项目档案四层体系、全局 `params` + `filters` 五层贯通、4 类容器嵌套与组件搭档）
  - **IOC 四层核心范式**：`ioc-contract-overview`、`ioc-governance-topic-board`、`ioc-rep-office-drilldown`、`ioc-project-detail-profile`
  - **专项与多源表范式**：`multi-metric-table`、`multi-object-table`、`pinned-summary-table`、`detail-table`、`overview-ioc`、`charts-and-filters`、`period-comparison`、`map-and-ranking`、`line-gauge-summary`
- **100% 纯 DQE 查询黄金示例库（`catalog.json` + `examples/`，共 14 份，零 `inline`，18/18 组件全覆盖）**：
  - 按业务层级首选克隆：`golden-ioc-contract-business-overview`（L1 总览）、`golden-ioc-governance-efficiency-board`（L2 专题）、`golden-ioc-rep-office-drilldown`（L3 代表处下钻）、`golden-ioc-project-detail-profile`（L4 项目档案）；多源复杂联表优先调 `table.scaffold` 算子。
- **组件契约卡（`components/`，1:1 平铺 18 类）**：先查 `components/index.md` 意图路由表，再读 `components/<componentType>.md`。
- **横切机制卡（`specs/`，封顶 4 张）**：`data-sources`、`filters-and-params`、`formats-and-conditions`、`interactions-and-export`。
- **机器可读协议真源与跨节点约束（`topic: "protocols"`，通过 `data.json` 读取）**：
  - `protocols/invariants`：高频 L2/L3 跨节点约束矩阵与错误码根因指引（组装前自查、报错定位与 `page.dry-run` 联动）；
  - `protocols/map-regions`：`china`（31 省全称）与 `world`（177 英文国名）底图标准名空间清单（配置 `mapChart.nameMap` 必查）；
  - `protocols/version-policy`：当前协议版本与可读版本范围。
- **精确 Schema 字典分片（`topic: "schemas"`，通过 `data.json` 读取，覆盖全部嵌套属性与工具入参）**：
  - 工具入参真源切片：`schemas/spec`（`PageBuildSpec` 完整结构、已物化 `intent`/`pinnedComponent` 枚举与样例）、`schemas/executions`（`results.normalize.v2` `executions[]` 规范形态与 DQE 原始单项形态契约与样例）
  - 顶层分区分组与详情视图：`schemas/page-root`（`sectionGroups`、`sectionAnchors`、`detailViews`、`mapOverrides`、`strictURLInputs`）
  - 级联/树形筛选与参数：`schemas/filters-and-params`（`dependsOn`、`clearOnChangeOf`、`hierarchyPicker`、`treeSelection`、`blockedRanges`）
  - 数据源与 DQE 进阶查询：`schemas/data-sources/fields-and-inline`、`schemas/data-sources/query`、`schemas/data-sources/dqe-query`（`periodAggregation`、`timeModes`、`queryModes`）、`schemas/data-sources/multi-source`
  - 单个组件完整子属性字典：`schemas/components/<componentType>`（及 `schemas/shared`、`schemas/shared-actions-and-charts`）
