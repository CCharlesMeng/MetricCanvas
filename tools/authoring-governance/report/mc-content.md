# Report（分析报告）产品资源总入口

本包专供 Relay 分析报告 Skill 使用，已剥离看板专属组件，专注「数据先行 + 章节叙事 + 冻结采集快照」。

## 1. 按任务进入流程（`workflows/`，纯操作步骤）

| 你的任务 | 唯一入口 |
| :--- | :--- |
| 数据先行新建报告（受控装配或黄金模板克隆改写） | `workflows/new-report.md` |
| 局部修改已有报告 | `workflows/edit-report.md` |

## 2. 四层知识按需点查入口（每片均 < 18 KB，零截断）

- **整页拼装与章节范式（`patterns/`）**：
  - **必读总蓝图**：`patterns/page-assembly.md`（全局 `params` 做公共维度筛选 vs `reportHeader` 日期筛选分工、标准四段章节流、组件搭档禁忌）
  - 细分范式：`business-report`、`comparison-ranking-report`
- **黄金可克隆示例库（`catalog.json` + `examples/`，共 3 份，15/15 组件全覆盖）**：
  - 真实 DQE 取数 + 全局参数报告首选参考/克隆 `examples/golden-report-query-full-scene.json`。
- **组件契约卡（`components/`，1:1 平铺 15 类）**：先查 `components/index.md`，再读 `components/<componentType>.md`。
- **底层机制卡（`specs/`，报告裁剪集 3 张）**：`data-sources`、`filters-and-params`、`formats-and-conditions`。
- **精确 Schema 字典分片（`topic: "schemas"`，覆盖全部嵌套属性）**：
  - 顶层与多语言：`schemas/page-root`；参数与时间筛选：`schemas/filters-and-params`
  - 数据源与 DQE 查询：`schemas/data-sources/fields-and-inline`、`schemas/data-sources/query`、`schemas/data-sources/dqe-query`
  - 单个组件完整字典：`schemas/components/<componentType>`（及 `schemas/shared`、`schemas/shared-actions-and-charts`）
