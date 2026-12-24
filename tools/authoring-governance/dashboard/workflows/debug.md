# 流程：排障与修复（Debug）

> 职责边界：纯步骤与工具顺序，不写 DSL 字段规则。运行态 `dataErrors` 转 `workflows/repair-data-error`。

1. 先运行 `page.validate` 与表格能力预检，严格区分三类问题：
   - **协议错误（Error）**：按诊断路径、`relatedPaths` 与 `fixOptions` 定向修正 JSON；
   - **静态风险预警（Warning）**：按对应 `patterns/` 或 `specs/` 卡片核对跨节点对齐；
   - **外部运行前置（Runtime Precondition）**：属于 DQE 查询能力或网关配置问题，如实报告并核对服务，不盲改 JSON 绕过。
2. 涉及多源表格搜索、排序或后端分页异常时，调用 `page.scan` 核对各成员数据源与表格绑定，再对照 `specs/data-sources.md` 定位最早失效成员。
3. 修复后复跑校验并分别报告静态校验与运行时待验项。
