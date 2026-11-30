# Relay Dashboard Skill 架构与接入使用说明（`--profile dashboard` / `3.0.0`）

> 适用对象：从零接入 `relay-dashboard`（报表 / IOC / 复杂明细表）Skill 的 Relay 架构、工程与 Prompt 开发团队。  
> 目标基线：Page Schema `6.143` · Tool Interface `3.0.0` · 构建命令 `tools/relay-reference/build.py --profile dashboard`。

---

## 1. 整体架构与职责边界

MetricCanvas 采用**单源核心 → 按 Profile 最小化四项分发**架构。Relay 侧与 MC 离线四项包之间严格解耦：**Relay 负责一切在线状态、授权、真实查数与大模型编排；MC 四项包完全离线、零网络副作用，负责知识路由、确定性脚手架生成、结构分析/换源、协议校验与跨节点预检**。

```mermaid
flowchart LR
    User["用户自然语言需求"] --> Relay["Relay 编排层 & Dashboard Skill"]
    subgraph Online["Relay 在线职责（有状态 / 有网络）"]
        Relay --> LLM["大模型决策与局部修改"]
        Relay --> Auth["用户身份与权限 / 会话 CAS"]
        Relay --> DQE["数据网关 / 真实 DQE 执行"]
        Relay --> Store["页面仓储 / 修订保存 / 预览"]
    end
    subgraph Offline["MC 四项包（零网络 / 确定性离线）"]
        CLI["mc-tools/cli.py<br/>标准信封 invoke"]
        Content["mc-content/ (~515 KB)<br/>封闭知识树 + 18 张组件卡 + 10 份 L1"]
        NodeOps["Node 同源引擎<br/>table.scaffold / validate / lint / scan / analyze / rebind / upgrade"]
        PyOps["Python 同源算子<br/>content.read / query.prepare / results.normalize.v2"]
        CLI --> Content
        CLI --> NodeOps
        CLI --> PyOps
    end
    Relay -- "stdin/stdout JSON<br/>metriccanvas-mc-request/1" --> CLI
    CLI -- "metriccanvas-mc-result/1<br/>ok / partial / error" --> Relay
```

### 为什么 Dashboard 与 Report 采用不同工具范式？

- **Report（报告）**：章节叙事高度模板化，适合 `page.compose.v2` / `page.edit.v2` 受控整页装配。
- **Dashboard（报表 / IOC）**：覆盖 18 类组件、多级筛选、地图下钻与 4 类复杂多源表格（`pagedJoin` / `records` / `pagedUnion` / `pinnedTop`），不再强追 O(N) 细粒度 `edit` 原语，而是转向：
  1. **三步业务决策路由 + L1 黄金基线**（常规概览/图表/地图/明细页）；
  2. **确定性脚手架 `table.scaffold`**（一键生成对齐 `dataSources` / `ordering` / `pagination` / `toolbar.search` / `iocHeader` 的 6.143 复杂表骨架，杜绝模型手写拼表出错）；
  3. **局部结构算子 `page.scan` / `page.analyze` / `page.rebind` / `page.parameters` / `page.upgrade`**（支撑已有报表迭代与安全换源）；
  4. **双层护栏 `page.validate` + `page.lint`**（精确分离「可修的页面静态跨节点错误」与「需部署侧确认的外部 DQE/数据网关运行前置」）。

---

## 2. 四项包目录结构与模块功能详解

执行 `python -B tools/relay-reference/build.py --profile dashboard --output <dir>` 后，生成严格四项封包（`mc-content/` ~515 KB，`mc-tools/` ~4.9 MB）：

