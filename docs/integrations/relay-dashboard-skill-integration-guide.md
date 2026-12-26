# Relay Dashboard Skill 架构与接入使用说明（`--profile dashboard` / `3.0.0`）

> 适用对象：从零接入 `relay-dashboard`（报表 / IOC / 复杂明细表）Skill 的 Relay 架构、工程与 Prompt 开发团队。  
> 目标基线：Page Schema `6.153` · Tool Interface `3.0.0`（100% 纯 Node.js 22+ 离线引擎，零 Python 依赖）· 一键出包命令 `pnpm relay:handoff`。

---

## 1. 整体架构与职责边界

MetricCanvas 采用**单源核心 → 按 Profile 最小化纯 JS 四项分发**架构。Relay 侧与 MC 离线四项包之间严格解耦：**Relay 负责一切在线状态、授权、真实查数与大模型编排；MC 四项包完全离线、零 Python 依赖、零网络副作用，负责知识路由、确定性脚手架生成、查询/结果归一化、结构分析/换源、协议校验与跨节点预检**。

```mermaid
flowchart LR
    User["用户自然语言需求"] --> Relay["Relay 编排层 & Dashboard Skill"]
    subgraph Online["Relay 在线职责（有状态 / 有网络）"]
        Relay --> LLM["大模型决策与局部修改"]
        Relay --> Auth["用户身份与权限 / 会话 CAS"]
        Relay --> DQE["数据网关 / 真实 DQE 执行"]
        Relay --> Store["页面仓储 / 修订保存 / 预览"]
    end
    subgraph Offline["MC 纯 JS 四项包（零 Python / 零网络 / 确定性离线）"]
        CLI["node mc-tools/cli.mjs<br/>标准信封 invoke"]
        Content["mc-content/ (~390 KB)<br/>封闭知识树 + 13 张组件卡 + 14 份 L1"]
        NodeOps["全量同源 Node 22+ 算子（18 项）<br/>page.scaffold / table.scaffold / dataSource.build /<br/>content.read / validate / lint / dry-run / rebind / upgrade"]
        CLI --> Content
        CLI --> NodeOps
    end
    Relay -- "stdin/stdout JSON<br/>metriccanvas-mc-request/1" --> CLI
    CLI -- "metriccanvas-mc-result/1<br/>ok / partial / error" --> Relay
```

### 为什么 Dashboard 与 Report 采用不同工具范式？

- **Report（报告）**：章节叙事高度模板化，适合 `page.compose.v2` / `page.edit.v2` 受控整页装配。
- **Dashboard（报表 / IOC）**：覆盖 **13 类活跃组件**、多级筛选、地图下钻与 4 类复杂多源表格（`pagedJoin` / `records` / `pagedUnion` / `pinnedTop`；`rankingCard`/`rankingDetailCard` 归属 `report`），采用双快车道工具范式：
  1. **快车道 A：确定性整页脚手架 `page.scaffold`**（常规 4 审批范式 `overview`/`topic`/`detail`/`profile` 与 `custom` 按槽位增材编译，零黄金示例残留，直接填真实业务字段一步产出合法 DQE 页面）；
  2. **快车道 B：确定性复杂表脚手架 `table.scaffold`**（一键生成对齐 `dataSources` / `ordering` / `pagination` / `toolbar.search` / `iocHeader` 的 `6.153` 多源复杂表骨架）+ **按需只读 `specs/` 与 14 份 L1 黄金示例**；
  3. **局部结构算子 `page.scan` / `page.analyze` / `page.rebind` / `page.parameters` / `page.upgrade`**（支撑已有报表迭代与安全换源）；
  4. **双层护栏 `page.validate` + `page.lint`（含 `intentCheck`）+ `page.dry-run`**（精确分离「可修的页面静态跨节点错误」与「需部署侧确认的外部 DQE/数据网关运行前置」）。

---

## 2. 四项包目录结构与模块功能详解

执行 `pnpm relay:handoff`（或单包 `tsx tools/authoring-governance/build-profile-pack.ts --profile dashboard --output <dir>`）后，生成严格纯 JS 四项封包（`mc-content/` **< 400 KB**，整包解压 **~1.4 MB**，`.tar.gz` 压缩归档 **< 400 KB**，零 Python 文件与 pip 依赖）：

