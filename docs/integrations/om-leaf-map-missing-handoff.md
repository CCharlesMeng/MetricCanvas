# OM 联调排障 Handoff：合同商务总览点击代表处（叶子节点）地图消失

> 适用页面：`pages/business/dashboard/ioc/commercial/contract-business-overview.json`（及同样通过展示事实 `regionDepartment` 分流代表处底图的 IOC 看板）
> 关联接入手册：[Operation Map 地图接入](../operation-map-geography.md)

## 1. 现象与根因一句话总结

- **现象**：全球、地区部视图下地图正常；点击跳转到代表处（叶子节点）时，地图偶发消失，内容区只剩「代表处指标明细」一张表格。
- **直接原因**：在合同商务总览页面元数据中，**全球地图、地区部地图、代表处表格都不依赖 `fact: regionDepartment`**，**只有代表处（叶子节点）的 6 张地图**（`china-map*` / `regional-map*`）在 `visibleWhen` 里强依赖展示事实 `regionDepartment`：
  ```json
  { "fact": "regionDepartment", "op": "isNotNull" },
  { "fact": "regionDepartment", "op": "eq" | "ne", "value": "中国地区部" }
  ```
- 运行时求值（`packages/page/src/condition.ts`）只要判定 `regionDepartment` 为 **缺失 / `pending` / `error` / `value: null` / `filterRevision` 与运行时不一致**，就会同时裁掉中国与海外全部代表处地图组件（DOM 中完全消失），而 `office-overview-table` 不校验该事实，因而只剩表格。

---

## 2. OM 现场 5 分钟定锤排查

在 OM 挂载 MC Embed 的入口（调用 `mount('#dashboard', ...)` 处）临时加上诊断日志，复现一次「点进代表处后地图消失」，记录以下 4 项现场快照：

```js
// 临时诊断：挂在 OM 的 mount 选项周围
const debugTrace = [];
const handle = mount('#dashboard', {
  document: pageDocument,
  initialSearch,
  dataGateway,
  regionMap: { geography },
  displayInputs: facts.displayInputs,
  onEvent(event) {
    if (event.type === 'filter-change') {
      const before = facts.displayInputs.getSnapshot()?.values?.regionDepartment;
      facts.setSelection(event.search, event.filterRevision);
      const after = facts.displayInputs.getSnapshot()?.values?.regionDepartment;
      const entry = {
        ts: Date.now(),
        search: event.search,
        eventFilterRevision: event.filterRevision,
        before,
        after,
      };
      debugTrace.push(entry);
      console.warn('[OM-MAP-DIAG] filter-change', entry);
    }
  },
});

// 复现地图消失后，在浏览器 Console 执行：
window.__omMapDiag = () => ({
  url: location.href,
  snapshot: facts.displayInputs.getSnapshot(),
  recentEvents: debugTrace.slice(-10),
  visibleComponents: Array.from(document.querySelectorAll('[data-component]')).map((el) =>
    el.getAttribute('data-component'),
  ),
});
```

复现当刻在控制台执行 `window.__omMapDiag()`，同时确认以下数据：

1. **当前代表处名称与授权树节点**：在 OM 传入的授权 `nodes` 中查 `level === 'office'` 且 `value === 当前 rep-office` 的节点，确认该节点是否存在、`disabled` 是否为 `false`、`parent` 是否为 `{ level: 'region-dept', value: '<地区部名>' }`。
2. **最近一条 `filter-change` 的 `eventFilterRevision`** 与 **`snapshot.values.regionDepartment.filterRevision`** 是否一致。
3. **是否存在异步加载授权树 / 异步更新 `regionDepartment`**：记录授权树拉取完成时间与 `filter-change` 触发时间的先后顺序。
4. **是否复用过同一个 `facts` / `displayInputs` 实例**：切换菜单、切身份或重新 `mount` / `handle.update` 时是否创建了新的 `facts`。

---

## 3. 现场快照对照表（按 `regionDepartment` 立即定因）

