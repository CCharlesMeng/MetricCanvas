# 工作台创作会话与持久化同步

`authoring-coordinator.ts` 编排工作副本生命周期、租约、加载与保存；`authoring-sync.ts` 管理本地持久保护队列与撤销/重做；`authoring-storage.ts` 提供带乐观并发版本的 IndexedDB 存储端口。工作台装配入口位于上层 [`../mount-workbench.ts`](../mount-workbench.ts)，跨任务会话指针位于 [`../../integration/work-session.ts`](../../integration/work-session.ts)。

## 状态采纳唯一真源与协作者边界

`AuthoringCoordinatorController`（`authoring-coordinator.ts`）是工作副本采纳、页面修订基线推进、`epoch` 范围切换、`languageLocked` 锁定状态计算以及订阅通知发射的唯一真源。`coordinator-io.ts` 与 `coordinator-leases.ts` 作为受控协作者，仅持有收窄后的语义化转移契约（`CoordinatorIoHost`、`CoordinatorLeaseHost`），不接触通用的裸状态改写、事件广播或租约令牌写口：

- `coordinator-io.ts` 负责远程读取、单次直接保存、历史分页与本地持久同步记录解析，通过 `beginLoadRead` / `restoreLocalWork` / `completeLoadedRevision` / `failLoadRead` / `finishLoadRead`、`beginSyncAttach` / `applyStoredSyncRecord` / `completeSyncAttach` / `failSyncAttach`、`beginDirectSave` / `settleDirectSave` 等原子转移方法向协调器提交结果。
- `coordinator-leases.ts` 负责创作轮次准备租约与语言创作租约的顺序编排，通过 `commitLeaseWorkingCopy` / `commitLeaseRevision`、`withPreparationFlush`、`adoptPreparationLatest`、`promotePreparationToLanguage` 以及 `releaseLanguageLease` / `releasePreparationLease` 请求协调器完成受保护状态切换。

| 修改目标 | 实现位置 | 需要保持的行为 |
| --- | --- | --- |
| 协调器状态机、工作副本替换与预览应用 | `authoring-coordinator.ts`、`coordinator-helpers.ts` | 协调器集中裁决状态转移、`epoch` 推进与通知；身份变化、受控租约或存在未保存人工编辑时拒绝外部覆盖；所有 JSON 语义比对统一复用 `@metriccanvas/page` 的 `canonicalizeJson`。 |
| 加载、保存、历史列表与修订预览 IO | `coordinator-io.ts` | 仅经原子转移接口提交加载、同步挂接与直接保存结果；加载与保存按 `scope()` 与 `epoch` 防竞态。指定页面刷新成功后通过 `onRefreshApplied` 回传已采用的工作范围，预览读取还需复核身份和工作范围。单次保存回执必须校验 `pageId`、`resourceId`、`revisionId` 与文档一致性。 |
| 语言创作与准备阶段租约 | `coordinator-leases.ts` | 仅经协调器受控租约转移接口提交变更与释放；租约期间锁定并发写入，准备态向语言租约提升、释放与基线重对齐原子完成；未确认结果不静默覆盖工作副本。 |
| 离线保护队列、发送协议与多步历史 | `authoring-sync.ts`、`sync-protocol.ts`、`history-controller.ts` | 新操作先落本地保护再发送；强幂等模式（`stableSave`）下 `unknown` 保留原操作标识供核实；单次保存模式（`delivery: 'single'`）失败或未确认时回退为本地脏草稿，允许继续编辑或手动重试；撤销/重做在同一事务内复核当前工作副本。 |
| 本地记录恢复与历史面板 | `authoring-recovery.ts`、`authoring-history.ts`、`AuthoringHistory.svelte`、`authoring-storage.ts` | 损坏、跨身份或双投影不一致的本地记录直接拒绝并保留原记录，绝不静默覆盖或盲目迁移。 |

本目录只依赖 `editing/`、`dialogue/port` 与 `page-assets/`，禁止反向依赖工作台顶层装配或 AI 桥接模块。