```text
<dashboard-pack>/
├── mc-content.md                     # 给模型读的总入口路由卡（双快车道 -> workflow -> 知识入口）
├── mc-content/                       # 极简治理知识库（< 400 KB，零历史噪声、按需分片 Schema）
│   ├── index.json                    # 机器可读全量 topic:key -> 相对路径索引
│   ├── mc-content.version.json       # 内容 SHA-256 清单
│   ├── catalog.json                  # 业务是非决策树（Q1/Q2/Q3）+ 14 份 L1 正反向触发索引
│   ├── protocols/                    # invariants.json / map-regions.json / version-policy.json（默认 6.153）
│   ├── workflows/                    # 【纯动词，4 份】new-page / edit-data / edit-style / debug
│   ├── patterns/                     # 【拓扑骨架与总蓝图，14 份】page-assembly + 4 类 IOC 审批范式 + 9 类专项模式
│   ├── components/                   # 【1:1 平铺，index.md + 13 张活跃组件卡】每张 ≤ 4 KB，与 Dashboard Schema 严格双射
│   │   ├── index.md                  # 业务呈现意图 -> 唯一组件类型路由表
│   │   └── <componentType>.md        # barChart / button / compositeCard / fieldText / filterGroup /
│   │                                 # iocHeader / lineChart / mapChart / metricCard / pieChart /
│   │                                 # tabContainer / table / text
│   ├── specs/                        # 【横切原语封闭集，严格封顶 4 张】
│   │   ├── data-sources.md           # 5 种页面数据源选型矩阵与后端分页/排序/搜索边界
│   │   ├── filters-and-params.md     # 筛选器、页面参数与 query.filterBindings 规则
│   │   ├── formats-and-conditions.md # 规范数值格式闭集、动态列标题、visibleWhen 与多语言 i18n
│   │   └── interactions-and-export.md# 下钻导航、详情视图、Excel 导出与行展开互斥边界
│   ├── schemas/                      # 按主题/组件分片的派生 JSON Schema（仅在 specs 与示例不足时点查）
│   └── examples/                     # 【14 份 6.153 纯净 L1 黄金示例，13/13 活跃组件 100% 覆盖】
│       ├── golden-ioc-contract-business-overview.json
│       ├── golden-ioc-governance-efficiency-board.json
│       ├── golden-ioc-rep-office-drilldown.json
│       ├── golden-ioc-project-detail-profile.json
│       ├── golden-dashboard-ioc-overview.json
│       ├── golden-dashboard-map-and-ranking.json
│       ├── golden-dashboard-line-gauge-kv.json
│       ├── golden-dashboard-charts-and-filters.json
│       ├── golden-dashboard-period-comparison.json
│       ├── golden-dashboard-detail-table.json
│       ├── golden-multi-metric-paged-join.json
│       ├── golden-multi-metric-record-join.json
│       ├── golden-multi-object-paged-union.json
│       └── golden-multi-slot-pinned-table.json
├── mc-tools.md                       # 工具接入速查说明
└── mc-tools/                         # 100% 纯 Node.js 22+ 零外部依赖封闭离线运行时
    ├── cli.mjs                       # 唯一公开进程入口（内置禁网守卫，Relay 仅调用此文件）
    ├── interface.json                # 紧凑注册 18 项算子输入/输出契约与错误闭集
    ├── release.json                  # 全量四项文件 SHA-256 与 releaseId 摘要锁
    └── THIRD-PARTY-LICENSES.md       # 内联校验库许可证声明
```

---

## 3. 18 项注册同源算子参考手册

Relay 统一通过 `node mc-tools/cli.mjs invoke <operation>` 调用，stdin 传标准请求信封，stdout 返回标准回执信封：

```json
// Request (stdin)
{ "format": "metriccanvas-mc-request/1", "requestId": "req-001", "input": { ... } }

// Response (stdout)
{ "format": "metriccanvas-mc-result/1", "requestId": "req-001", "operation": "<op>", "status": "ok | partial | error", "data": { ... }, "diagnostics": [ ... ] }
```

- **进程退出码**：`0` = `ok` 或 `partial`；`2` = 产品输入/业务拒绝（`error`）；`3` = 运行环境缺失或包完整性校验失败。
- **时间敏感调用**：涉及相对时间或禁选未来日期校验时，由 Relay 按轮次冻结并传入 `input.evaluation = {"instant": "<ISO8601 UTC>", "timeZone": "Asia/Shanghai"}`（不要由模型填写）。

