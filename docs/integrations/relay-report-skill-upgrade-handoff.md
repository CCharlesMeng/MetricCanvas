# Relay Report Skill 升级交接指南（`2.0.0` 全量包 → `3.0.0` `--profile report` 专包）

> 适用对象：维护存量 `relay-report`（报告）Skill 及 Relay 侧 `mc-content` / `mc-tools` 适配层的研发团队。  
> 目标基线：Page Schema `6.143` · Tool Interface `3.0.0` · 构建命令 `tools/relay-reference/build.py --profile report`。

---

## 1. 升级收益与核心变更总览

旧版 Relay 接入消费的是全量 `--profile all` 四项包（约 34 MB `mc-content/`，混装了 14 MB conformance 测试夹具、9.6 MB 未裁剪手册、IOC/地图/多源联表等报表专属文档以及历史兼容字段）。升级至 `--profile report` 专包后：

| 对比维度 | 存量接入（`--profile all` / `2.0.0`） | 升级后（`--profile report` / `3.0.0`） | Relay 侧是否需改代码 |
| :--- | :--- | :--- | :--- |
| **四项物理布局** | `mc-content/`、`mc-content.md`、`mc-tools/`、`mc-tools.md` | **完全保持四项不变** | 否 |
| **进程固定入口** | `python -B mc-tools/cli.py <cmd>` | **完全不变**（`check-release` / `describe` / `self-test` / `invoke <op>`） | 否 |
| **请求/回执信封** | `metriccanvas-mc-request/1` → `metriccanvas-mc-result/1`（退出码 `0/2/3`） | **完全不变** | 否 |
| **运行环境要求** | Python ≥ 3.12 + Node ≥ 22 + 锁定依赖（`requirements.txt`） | **完全不变**（纯离线禁网） | 否 |
| **`mc-content/` 体量** | ~34 MB（14 个 topic，混装报告与报表/IOC） | **~356 KB（-98.9%）**，仅保留报告所需 7 个 topic | **是**（更新 Skill 提示词与 `content.read` topic/key） |
| **`mc-tools/` 体量** | 含 14 MB `contract-snapshot/conformance` | **~5.3 MB**（最小运行资源闭包，零 conformance 夹具） | 否（全量替换四项即可） |
| **页面 Schema 真源** | `schema.json`（含 140+ 历史废弃字段与 IOC 组件） | `schema.authoring.report.json`（固定 `layout:"report"`、15 类组件、零废弃字段） | 建议同步给模型/校验参考 |
| **注册算子数量** | 19 项（含 v1 兼容入口与 3 个状态检查） | **14 项核心同源算子**（新增 `page.lint`，裁剪 6 个旧入口） | **是**（确认已切到 v2 入口，移除已裁剪算子调用） |

---

## 2. 破坏性变更清单（接口 `2.0.0` → `3.0.0`）

### 2.1 已裁剪的 6 个旧算子及替代方案

在新 `--profile report` 发行包中，调用以下 6 个已裁剪算子会直接返回退出码 `2` 与错误码 `PRODUCT_OPERATION_UNKNOWN`：

| 已裁剪旧算子 | 裁剪原因 | 升级替代方案 |
| :--- | :--- | :--- |
| `results.normalize`（v1） | 已被带呈现建议与覆盖证据的 v2 取代，避免模型误调 | 统一改调 **`results.normalize.v2`** |
| `page.compose`（v1） | 已被支持多槽对比与呈现后检的 v2 取代 | 统一改调 **`page.compose.v2`** |
| `page.edit`（v1） | 已被支持受控多槽与精准操作诊断的 v2 取代 | 统一改调 **`page.edit.v2`** |
| `results.check` | 属于 Relay 侧会话与执行状态防呆检查，非页面协议算子 | 由 Relay 自身会话状态机 / CAS 校验承接 |
| `work.check` | 同上（工作副本版本与在途状态防呆） | 由 Relay 自身工作副本与版本锁承接 |
| `receipt.check` | 同上（保存回执一致性检查） | 由 Relay 自身保存回执校验承接 |

> 若线上仍需过渡期兼容老消费方，MC 侧原 `--profile all`（`Interface 2.0.0`）构建入口保持不变；新旧批次按整批四项原子切换或回退，禁止混装。

