# Report（报告）产品资源总入口

本包专供 Relay 报告 Skill 使用，已裁剪掉 IOC、地图、多源 `pagedJoin`/`pagedUnion` 等报表专属内容。

## 1. 知识直读寻址规范（`content.read` / `read_mc_content`）

传 `topic` 与 `key` 时**不带 `.md` / `.json` 扩展名**，直接按以下精确键值读取（零截断，单卡 ≤ 4 KB）：

| 类别 | `topic` | 可用 `key` |
| :--- | :--- | :--- |
| **流程（纯步骤）** | `workflows` | `new-report`、`edit-report`、`repair-data-error` |
| **报告范式** | `patterns` | `business-report`、`comparison-ranking-report` |
| **组件契约（12 类）** | `components` | `index` 或具体组件名（如 `aiSummary`、`reportHeader`、`metricCard`、`barChart`、`lineChart`、`pieChart`、`table`、`text`） |
| **横切机制（2 张）** | `specs` | `data-sources`、`formats-and-conditions` |
| **L1 黄金示例（2 份）** | `examples` | `golden-report-business-overview`、`golden-report-comparison-ranking` |
| **协议与约束真源** | `protocols` | `invariants`（跨节点约束与错误码根因指引）、`version-policy` |
| **目录与裁剪 Schema** | `root` | `catalog`（决策树与选型索引）、`schema.authoring.report`（仅在组件卡信息不足时按需读，避免整份载入） |
| **全量索引** | `index` | `knowledge`（返回完整 `index.json` 目录树） |

## 2. 按任务进入流程

| 你的任务 | 读取入口 |
| :--- | :--- |
| 数据先行新建报告 | `topic: "workflows", key: "new-report"` |
| 局部修改已有报告（含给指定章节补加模块 AI 总结） | `topic: "workflows", key: "edit-report"` |
| 排查或修复当前报告数据异常（收到 `dataErrors`；无关改标题等不进入） | `topic: "workflows", key: "repair-data-error"` |

## 3. 校验与预检工具入参速查（`invoke_mc_tool`）

- `page.validate`：`{ "document": <完整页面 JSON 对象>, "expectedLayout": "report" }`
- `page.lint`：`{ "document": <完整页面 JSON 对象> }`
- `page.dry-run`：`{ "document": <页面 JSON>, "patch"?: [<RFC6902>], "expectedLayout": "report" }`（仅手工改 JSON 或 Patch 预演时按需调用；走 `page.compose.v2`/`page.edit.v2` 无需重复调用）
- `page.presentation`：`{ "document": <完整页面 JSON 对象> }`