| 分类 | 算子名称 | 核心输入 | 核心输出与用途 |
| :--- | :--- | :--- | :--- |
| **知识读取** | `content.read` | `{ topic, key? }` | 零截断直读 `mc-content/` 内任意知识卡、组件卡、L1 示例、`catalog` 或分片 Schema；`.md` 返回 `data.content`，`.json` 返回 `data.json`；`key:"index"` 自动回退键列表，缺失键附带 `availableKeys` |
| **整页脚手架** | **`page.scaffold`** | `{ archetype, pageId, title, header?, notice?, slots?, sections? }` | 按审批 4 范式（`overview`/`topic`/`detail`/`profile`）或 `custom` 增材编译零残留整页骨架，槽位直填业务维度/指标一步产出合法 DQE 源（同排指标卡自动合并为共享 `ds-kpi-strip`）与 `intentSummary` |
| **复杂表脚手架** | **`table.scaffold`** | `{ kind, pageId, title, columns?, joinKey?, recordKey?, searchField?, defaultSortField?, pageSize? }` | 确定性生成 4 类规范复杂表骨架（`multi-metric-paged-join` / `multi-metric-record-join` / `multi-object-paged-union` / `pinned-summary`），零 `initial` 且自带校验结果与运行前置说明 |
| **零 `initial` 自由接数** | **`dataSource.build`** | `{ dataSourceId, dsl, sampleRows?, filterBindings?, paginationMode?, pageSize?, fieldHints? }` | 无需 `DataContext`/`PageBuildSpec`，直接消费自由 DQE DSL 与可选样本行确定性产出零 `source.initial` 合规 `data.sources` 与 `tableHints`（可直连 `page.bind`） |
| **确定性绑定与清洗** | `page.bind` / `page.normalize` | `{ document, sources, sourceMap?, preserveBindings?, stripInitial? }` / `{ document, stripInitial? }` | Dashboard 档位默认省略 `source.initial`，确定性合并 `fields`/`query` 并返回 `BIND_ALIGNMENT_REQUIRED` 与透明 `adjustments[]` |
| **双层质量门禁** | `page.validate` | `{ document, expectedLayout?: "dashboard", evaluation? }` | 同源完整结构与语义校验（Dashboard 档位硬拒绝 `source.initial`），输出带精确 JSON Pointer 与 `relatedPaths`/`fixOptions` 的诊断 |
| | **`page.lint`** | `{ document, intentCheck? }` | 复杂表格 + 跨节点静态语义预检与可选交付意图核验（`requiredTypes`/`forbiddenTypes`/`pendingSlots`），分离可修的 `data.warnings` 与外部 `data.runtimePreconditions` |
| | **`page.dry-run`** | `{ document, patch?, sampleRowsBySource?, expectedLayout?, evaluation? }` | 可选应用 JSON Patch 后一次性预演校验、Lint、呈现审计与地图标准地名覆盖检查 |
| | `page.presentation` | `{ document, baseline?, presentationIntent?, evaluation? }` | 审计数值格式、单位与刻度冲突（不自动重写页面） |
| **数据与查询** | `query.prepare` | `{ spec, dataContext }` | 按数据上下文与取数单元生成合规 DQE `dsl_list`（`execution: not-run`） |
| | `results.normalize.v2` | `{ spec, dataContext, executions }` | 将 Relay 执行 DQE 返回的行数据归一化为结果字段契约与呈现建议 |
| **已有页分析与改造** | `page.project` | `{ document, evaluation? }` | 只读投影页面版本、可读性、能力下限与待升级项 |
| | `page.scan` | `{ document, componentIds? }` | 只读扫描页面数据源、字段消费、筛选器与参数（支持按组件 ID 限域读取） |
| | `page.analyze` | `{ documentJson, baseline, requirements?, dataRequests?, links?, resultRecords?, context? }` | 形成稳定用数分析报告与未闭环缺口 |
| | `page.rebind` | `{ documentJson, baseline, report, sourceId, resultRef, fieldMap, resultRecords, context }` | 原子化受控换源，自动校验共享消费者、行键与字段契约 |
| | `page.parameters` | `{ action: "extract"|"prepare"|"resolve", document, ... }` | 模板页面参数提取、筛选组装与实例化解析 |
| | `page.upgrade` | `{ document, target? }` | 将旧版本报表页面确定性升级到 `6.153`（含旧根级 `iocHeader` 等规范迁移） |

> 注：本 Profile 已裁掉 `page.compose.v2`/`edit.v2`（报告专属）以及旧版 v1 / 状态检查入口，防止模型混淆两套范式。

---

## 4. 推荐 Relay Agent 编排流程（4 类典型场景）