### 2.2 `content.read` 极简直读模式与新 Topic 映射

旧版 `content.read` 依赖 `mc-content/scripts/mc_resources.py` 分块检索 14 个 topic；新版 `--profile report` 内置极简直读分支，直接按 `mc-content/index.json` 精准返回整份精简卡片（每张 ≤ 4 KB，无截断、`truncated: false`），并保留原输入/输出信封与路径穿越防护。

**旧 Topic → 新 Topic 迁移对照表**：

| 旧版 `content.read`（`2.0.0`） | 新版 `--profile report`（`3.0.0`） | 说明 |
| :--- | :--- | :--- |
| `topic:"index", key:"knowledge"` | `topic:"index", key:"knowledge"`（**保持兼容**） | 返回完整 `mc-content/index.json` 目录树；也可传 `key:"components"` 等只查单 topic 索引 |
| `guide` / `scenario` / `layout` | `topic:"workflows"`（`new-report` / `edit-report`）<br>`topic:"patterns"`（`business-report` / `comparison-ranking-report`） | **动静彻底分离**：`workflows/` 只写纯操作步骤（无 DSL），`patterns/` 只写章节拓扑骨架 |
| `component` / `reference/components/*` | `topic:"components", key:"index"` → 再点查 `key:"<componentType>"` | **1:1 平铺 15 张组件卡**（与 `schema.authoring.report.json` 严格双射）：`aiSummary`、`barChart`、`button`、`categoryBreakdown`、`fieldText`、`gauge`、`keyValuePanel`、`lineChart`、`metricCard`、`pieChart`、`rankingCard`、`rankingDetailCard`、`reportHeader`、`table`、`text` |
| `knowledge` / `reference`（横切机制） | `topic:"specs"`（仅 2 张封闭卡：`data-sources`、`formats-and-conditions`） | 剔除报表专属筛选与交互文档 |
| `example`（原 285 页混杂样例） | `topic:"examples"`（2 份 `6.143` 黄金 L1 示例，**15/15 组件全覆盖**）<br>`golden-report-business-overview`、`golden-report-comparison-ranking` | 附 `topic:"root", key:"catalog"` 提供业务决策树与正反向选型索引 |
| `product`（全量 `schema.json`） | `topic:"root", key:"schema.authoring.report"` | 裁剪掉 IOC / 地图 / `pagedJoin` / `pagedUnion` 与废弃字段的无损报告 Schema |
| `protocol:version-policy` | `topic:"protocols", key:"version-policy"` | 当前支持版本与默认版本 `6.143` |
| `runtime:operation.<op>` / `error:CODE` | **不再放在 `mc-content/`**，由程序直读 `mc-tools/interface.json` 与回执 `diagnostics` | 避免文档与机器契约双份维护；诊断直接消费回执中的 `code`/`path`/`relatedPaths`/`fixOptions` |

**新 `content.read` 错误码闭集**：`CONTENT_TOPIC_NOT_FOUND`、`CONTENT_KEY_NOT_FOUND`、`CONTENT_PATH_INVALID`、`QUERY_ARGUMENTS_INVALID`。

---

## 3. 保留与新增的 14 项核心同源算子全览