```text
<dashboard-pack>/
├── mc-content.md                     # 给模型读的总入口路由卡（任务 -> 唯一 workflow -> 知识入口）
├── mc-content/                       # 精简治理知识库（~515 KB，零历史噪声、零 conformance 夹具）
│   ├── index.json                    # 机器可读全量 topic:key -> 相对路径索引
│   ├── mc-content.version.json       # 内容 SHA-256 清单
│   ├── catalog.json                  # 业务是非决策树（Q1/Q2/Q3）+ 10 份 L1 正反向触发索引
│   ├── schema.authoring.dashboard.json # 裁剪后无损报表 Schema（固定 layout:"dashboard"，18 类组件，零废弃字段）
│   ├── protocols/version-policy.json # 当前支持版本与默认 Schema 版本（6.143）
│   ├── workflows/                    # 【纯动词，4 份】严格禁止 JSON DSL 与具体字段名
│   │   ├── new-page.md               # 从零新建报表流程
│   │   ├── edit-data.md              # 已有页改数据源、多源拼表、筛选与参数流程
│   │   ├── edit-style.md             # 已有页改样式、格式、单位、多语言流程
│   │   └── debug.md                  # 校验报错与运行时搜索/排序/分页排障流程
│   ├── patterns/                     # 【拓扑骨架，9 份】不按业务域命名，仅写组合拓扑与选型边界
│   │   ├── overview-ioc.md           # IOC 概览页（iocHeader + compositeCard + metricCard + tabContainer）
│   │   ├── map-and-ranking.md        # 区域地图 + 独立筛选组 + 按钮 + 排行与分类明细
│   │   ├── line-gauge-summary.md     # 折线趋势 + 达成仪表盘 + 键值面板 + 字段文本
│   │   ├── charts-and-filters.md     # 双轴柱线图 + 饼图表格图例 + 布尔/区间筛选 + 条件显隐 + i18n
│   │   ├── period-comparison.md      # compute.ratio 比率计算 + 同比百分点 + 带符号/不分组格式
│   │   ├── detail-table.md           # 单源完整结果宽表（defaultSort + 表头筛选默认值 + 列条件显隐）
│   │   ├── multi-metric-table.md     # 多指标横向补列（pagedJoin 与 pagedJoin.records）
│   │   ├── multi-object-table.md     # 多对象纵向合并（pagedUnion）
│   │   └── pinned-summary-table.md   # 单明细源 + 独立汇总置顶行 + 搜索选择器
│   ├── components/                   # 【1:1 平铺，index.md + 18 张组件卡】每张 ≤ 4 KB，与 Schema 枚举严格双射
│   │   ├── index.md                  # 业务呈现意图 -> 唯一组件类型路由表
│   │   └── <componentType>.md        # barChart / button / categoryBreakdown / compositeCard / fieldText /
│   │                                 # filterGroup / gauge / iocHeader / keyValuePanel / lineChart /
│   │                                 # mapChart / metricCard / pieChart / rankingCard / rankingDetailCard /
│   │                                 # tabContainer / table / text
│   ├── specs/                        # 【横切原语封闭集，严格封顶 4 张】
│   │   ├── data-sources.md           # 5 种页面数据源选型矩阵与后端分页/排序/搜索边界
│   │   ├── filters-and-params.md     # 筛选器、页面参数与 query.filterBindings 规则
│   │   ├── formats-and-conditions.md # 规范数值格式闭集、visibleWhen 条件显隐与 6.143 多语言 i18n
│   │   └── interactions-and-export.md# 下钻导航、详情视图、Excel 导出与行展开互斥边界
│   └── examples/                     # 【10 份 6.143 纯净 L1 黄金示例，18/18 组件 100% 覆盖】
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
└── mc-tools/                         # 封闭离线运行时（Python 3.12+ & Node 22+）
    ├── cli.py                        # 唯一公开进程入口（Relay 仅调用此文件）
    ├── interface.json                # 机器可读全量 13 项算子输入/输出 JSON Schema 与错误闭集
    ├── release.json                  # 全量四项文件 SHA-256 与 releaseId 摘要锁
    ├── requirements.txt              # 精确锁定 Python 依赖清单
    └── examples/index.json           # 全部注册算子的离线请求样本
```

---

## 3. 13 项注册同源算子参考手册