### 场景 A：新建复杂多源表格（最推荐，一次成形率最高）
1. **业务路由**：调 `content.read(topic:"root", key:"catalog")` 按 `decisionTree`（Q1 → Q2 → Q3）确认表型；若用户未说明「横向补列 vs 纵向合并」或「主键是否唯一 / 补列源是否支持全部筛选」，直接按 `askIfMissing` **先反问用户，不盲猜**。
2. **生成骨架**：调 `table.scaffold` 确定性产出 `6.153` 完整页面骨架（自动配好 `iocHeader`、`ordering`、`pagination.mode:"query"`、`canSelectPage`、`notApplicableFilters` 与 `toolbar.search`）。
3. **接数与定制**：按真实数据上下文替换对象名/字段名/查询绑定（必要时调 `content.read(topic:"specs", key:"data-sources")` 或 `components/table`）。
4. **双层验收**：依次调 `page.validate(expectedLayout:"dashboard")` 与 `page.lint`：
   - `errors` 或 `warnings` 非空 → 按 `relatedPaths` / `fixOptions` 修复至双零；
   - `runtimePreconditions` 非空 → **不要乱改 JSON 试图消除它**，直接作为部署/联调核对提示展示给用户或 Relay 联调层（例如提示确认网关已启用 `encodeSearch`）。

### 场景 B：新建常规概览 / 地图 / 图表 / 指标看板（`page.scaffold` 1 跳直达）
1. **直接编译骨架**：读 `mc-content.md` 后直接调用 `page.scaffold`，传入审批范式（`overview`/`topic`/`detail`/`profile`/`custom`）、页头筛选与各槽位真实业务维度/指标名，一步生成零残留的 `6.153` 完整 DQE 页面与 `intentSummary`（无需克隆黄金示例或逐张读组件卡）。
2. **高阶特性按需补齐**：若需求含 `queryModes`、`timeModes`、`compute`、动态列标题等高阶特性，再按需只读对应 `specs/` 或 1 份 L1 黄金示例做局部增强。
3. **收口验证**：若 `page.scaffold` 已返回 `ok: true` 且 `pendingSlots: []` 且未做二次手改，可直接交付；做过二次修改后走 `page.validate` + `page.lint(intentCheck)` + `page.presentation` 收口。

### 场景 C：已有报表的局部修改 / 换源 / 升级
1. 完整页面 JSON 保留在 Relay 程序内存，先调 `page.project`（判断是否需要 `page.upgrade`）与 `page.scan(componentIds:[...])` 只提取目标组件及受影响数据源契约。
2. 纯样式/格式/单位/多语言修改走 `workflows/edit-style.md` + `specs/formats-and-conditions.md`；换源走 `page.analyze` → Relay 真实查数 → `page.rebind`。
3. 改后走 `page.validate` + `page.lint` + `page.presentation`，再由 Relay 执行 CAS 保存。

> **同主版本高次版本前向实检（重要 — 勿在 Relay 入口加硬版本拦截）**：
> - `mc-tools` 内的 `page.project`、`page.validate` 与 `page.dry-run` 对同主版本高次版本（例如平台侧已升至 `6.154`，而 Relay 内置 MC 包仍为 `6.153`）采用**能力实检优先**：只要页面未用到当前包不认识的新属性，校验与增量修补均直接放行，并**原样保留页面原本的 `schemaVersion`**（不降级）；仅当页面确实包含高版本独占新字段时，`.strict()` 实检才会精确拒绝并返回 `/schemaVersion` 升级提示与未知字段路径。
> - **Relay 适配层规范**：不要在 `mc_patch_and_verify` / `mc_build_components` / `mc_inspect_page` 入口处仅凭 `doc.schemaVersion > release.defaultPageSchema` 提前抛出 `WORKDOC_SCHEMA_STALE` 硬拦截；应直接交由 `mc-tools` 的 `page.project` / `page.validate` / `page.dry-run` 按实际能力裁决。同时 `save/update_local_page_metadata` 在写入草稿前应复用 `page.validate`（或 `page.dry-run`）门禁，避免落盘无法预览的无效草稿。

### 场景 D：校验报错或运行时交互排障
1. 读 `workflows/debug.md`，同时收集 `page.validate` 错误与 `page.lint` 报告。
2. 优先按 `relatedPaths` 与 `fixOptions` 定位跨节点不对齐（如 `pagedJoin` 误配 `defaultSort`、补列成员开 `sortable`、`barChart` 双轴与 `order` 互斥、`rowExpansion` 与 `toolbar.export` 互斥等）。
3. 若静态零错误且 `runtimePreconditions` 命中，则转交数据网关 / DQE 侧核查。

