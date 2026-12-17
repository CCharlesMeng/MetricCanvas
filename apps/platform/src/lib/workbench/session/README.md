# 工作台创作会话与持久化同步

`authoring-coordinator.ts` 编排工作副本生命周期、租约、加载与保存；`authoring-sync.ts` 管理本地持久保护队列与撤销/重做；`authoring-storage.ts` 提供带乐观并发版本的 IndexedDB 存储端口。工作台装配入口位于上层 [`../mount-workbench.ts`](../mount-workbench.ts)，跨任务会话指针位于 [`../../integration/work-session.ts`](../../integration/work-session.ts)。

| 修改目标 | 实现位置 | 需要保持的行为 |
| --- | --- | --- |
| 协调器状态机、草稿替换与预览应用 | `authoring-coordinator.ts`、`coordinator-helpers.ts` | 身份变化、受控租约或存在未保存人工编辑时拒绝外部覆盖；所有 JSON 语义比对统一复用 `@metriccanvas/page` 的 `canonicalizeJson`。 |
| 加载、保存、历史列表与修订预览 IO | `coordinator-io.ts` | 加载与保存按 `scope()` 与 `epoch` 防竞态；单次保存回执必须校验 `pageId`、`resourceId`、`revisionId` 与文档一致性。 |
| 语言创作与准备阶段租约 | `coordinator-leases.ts` | 租约期间锁定并发写入，释放与基线重对齐原子完成；未确认结果不静默覆盖工作副本。 |
| 离线保护队列、发送协议与多步历史 | `authoring-sync.ts`、`sync-protocol.ts`、`history-controller.ts` | 新操作先落本地保护再发送；`unknown` 状态保留原操作标识供核实，不另建命令重发；撤销/重做在同一事务内复核当前工作副本。 |
| 本地记录恢复与历史面板 | `authoring-recovery.ts`、`authoring-history.ts`、`AuthoringHistory.svelte`、`authoring-storage.ts` | 损坏、跨身份或双投影不一致的本地记录直接拒绝并保留原记录，绝不静默覆盖或盲目迁移。 |

本目录只依赖 `editing/`、`dialogue/port` 与 `page-assets/`，禁止反向依赖工作台顶层装配、AI 桥接或发布审查模块。