Relay 统一通过 `python -B mc-tools/cli.py invoke <operation>` 调用，stdin 传标准请求信封，stdout 返回标准回执信封：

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
| **知识读取** | `content.read` | `{ topic, key? }` | 零截断直读 `mc-content/` 内任意知识卡、组件卡、L1 示例、`catalog` 或裁剪 Schema；`topic:"index"` 返回全量索引 |
| **复杂表脚手架** | **`table.scaffold`** | `{ kind, pageId, title, columns?, joinKey?, recordKey?, searchField?, defaultSortField?, pageSize? }` | 确定性生成 4 类规范 `6.143` 复杂表骨架（`multi-metric-paged-join` / `multi-metric-record-join` / `multi-object-paged-union` / `pinned-summary`），并自带校验结果与运行前置说明 |
| **双层质量门禁** | `page.validate` | `{ document, expectedLayout?: "dashboard", evaluation? }` | 同源 `6.143` 完整结构与语义校验，输出带精确 JSON Pointer 与 `relatedPaths`/`fixOptions` 的诊断 |
| | **`page.lint`** | `{ document }` | 复杂表格 + 跨节点静态语义预检：分离可修的 `data.warnings`（含 `relatedPaths` 与 `fixOptions`）与不可通过改 JSON 解决的 `data.runtimePreconditions`（如网关 `encodeSearch`、DQE 准确 `total_count`） |
| | `page.presentation` | `{ document, baseline?, presentationIntent?, evaluation? }` | 审计数值格式、单位与刻度冲突（不自动重写页面） |
| **数据与查询** | `query.prepare` | `{ spec, dataContext }` | 按数据上下文与取数单元生成合规 DQE `dsl_list`（`execution: not-run`） |
| | `results.normalize.v2` | `{ spec, dataContext, executions }` | 将 Relay 执行 DQE 返回的行数据归一化为结果字段契约与呈现建议 |
| **已有页分析与改造** | `page.project` | `{ document, evaluation? }` | 只读投影页面版本、可读性、能力下限与待升级项 |
| | `page.scan` | `{ document, componentIds? }` | 只读扫描页面数据源、字段消费、筛选器与参数（支持按组件 ID 限域读取） |
| | `page.analyze` | `{ documentJson, baseline, requirements?, dataRequests?, links?, resultRecords?, context? }` | 形成稳定用数分析报告与未闭环缺口 |
| | `page.rebind` | `{ documentJson, baseline, report, sourceId, resultRef, fieldMap, resultRecords, context }` | 原子化受控换源，自动校验共享消费者、行键与字段契约 |
| | `page.parameters` | `{ action: "extract"|"prepare"|"resolve", document, ... }` | 模板页面参数提取、筛选组装与实例化解析 |
| | `page.upgrade` | `{ document, target? }` | 将旧版本报表页面确定性升级到 `6.143`（含旧根级 `iocHeader` 等规范迁移） |

> 注：本 Profile 已裁掉 `page.compose.v2`/`edit.v2`（报告专属）以及旧版 v1 / 状态检查入口，防止模型混淆两套范式。

---

## 4. 推荐 Relay Agent 编排流程（4 类典型场景）

### 场景 A：新建复杂多源表格（最推荐，一次成形率最高）
1. **业务路由**：调 `content.read(topic:"root", key:"catalog")` 按 `decisionTree`（Q1 → Q2 → Q3）确认表型；若用户未说明「横向补列 vs 纵向合并」或「主键是否唯一 / 补列源是否支持全部筛选」，直接按 `askIfMissing` **先反问用户，不盲猜**。
2. **生成骨架**：调 `table.scaffold` 确定性产出 `6.143` 完整页面骨架（自动配好 `iocHeader`、`ordering`、`pagination.mode:"query"`、`canSelectPage`、`notApplicableFilters` 与 `toolbar.search`）。
3. **接数与定制**：按真实数据上下文替换对象名/字段名/查询绑定（必要时调 `content.read(topic:"specs", key:"data-sources")` 或 `components/table`）。
4. **双层验收**：依次调 `page.validate(expectedLayout:"dashboard")` 与 `page.lint`：
   - `errors` 或 `warnings` 非空 → 按 `relatedPaths` / `fixOptions` 修复至双零；
   - `runtimePreconditions` 非空 → **不要乱改 JSON 试图消除它**，直接作为部署/联调核对提示展示给用户或 Relay 联调层（例如提示确认网关已启用 `encodeSearch`）。

### 场景 B：新建常规概览 / 地图 / 图表 / 指标看板
1. 读 `mc-content.md` → `workflows/new-page.md` → `catalog.json` 命中唯一 L1 黄金示例（如 `golden-dashboard-ioc-overview`、`golden-dashboard-map-and-ranking`、`golden-dashboard-line-gauge-kv`）。
2. 按需点查 `components/index.md` 与涉及的 `<componentType>.md`（每卡 ≤ 4 KB，禁止整库塞入上下文）。
3. 复用 L1 结构与 `iocHeader`（首分区首组件），完成字段与查询映射，走 `page.validate` + `page.lint` + `page.presentation` 收口。

### 场景 C：已有报表的局部修改 / 换源 / 升级
1. 完整页面 JSON 保留在 Relay 程序内存，先调 `page.project`（判断是否需要 `page.upgrade`）与 `page.scan(componentIds:[...])` 只提取目标组件及受影响数据源契约。
2. 纯样式/格式/单位/多语言修改走 `workflows/edit-style.md` + `specs/formats-and-conditions.md`；换源走 `page.analyze` → Relay 真实查数 → `page.rebind`。
3. 改后走 `page.validate` + `page.lint` + `page.presentation`，再由 Relay 执行 CAS 保存。