### 4.5 推荐实践：模型输出上限配置与 Relay 编排层有状态草稿模式

#### 1) 混合推理模型（如 `deepseek-v4-flash`）的 `max_tokens` 与截断检测红线

混合推理模型默认开启思考链时，**`reasoning_tokens` 会计入 `max_tokens` 总额度**（复杂看板单轮思考常占 4,000–6,000 tokens，再叠加 2,800–3,500 tokens 的整页工具调用参数，总计约 7,500–9,500 tokens）。若调用方或评测脚本把 `max_tokens` 写死为 `4096` 或 `8192`，模型会在输出工具入参中途被服务端截断（`finish_reason: "length"`），容易被误判为「模型无法生成大 JSON / `[INVALID_JSON_ARGS]`」。

- **调用方必做**：对接 `deepseek-v4-flash` 等混合推理模型时，**`max_tokens` 至少设为 `32768` 或不显式传该上限**，并在解析 `tool_calls[].function.arguments` 前**先判断 `finish_reason === "length"`**，将截断显式归类为 `OUTPUT_TRUNCATED_MAX_TOKENS` 而非协议错误。

#### 2) 可选进阶优化：Relay 编排层有状态草稿模式（降 Token、降时延、抗低上限网关）

即使放宽了 `max_tokens`，若在多轮修补中每轮都让模型重吐 400+ 行整页 `document` JSON，仍会带来显著的输出 Token 开销与延迟。推荐将完整页面文档留在 Relay 编排层会话内存（`currentDraft`）中，对外只暴露不含 `document` 参数的增量修补与交付工具：

| 维度 | 无状态整页透传（需 `max_tokens ≥ 32768`） | Relay 编排层有状态草稿模式（推荐优化） |
| :--- | :--- | :--- |
| **整页 `document` 存放位置** | 每轮由模型在工具入参里完整重吐 | 常驻 Relay 会话内存 `session.currentDraft` |
| **模型修补调用入参** | `page.dry-run({ document: <400行JSON>, patch })` | `mc_patch_draft({ patch })`（通常仅 3~15 行 RFC 6902 Patch） |
| **工具返回给模型的内容** | 整页大文档 + 全量回执（占用较多上下文） | 仅返回 `{ ok, summary, findings }`（以及按需 `page.scan` 摘要） |
| **最终交付动作** | 模型再次重吐整页 JSON 给保存接口 | 模型调 `mc_deliver_draft()`，零重吐保存并生成预览 |
| **工程收益** | 架构简单，但依赖高 `max_tokens` 预算且多轮耗时偏高 | 彻底消除重复吐页的 Token 与时延开销，兼容低上限网关 |

以下 Node / TypeScript 胶水代码可直接嵌入 Relay 编排层（假设 `invokeMc(op, input)` 封装了对 `node mc-tools/cli.mjs invoke <op>` 的标准信封调用）：

```ts
interface DraftSession {
  currentDraft?: Record<string, unknown>;
  intentSummary?: Record<string, unknown>;
}

// 1. 脚手架产出写回会话内存，只向模型返回精简元信息（不回灌 400 行整页 JSON）
async function mcScaffoldDraft(session: DraftSession, op: 'page.scaffold' | 'table.scaffold', input: Record<string, unknown>) {
  const res = await invokeMc(op, input);
  if (res.data?.document) {
    session.currentDraft = res.data.document;
    session.intentSummary = res.data.intentSummary;
  }
  return { status: res.status, pendingSlots: res.data?.pendingSlots ?? [], diagnostics: res.diagnostics };
}

// 2. 对模型暴露不含 document 参数的 mc_patch_draft({ patch })：后台注入 currentDraft 代调 page.dry-run
async function mcPatchDraft(session: DraftSession, patch: Array<Record<string, unknown>>, evaluation: { instant: string; timeZone: string }) {
  if (!session.currentDraft) throw new Error('No active draft; call page.scaffold or table.scaffold first');
  const res = await invokeMc('page.dry-run', {
    document: session.currentDraft,
    patch,
    expectedLayout: 'dashboard',
    evaluation,
    ...(session.intentSummary ? { intentCheck: session.intentSummary } : {}),
  });
  if (res.data?.patchApplied && res.data?.document) {
    session.currentDraft = res.data.document; // 修补后文档覆写回内存
  }
  return { ok: Boolean(res.data?.ok), summary: res.data?.summary, findings: res.data?.findings ?? [] };
}

// 3. 对模型暴露零入参的 mc_deliver_draft()：终检通过后直接零重吐保存预览
async function mcDeliverDraft(session: DraftSession, evaluation: { instant: string; timeZone: string }, savePage: (doc: Record<string, unknown>) => Promise<{ previewUrl: string }>) {
  if (!session.currentDraft) throw new Error('No active draft to deliver');
  const check = await invokeMc('page.dry-run', {
    document: session.currentDraft,
    expectedLayout: 'dashboard',
    evaluation,
    ...(session.intentSummary ? { intentCheck: session.intentSummary } : {}),
  });
  if (!check.data?.ok) return { delivered: false, summary: check.data?.summary, findings: check.data?.findings ?? [] };
  const saved = await savePage(session.currentDraft);
  return { delivered: true, previewUrl: saved.previewUrl };
}
```

