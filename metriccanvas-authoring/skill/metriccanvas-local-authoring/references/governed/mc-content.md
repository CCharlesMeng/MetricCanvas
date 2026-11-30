# Dashboard（报表）产品资源总入口

先判起点再进唯一流程，知识按需点查，不读取全量手册。

## 1. 按任务进入流程（`workflows/`，纯操作步骤）

| 你的任务 | 唯一入口 |
| :--- | :--- |
| 从零新建报表页面 | `workflows/new-page.md` |
| 已有页局部调整样式、格式、单位、多语言 | `workflows/edit-style.md` |
| 已有页调整数据源、关联表、筛选与参数 | `workflows/edit-data.md` |
| 校验报错或运行时搜索/排序/分页不达预期 | `workflows/debug.md` |

## 2. 两条知识主入口（纯 DSL 事实）

- **组合拓扑（`patterns/`）**：`overview-ioc`、`detail-table`、`multi-metric-table`、`multi-object-table`、`pinned-summary-table`、`charts-and-filters`、`period-comparison`、`map-and-ranking`、`line-gauge-summary`
- **组件契约（`components/`，1:1 平铺 18 类）**：先查 `components/index.md` 业务意图路由表，再按组件名直读 `components/<componentType>.md`
- **L1 黄金示例索引**：先读 `catalog.json` 的业务是非决策树，按 `whenToUse` / `whenNotToUse` 命中唯一 L1 JSON（10 份，18/18 组件全覆盖）；缺关键判别信息时按 `askIfMissing` 先追问。
- **底层封闭机制卡（`specs/`，全集 4 张，按需点查）**：`data-sources`、`filters-and-params`、`formats-and-conditions`、`interactions-and-export`