### 场景 D：校验报错或运行时交互排障
1. 读 `workflows/debug.md`，同时收集 `page.validate` 错误与 `page.lint` 报告。
2. 优先按 `relatedPaths` 与 `fixOptions` 定位跨节点不对齐（如 `pagedJoin` 误配 `defaultSort`、补列成员开 `sortable`、`barChart` 双轴与 `order` 互斥、`categoryBreakdown.swatches` 缺少配对饼图、`rowExpansion` 与 `toolbar.export` 互斥等）。
3. 若静态零错误且 `runtimePreconditions` 命中，则转交数据网关 / DQE 侧核查。

---

## 5. 自助构建、封包与交付指引（如何自行打出 Dashboard 四项包）

### 5.1 前置环境与真源准备

- **运行环境**：Node.js `≥ 22`、`pnpm`、Python `≥ 3.12`（指向 `metriccanvas-authoring/tool/.venv/bin/python` 或已安装 `tools/relay-reference/runtime-requirements.txt` 锁定依赖的环境）。
- **首次全新检出仓库时**（若 `metriccanvas-authoring/contract-snapshot/` 尚未物化），先运行一次幂等物化：
  ```sh
  pnpm install --frozen-lockfile
  METRICCANVAS_PYTHON="/绝对路径/metriccanvas-authoring/tool/.venv/bin/python" pnpm authoring:materialize
  ```

### 5.2 导出密封的 `dashboard` 四项包

> 注意：`--output` 必须指向**尚不存在的新目录**（构建器拒绝覆盖已有目录，确保 `releaseId` 不可变）。

```sh
METRICCANVAS_PYTHON="/绝对路径/metriccanvas-authoring/tool/.venv/bin/python" \
  "$METRICCANVAS_PYTHON" tools/relay-reference/build.py \
    --profile dashboard \
    --release-version 1.0.0 \
    --interface-version 3.0.0 \
    --output /绝对路径/artifacts/relay-profile-dashboard
```

构建产物包含严格四项（预期体积：`mc-content/` ~515 KB、`mc-tools/` ~4.9 MB，含完整 Python + Node 离线闭包，零 conformance 夹具）：
- `mc-content/` + `mc-content.md`
- `mc-tools/` + `mc-tools.md`

### 5.3 出包验真与调用冒烟

```sh
PACK="/绝对路径/artifacts/relay-profile-dashboard"

# 1. 完整性与 SHA-256 校验（须返回 RELEASE_VERIFIED，退出码 0）
"$METRICCANVAS_PYTHON" -B "$PACK/mc-tools/cli.py" check-release

# 2. 查看本包精确注册的 13 项算子契约（Interface 3.0.0）
"$METRICCANVAS_PYTHON" -B "$PACK/mc-tools/cli.py" describe

# 3. 执行全部 13 项算子的固定离线自检向量（28/28 须全部 passed:true，退出码 0）
"$METRICCANVAS_PYTHON" -B "$PACK/mc-tools/cli.py" self-test

# 4. 冒烟调用 table.scaffold 生成多指标联查表骨架
"$METRICCANVAS_PYTHON" -B "$PACK/mc-tools/cli.py" invoke table.scaffold <<'JSON'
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

### 5.4 归档交付与目标环境安装

```sh
# 打包四项归档并记录 SHA-256
tar -czf /绝对路径/artifacts/mc-relay-dashboard-1.0.0.tar.gz -C "$PACK" mc-content mc-content.md mc-tools mc-tools.md
shasum -a 256 /绝对路径/artifacts/mc-relay-dashboard-1.0.0.tar.gz
```

Relay 侧部署时将归档解压至独立目录（保留四项同级目录结构），安装 `mc-tools/requirements.txt` 声明的精确 Python 依赖（与 Report 共用同一套依赖），再执行一次 `cli.py check-release` 与 `cli.py self-test` 即可完成接入验收。

### 5.5 无 Relay 环境下的本地三层端到端回归

在 Relay 联调环境就绪前，团队可直接在 MC 仓库使用本地三层测试环验证全流程（详见 [tools/authoring-e2e/README.md](../../tools/authoring-e2e/README.md)）：

- **Layer 1（确定性算子离线回放，0 模型）**：`python3 tools/authoring-e2e/layer1_replay.py`
- **Layer 2（Mini-Relay 三工具本地 Agent A/B 评测）**：`python3 tools/authoring-e2e/layer2_mini_relay.py`（内置 18 条口语用例 `ab_cases.json`，支持 `--driver openai` 接入任意兼容 API 做旧 34 MB 包 vs 新 515 KB 包的 A/B 指标对比）
- **Layer 3（Playground 正式渲染引擎 + Playwright 无头浏览器交互验收）**：`pnpm --filter playground exec playwright test tests/core/authoring-governed-e2e.browser.ts`
