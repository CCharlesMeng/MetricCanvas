# Report（报告）产品资源总入口

本包专供 Relay 报告 Skill 使用，已裁剪掉 IOC、地图、多源 `pagedJoin`/`pagedUnion` 等报表专属内容。

## 1. 按任务进入流程（`workflows/`，纯操作步骤）

| 你的任务 | 唯一入口 |
| :--- | :--- |
| 数据先行新建报告 | `workflows/new-report.md` |
| 局部修改已有报告 | `workflows/edit-report.md` |

## 2. 两条知识主入口（纯 DSL 事实）

- **报告范式（`patterns/`）**：`business-report`、`comparison-ranking-report`
- **组件契约（`components/`，1:1 平铺 15 类）**：先查 `components/index.md` 业务意图路由表，再按组件名直读 `components/<componentType>.md`
- **L1 黄金示例索引**：见 `catalog.json`（2 份，15/15 组件全覆盖）
- **底层封闭机制卡（`specs/`，报告裁剪集 2 张）**：`data-sources`、`formats-and-conditions`