| 分组 | 算子名称 | 运行实现 | 职责与变更说明 |
| :--- | :--- | :--- | :--- |
| **知识直读** | `content.read` | Python（极简直读） | 按 `topic` + `key` 零截断读取 `mc-content/` 知识卡、L1 示例、`catalog` 与裁剪 Schema |
| **数据与查询** | `query.prepare` | Python | 依据 `PageBuildSpec` 与 `dataContext` 确定性生成 DQE 查询候选（`execution: not-run`） |
| | `results.normalize.v2` | Python | 将 Relay 实际执行 DQE 返回的原始行归一化为结果字段契约、内嵌初始行与呈现建议 |
| **报告装配与编辑** | `page.compose.v2` | Python + Node 后检 | 从归一化 `resultRecords` 确定性装配完整报告文档，并自动执行 `page.presentation` 后检 |
| | `page.edit.v2` | Python + Node 后检 | 对工作副本执行受控增量编辑操作，并自动执行 `page.presentation` 后检 |
| **只读分析与换源** | `page.project` | Node | 投影页面版本、能力下限、组件与用数覆盖状态 |
| | `page.scan` | Node | 扫描页面数据源、字段消费位置、筛选与参数（支持 `componentIds` 局部范围） |
| | `page.analyze` | Node | 对照业务需求与执行结果生成稳定用数报告与缺口清单 |
| | `page.rebind` | Node | 原子化受控换源，校验共享消费者与字段契约 |
| | `page.parameters` | Node | 页面参数 `extract` / `prepare` / `resolve`（不执行 DQE） |
| **校验、呈现与预检** | `page.presentation` | Node | 审计数值/单位/刻度呈现冲突（如 `PRESENTATION_TOKENS_SCALE_CONFLICT`） |
| | `page.validate` | Node | 同源 `6.143` 结构与语义校验（支持 `expectedLayout: "report"` 与 `evaluation` 时间上下文） |
| | `page.upgrade` | Node | 旧版页面确定性升级至目标 `schemaVersion` |
| **新增静态预检** | **`page.lint`** | **Node（新增）** | 跨节点语义预检（如 `aiSummary` 关联源/章节缺失、双轴图表缺 `unit`、饼图表格图例缺字段、柱图双轴与 `order` 互斥），返回结构化 `warnings`（含 `relatedPaths` 与 `fixOptions`）与 `runtimePreconditions` |

---

## 4. 升级后的标准报告创作调用链

```mermaid
sequenceDiagram
    participant U as 用户 / Report Skill
    participant R as Relay 编排层
    participant MC as mc-tools/cli.py (report)
    participant DQE as DQE 数据网关

    U->>R: 提出报告分析需求
    R->>MC: invoke content.read (workflows/new-report, patterns, catalog)
    MC-->>R: 返回精简流程与报告范式
    R->>MC: invoke query.prepare (spec + dataContext)
    MC-->>R: 返回 DQE 查询候选 (dsl_list)
    R->>DQE: 携用户授权执行真实 DQE 查询
    DQE-->>R: 返回原始行数据 + totalCount
    R->>MC: invoke results.normalize.v2 (spec + dataContext + executions)
    MC-->>R: 返回标准结果字段契约与 resultRecords
    R->>MC: invoke page.compose.v2 (或 page.edit.v2)
    MC-->>R: 返回候选报告页面（已含 page.presentation 后检）
    R->>MC: invoke page.validate (expectedLayout:"report") + invoke page.lint
    MC-->>R: 校验 0 错 + 跨节点静态预警 0 条（若有预警则按 relatedPaths/fixOptions 修复）
    R-->>U: 保存修订并交付报告页面
```

### 新增 `page.lint` 调用示例

```sh
python -B /path/to/mc-tools/cli.py invoke page.lint <<'JSON'
{
  "format": "metriccanvas-mc-request/1",
  "requestId": "report-lint-1",
  "input": {
    "document": { "...完整报告页面文档..." }
  }
}
JSON
```

- 返回 `status: "ok"` 且 `data.warnings: []`：静态跨节点检查通过。
- 返回 `status: "partial"` 且 `data.warnings` 非空：按 `diagnostics[].relatedPaths` 与 `fixOptions` 做最小修复后复验。
- 返回 `status: "error"`（退出码 `2`）：入参非对象（`INVALID_REQUEST`）。

---

## 5. 自助构建与封包指引（如何自行打出 Report 四项包）

无论在 MC 本地仓库还是 CI 流水线，均可按以下 4 步一键产出独立、可复现的 `report` 四项包（`mc-content/`、`mc-content.md`、`mc-tools/`、`mc-tools.md`）：

### 5.1 前置环境与真源准备

- **运行环境**：Node.js `≥ 22`、`pnpm`、Python `≥ 3.12`（使用 `metriccanvas-authoring/tool/.venv/bin/python` 或已安装 `tools/relay-reference/runtime-requirements.txt` 锁定依赖的环境）。
- **全新检出仓库首次构建前**（若 `metriccanvas-authoring/contract-snapshot/` 尚未物化），先执行一次幂等物化：
  ```sh
  pnpm install --frozen-lockfile
  METRICCANVAS_PYTHON="/绝对路径/metriccanvas-authoring/tool/.venv/bin/python" pnpm authoring:materialize
  ```

### 5.2 导出密封的 `report` 四项包