> **提示**：模型需要查看局部字段或组件 ID 来编写 JSON Pointer 时，由 Relay 后台代调 `page.scan({ document: session.currentDraft, componentIds })` 只返回目标节点摘要，依然无需把整页 JSON 塞回对话。

---

## 5. 双端单条指令极简构建与交接指引

四项包已彻底移除 Python 及第三方 pip 依赖，**构建侧与部署侧唯一运行时要求均为 Node.js `≥ 22`**。

### 5.1 MC 出包侧：一条命令连打双包并完成回验

```sh
pnpm install --frozen-lockfile
pnpm relay:handoff --output ./artifacts/relay-handoff-3.0.0
```

该命令自动产出：
- `mc-relay-dashboard-1.0.0.tar.gz`（压缩后 **< 400 KB**，含 `.release.json` SHA-256 锁）
- `mc-relay-report-1.0.0.tar.gz`（压缩后 **< 400 KB**，含 `.release.json` SHA-256 锁）
- `RELAY-DASHBOARD-INTEGRATION-GUIDE.md`（同步自本文档 [relay-dashboard-skill-integration-guide.md](relay-dashboard-skill-integration-guide.md)，供 Relay 研发团队查阅接入架构、18 项算子与有状态草稿模式）
- `DASHBOARD-PROMPT-DICTIONARY.md`（同步自 [Dashboard 提示词词典](relay-dashboard-prompt-dictionary.md)，供业务与产品同学查阅自然语言标准词条）
- `HANDOFF-MANIFEST.json` 与零外部依赖安装器 `install.mjs`（出包时已在临时目录自动跑过完整安装 + `check-release` + `47/47` 与 `42/42` 自检）。

### 5.2 Relay 接收侧：一条命令验包、解压并打印签收回执

```sh
node install.mjs --dest /opt/mc-packs/3.0.0
```

安装完成后可直接冒烟调用：

```sh
PACK="/opt/mc-packs/3.0.0/dashboard"
node "$PACK/mc-tools/cli.mjs" check-release
node "$PACK/mc-tools/cli.mjs" describe
node "$PACK/mc-tools/cli.mjs" self-test

node "$PACK/mc-tools/cli.mjs" invoke table.scaffold <<'JSON'
{
  "format": "metriccanvas-mc-request/1",
  "requestId": "demo-scaffold-1",
  "input": {
    "kind": "multi-metric-paged-join",
    "pageId": "contract-overview-table",
    "title": "合同多指标联查明细表"
  }
}
JSON
```

### 5.3 无 Relay 环境下的本地三层端到端回归

在 Relay 联调环境就绪前，团队可直接在 MC 仓库使用纯 JS/TS 三层测试环验证全流程（详见 [tools/authoring-governance/relay-eval/README.md](../../tools/authoring-governance/relay-eval/README.md)）：

- **Layer 1（确定性算子离线自检与专项回放，0 模型）**：`pnpm relay:handoff` 自动执行全量 `check-release` / `self-test`，并可追加 `node tools/authoring-governance/relay-eval/diagnostic-links.mjs <dir>` 与 `node tools/authoring-governance/relay-eval/report-edit.mjs <dir>/report`
- **Layer 2（纯 TS Relay 评测引擎 A/B 对照）**：`pnpm relay:eval`（支持 `--mode scripted` 离线基线校验与 `--mode live` 接入真实模型对比双包质量、效率与 `pass^k`）
- **Layer 3（页面试验场正式渲染引擎 + Playwright 无头浏览器交互验收）**：`pnpm --filter playground exec playwright test tests/core/authoring-governed-e2e.browser.ts`
