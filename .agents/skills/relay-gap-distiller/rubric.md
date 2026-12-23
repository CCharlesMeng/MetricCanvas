# 7 题诊断卡口径与归因判决树

## 一、归因层（`primaryLayer` / `secondaryLayer`）判决树

按以下顺序逐层排除，命中即停，不要把上游断裂归咎给下游表象：

1. **先排噪声 → `model_or_noise`**
   - DQE/网关超时、外部权限故障、用户中途改需求、口径本身未定义、历史旧包已知问题且新包已修、或明确可复现的极低概率基座模型偶发幻觉。
2. **证据不够直接标缺口 → `insufficient_evidence`**
   - 既看不出预期/实际差异，又没有思考过程或工具轨迹，无法定位第一跳。此时把 `confidence` 设为 `low`，在 `missingProof` 写明最小补证项。
3. **再看协议与引擎上限 → `engine_protocol`**
   - `q3_engineCeiling.verdict` 为 `unsupported` 或 `awkward_workaround`（手写标准 Page JSON 也实现不了，或必须绕极复杂弯路）；
   - 或生成的 Page JSON 合法、DQE 数据正确，但渲染、布局、宽窄屏、交互联动、重开取数表现与预期不符。
4. **再看宿主编排边界 → `relay_orchestration`**
   - Relay 宿主漏传多轮创作基线/历史筛选/业务上下文、未暴露必要工具、截断了关键上下文、或摘要通道/完整产物通道错配、轮次或 Token 预算异常打断。
5. **再看四件套信息架构（知识可达性）→ `four_pack_routing`**
   - `mc-content/` 里其实已有清晰规则或 L1 示例，但模型没搜到、通过 `mc-content.md` 路由跳偏了、文档拆分太散导致漏读关键约束、或上下文过重淹没了关键段。
6. **再看四件套工具链与反馈闭环 → `four_pack_tools`**
   - `mc-tools`（`validate` / `lint` / `dry-run` / `edit` / `scaffold` 等）对明显错页“假通过”（漏检）；
   - 工具报错信息模糊或误导，导致模型修 1–2 轮越修越偏；
   - 工具自身 bug 改坏了非目标区；
   - 缺少高层结构化工具/脚手架，迫使模型手写冗长易错的底层 JSON。
7. **最后看 Skill 与知识内容质量 → `skill_content`**
   - 模型准确读到了对应卡片/规范，但文档本身没写清、缺关键反例、不同卡片规则互相打架，或业务工作流指引（歧义澄清、规划、局部编辑边界、组件选型）存在盲区。

> 当同一问题由两层共同造成（例如：Skill 未强强调 + `page.lint` 漏检），`primaryLayer` 填**投入产出比最高或最直接的第一断裂层**，`secondaryLayer` 填第二层（无则填 `none`）。

---

## 二、合法枚举闭集（严格遵守，供 `validate` 机检）

- **`q1_scenario.profile`**：`dashboard` | `report` | `unknown`
- **`q1_scenario.mode`**：`create` | `edit` | `query_analysis` | `multi_turn` | `unknown`
- **`q3_engineCeiling.verdict`**：
  - `supported`：当前引擎/协议手写完全能实现
  - `awkward_workaround`：能勉强拼出来，但配置极其繁琐反人类（提示协议/抽象层可下沉优化）
  - `unsupported`：当前引擎/协议根本不支持该能力
  - `unknown`：仅凭日志无法判断
- **`q4_knowledgeTrace.verdict`**：
  - `not_consulted`：压根没查相关文档/组件卡
  - `wrong_or_partial_read`：查了，但命中了错的卡或漏看关键段
  - `read_but_ignored`：准确读到了对应文档/示例，但仍未遵守
  - `missing_or_truncated`：知识库里未覆盖，或被截断/宿主未注入
  - `unknown`：日志未记录阅读轨迹