> 注意：`--output` 必须指向**尚不存在的新目录**（构建器拒绝覆盖已有目录，以保证 `releaseId` 不可变）。

```sh
METRICCANVAS_PYTHON="/绝对路径/metriccanvas-authoring/tool/.venv/bin/python" \
  "$METRICCANVAS_PYTHON" tools/relay-reference/build.py \
    --profile report \
    --release-version 1.0.0 \
    --interface-version 3.0.0 \
    --output /绝对路径/artifacts/relay-profile-report
```

- 构建器会依次完成：预打包同源 Node 引擎（`authoring-page-program.mjs`）、派生裁剪版 `schema.authoring.report.json`、抽取最小 Python 依赖闭包与运行时资源、裁剪 6 个旧算子、写入 `mc-tools/interface.json` 与全文件 SHA-256 摘要锁 `mc-tools/release.json`，并自动完成一次封包验真。
- 输出 JSON 中包含唯一 `releaseId`；相同源码与版本下双次构建得到完全一致的 `releaseId`。

### 5.3 出包前离线验真（四项必须全通过）

```sh
PACK="/绝对路径/artifacts/relay-profile-report"

# 1. 核对四项文件集合、禁符号链接与全量 SHA-256（须返回 RELEASE_VERIFIED，退出码 0）
"$METRICCANVAS_PYTHON" -B "$PACK/mc-tools/cli.py" check-release

# 2. 核对注册算子清单（须精确为 14 项，Interface 3.0.0）
"$METRICCANVAS_PYTHON" -B "$PACK/mc-tools/cli.py" describe

# 3. 执行全部 14 项算子的固定离线自检向量（29/29 须全部 passed:true，退出码 0）
"$METRICCANVAS_PYTHON" -B "$PACK/mc-tools/cli.py" self-test
```

### 5.4 打包归档交付给 Relay（可选）

可将已验证目录直接打包为 `.tar.gz` 或 `.zip` 随 `releaseId` 一并交付；Relay 侧解压至独立新目录后，**再次运行 `cli.py check-release` 与 `cli.py self-test`** 即可确认运输无篡改、目标运行环境就绪：

```sh
tar -czf /绝对路径/artifacts/mc-relay-report-1.0.0.tar.gz -C "$PACK" mc-content mc-content.md mc-tools mc-tools.md
shasum -a 256 /绝对路径/artifacts/mc-relay-report-1.0.0.tar.gz
```

---

## 6. Relay 侧迁移检查清单（Checklist）

1. **构建与产包（MC 构建侧）**：按第 5 节产出并记录 `releaseId` 与归档 SHA-256。
2. **安装与离线验包（Relay 部署侧）**：
   - 将旧版四项（`mc-content/`、`mc-content.md`、`mc-tools/`、`mc-tools.md`）整批原子替换为新候选四项（`mc-tools/requirements.txt` 依赖版本不变）。
   - 在目标机器执行 `check-release`、`describe`、`self-test` 均须退出码 `0`。
3. **Relay 适配层改动点**：
   - [ ] 确认调用方已全部使用 `results.normalize.v2`、`page.compose.v2`、`page.edit.v2`，不再调用 v1 算子。
   - [ ] 移除对 `results.check`、`work.check`、`receipt.check` 的 CLI 调用（由 Relay 原生会话状态机承接）。
   - [ ] 在 `page.validate` 之后（或同步）接入 `page.lint`，将 `warnings` 中的 `relatedPaths` 与 `fixOptions` 透传给修复循环。
   - [ ] 升级 `relay-report` Skill 的系统提示词入口：首读 `mc-content.md` → `workflows/new-report.md` 或 `workflows/edit-report.md` → 按需直读 `components/index.md` / `components/<type>.md` 与 `examples/*.json`，删除对旧 `knowledge`/`reference`/`runtime:operation.*` topic 的硬编码引用。
4. **本地无 Relay 预回归**：
   - 使用仓内 [tools/authoring-e2e/layer1_replay.py](../../tools/authoring-e2e/layer1_replay.py) 可在 5 秒内完成 `report` 全链离线回放；使用 [tools/authoring-e2e/layer2_mini_relay.py](../../tools/authoring-e2e/layer2_mini_relay.py) 可接入目标模型 API 实测旧包 vs 新包 A/B 效果。