| `snapshot.values.regionDepartment` 现场状态 | 真实原因 | 排查与修复动作（OM 侧） |
| --- | --- | --- |
| `undefined`（或 `displayInputs` 未传、`permissionRevision` 为空） | 宿主未注入 `regionDepartment` 展示事实，或 `permissionRevision` 非有效非空字符串导致运行时清空了快照 | 确认 `mount` / `handle.update` 始终传入合法 `displayInputs` 且 `permissionRevision` 非空；若 OM 已有其他 `displayInputs`，需合并进同一份 `values`（不要被覆盖） |
| `{ status: 'error', ... }` | 当前点击的代表处在 OM `nodes` 授权树里**查不到**、被标为 `disabled: true`，或该代表处节点**缺少 `parent.value`**（或 `nodes` 用编码而 `rep-office` 是名称，键不对齐） | 核对 `fetchRegionCandidates` 返回的候选与构建 `regionDepartment` 事实的 `nodes` 是否为**同一份授权树**；确保每个 `office` 节点都有 `parent: { level: 'region-dept', value: '<地区部>' }` 且与业务行 `org-key` / `region-key` 键口径一致 |
| `{ status: 'pending', ... }` | OM 异步拉取授权树尚未返回，或树返回后**没有按当前最新已应用选择重算并通知订阅方** | 在授权树异步就绪时，用**最近一次已应用的 `search` 与 `filterRevision`** 重新计算 `regionDepartment` 并主动触发 `subscribe` 回调通知 MC |
| `{ status: 'ready', value: null, ... }` | 仍停留在全球/清空态，说明 `onEvent('filter-change')` 未触发 `setSelection`，或 `search` 解析未识别当前 URL 参数（例如 `region-dept` 与 `rep-office` 解析顺序/参数名不符） | 确认 `onEvent` 未被外层覆盖或提前 `return`；核对 `search` 中实际的 `rep-office` / `region-dept` 参数与解析逻辑一致 |
| `{ status: 'ready', value: '中国地区部', filterRevision: N }` 但 **`N !== 运行时最新 filterRevision`** | 1. 宿主异步回填时写入了过期的 `filterRevision`；<br>2. 跨会话 / 重建实例时复用了旧 `facts`（旧 `filterRevision > 0`，新会话从 `0` 起步）；<br>3. 命中 MC 引擎旧版本的 `filterRevision` 静默递增缺陷（见第 4 节） | 1. 每次 `mount`（或重置会话）创建独立 `facts`，初始态 `filterRevision` 传 `undefined`；<br>2. 异步回执只提交最新 `filterRevision`，丢弃过期回执；<br>3. 升级到包含本轮 MC 引擎修复的 Embed 构建 |

---

## 4. MC 引擎侧同步修复项（升级 Embed 后生效）

本次 MC 同步排查并修复了两处会导致 `filterRevision` 与 `filter-change` 事件脱节的引擎缺陷：

1. **`completeFilterPreparation` 无效空推进时误增 `filterRevision`**（`packages/engine/runtime/src/filter-state.ts`）：
   - 当页面存在待解析筛选（如值直达 URL `?region=...` 或定稿日期准备）时，空 `values` 的 `completePreparation` 此前仍会无条件执行 `ctx.revision++` 并通知订阅方，但 `changed.size === 0` 导致不发 `filter-change`，进而令 `regionDepartment.filterRevision` 落后 1 个版本卡死在 `pending`。
   - **修复**：仅当至少有一个待准备筛选真正出队时才递增 `ctx.revision` 并通知订阅方。
2. **`state.revision` 递增但筛选值未变时漏发 `filter-change`**（`packages/engine/runtime-ui/src/surface/session-runtime-binding.ts`、`url-param-sync.ts`）：
   - 当门控状态变化（如 `preparation` / `confirmation` / `intersections` 解除但筛选值本身未变）触发 `ctx.revision++` 时，运行时已将新 `filterRevision` 写入展示层，此前却因 `changed.size === 0` 跳过 `filter-change` 事件广播，导致绑定 `filterRevision` 的外部展示事实永久 `pending`。
   - **修复**：`subscribeFilterState` 检测到 `state.revision !== previousRevision` 且 `changed.size === 0` 时，不重置表格/关闭详情，但仍同步发出携带最新 `filterRevision` 的 `filter-change` 事件（仅在查询串实际变化时写回浏览器 URL）。

> **交付注意**：OM 侧更新时需同步替换同一批构建产出的 Embed 入口与全部 `chunks/`，避免混用旧 chunk。

---

## 5. 回归验收清单（OM 联调）

- [ ] 全球 → 点地区部 → 点中国代表处（含不在固定样例中的代表处）：`china-map` 与 `office-overview-table` 同时展示。
- [ ] 全球 → 点海外地区部 → 点海外代表处：`regional-map` 与 `office-overview-table` 同时展示。
- [ ] 弱网/慢树场景（延迟授权树或慢 DQE）：点击叶子节点后，即使短暂等待，最终 `regionDepartment` 与 `filterRevision` 对齐，地图自动出现，不会永久消失。
- [ ] 值直达 URL（`?region=<代表处>`）与明确层级 URL（`?rep-office=<代表处>`）冷启动均正常展示地图。
- [ ] 切换页面/重新挂载合同商务总览后再次下钻代表处，地图正常展示且 `filterRevision` 一致。