- **`q5_thinkingPivot.failureMechanism`**：
  - `unknown_capability`：不知道引擎/组件有此能力，用低阶方案硬拼
  - `misread_rule`：看错或曲解了文档规则
  - `rule_conflict`：在两条冲突指令/旧习惯之间选错
  - `misled_by_tool_error`：被工具模糊报错带偏方向
  - `guessed_without_check`：未查数/未查卡/未澄清直接盲猜
  - `lost_context`：多轮中忘记上文约束、口径或基线配置
  - `workaround_fallback`：明知协议不支持或工具受限，被迫降级妥协
  - `unknown`：日志无思考过程或无法判定
- **`q6_toolAndGuardrail.verdict`**：
  - `false_pass`：校验/Lint 放行了有缺陷产物
  - `unhelpful_error_loop`：工具报错太糊或引发无效修复死循环
  - `tool_corrupted_or_dropped`：工具执行损坏或丢失内容
  - `tool_not_called`：本该调工具但模型没调（或宿主未暴露）
  - `tool_worked_as_expected`：工具表现正常，问题不在工具
  - `unknown`：日志未体现工具交互
- **`q7_attributionAndRisk.primaryLayer`**：
  `engine_protocol` | `skill_content` | `four_pack_routing` | `four_pack_tools` | `relay_orchestration` | `model_or_noise` | `insufficient_evidence`
- **`q7_attributionAndRisk.secondaryLayer`**：
  同上，外加 `none`
- **`q7_attributionAndRisk.failureTag`**（对齐 MetricCanvas 12 标签闭集 + `other`）：
  - `discovery_miss`：应召回的指标、维度或知识未召回
  - `missed_clarification`：存在歧义/缺核心范围却未澄清直接盲查
  - `over_clarification`：需求已明确却无故阻塞追问
  - `dqe_semantic_drift`：DQE 与业务口径、时间窗或筛选条件不等价
  - `number_hallucination`：正文数值、涨跌幅、排名与真实行不一致或编造派生比率
  - `component_mismatch`：组件/图表选型与数据特征或量级不匹配
  - `schema_or_assembly_error`：页面 Schema 非法或装配检查不通过
  - `edit_scope_leak`：局部修改改动了非目标区域，或纯配置修改触发多余取数
  - `context_drift`：长链路多轮丢失全局口径、时间、组织或已确认约束
  - `tool_loop_or_budget`：工具死循环、重复无效调用或异常超预算
  - `render_or_reopen_defect`：宽窄屏溢出/截断，或保存后重开未正常取数渲染
  - `security_boundary_breach`：越权、自报身份/确认或泄露敏感原文
  - `other`：不属上述 12 类的结构性/能力缺口
- **`q7_attributionAndRisk.redlineRisk`**：
  `none` | `wrong_number` | `edit_out_of_bounds` | `auth_or_leak`
- **`q7_attributionAndRisk.confidence`**：
  `high`（有直接边界差异或清晰思考/工具证据）| `medium`（有间接线索但缺一环证据）| `low`（线索不足待补证）

---

## 三、好卡 vs 坏卡对比

### 坏卡（严禁）
- `gapSummary`: `"页面效果不太好，不太符合用户预期"`（空泛不可验证）
- `quoteOrLogic`: 粘贴了 80 行完整 CoT 原文（冗余爆字数）
- `primaryLayer`: `"skill_content"`，但 `q4_knowledgeTrace.verdict` 为 `unknown` 且 `confidence` 写了 `high`（没证据却硬猜高置信度）

### 好卡（推荐）
- `gapSummary`: `"币种切换配成了下拉框而非强制分段按钮「￥ | $」"`（精准定位单点）
- `quoteOrLogic`: `"思考称用 dimension 下拉最稳妥，未查阅 filter-currency 或提示词词典中 display:tabs 强制约束"`（直指转折点）
- `primaryLayer`: `"four_pack_routing"`，`secondaryLayer`: `"four_pack_tools"`，`confidence`: `"high"`（既指出没路由到规则，也指出 lint 漏检）
