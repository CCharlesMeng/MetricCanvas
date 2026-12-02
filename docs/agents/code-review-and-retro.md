# 合并前独立审查与五级反错固化闭环

本文是 MetricCanvas 合并前作者隔离独立审查、错误结构化固化与规则逆向瘦身的唯一真源规范，嵌入全生命周期工程治理（[治理总表](README.md)）。目标是让机械问题归机器、语义与结构问题归独立审查、反复出现的失误通过结构升级彻底消失，而不是不断往指令文档堆叠自然语言叮嘱。

## 1. 合并前独立审查流程与门禁分工

合并前质量把关采用**两阶段正交分工**：先由确定性机械门禁扫清底线缺陷，再由作者上下文隔离的双轴只读子代理抓设计偏差与结构简化机会。执行细则与可直接复用的 Prompt 模板统一维护在 [双轴独立审查 Skill](../../.agents/skills/dual-axis-review/SKILL.md)。

| 把关层 | 执行方式与入口 | 唯一负责拦截的问题 | 严禁重复承担 |
|---|---|---|---|
| **第一层：机械门禁** | `pnpm verify:fast`（依次执行 `pnpm lint`、`pnpm hygiene:check`、`pnpm architecture:check`、`pnpm docs:check`、`pnpm test:governance:check`），配合按改动范围执行的 `pnpm complexity:check`、`pnpm check`、`pnpm coverage:check`、`pnpm validate`、`pnpm adr:index:check`、`pnpm design:facts:check`、`pnpm authoring:contracts:check`、`pnpm skills:check`、`pnpm packages:check`、`pnpm compatibility:check` | 代码风格与基础静态问题、单文件体积与源码树过程件、0 循环/0 跨层/0 深路径依赖、术语漂移与断链、测试 `skip`/`only` 与断言弱化、圈复杂度与子树复杂度棘轮、类型与契约一致性 | 需求语义忠实度判断、架构结构简化、借口式注释识别 |
| **第二层：双轴独立审查** | 面向 `git diff <merge-base>...HEAD` 并行拉起两个新鲜上下文只读子代理（见 [双轴独立审查 Skill](../../.agents/skills/dual-axis-review/SKILL.md)） | **Spec 轴**：对照用户需求、Issue / ADR 与已确认最小 Schema 声明，查漏项、行为偏差、边界条件与未授权范围蔓延；**Code-Judo / Standards 轴**：查数据结构消分支机会、共享包特性泄漏、假重构（只搬家不减概念）、提交前 `deslop` 与借口式注释清扫 | 复述 Biome、`architecture:check`、`complexity:check`、`docs:check`、`hygiene:check` 或 `test:governance:check` 已 100% 守门的机械规则 |
| **高风险增强（按需）** | 仅对核心状态机、权限/展示资格、受控语义 HTML / Shadow DOM 安全边界、并发竞态或不可逆契约改动叠加 | **Doubt-Driven 反证**：仅传 `ARTIFACT + CONTRACT`（剥离作者推理与 `CLAIM`），最多 3 轮封顶；**Interrogate 运行实证**：高危指责须附可复现命令与真实输出，未运行验证一律标 `[static-only]` 降权 | 用无运行证据的静态猜测阻断合入，或对常规小改强行叠跑多轮 |

**执行顺序与例外边界**：

1. **先绿后审**：机械门禁全部通过后，再触发双轴独立审查；若审查后修改代码，须重跑受影响的机械门禁与测试回归。
2. **Focused-Fix 例外**：病因与边界完全明确的单包局部小修复（不改公开接口、不改页面元数据 Schema、不涉权限/安全/并发流转，或纯文档/样式微调）允许走单代理轻量自审，但仍须清扫冗余防御代码与废话注释，并在交付说明中注明例外依据。
3. **分轴裁决不掩盖**：汇总报告必须分别呈现 `Spec 轴` 与 `Code-Judo / Standards 轴` 的 `Blocking` / `Code-Judo` / `Nit` 结论，防止一轴通过掩盖另一轴失败。
4. **防审查死循环与减负收敛三条硬规则**：
   - **常规双轴审查严格 1 轮封顶**：执行 `dual-axis-review` 后修完真 `[Blocking]` 并跑绿受影响验证即止，禁止第 2/3 轮复审死循环或拉起新一轮审查子代理；
   - **合并前夕不执行跨文件 / `> 20` 行的 `[Code-Judo]` 结构美化大改**：仅落实真 `[Blocking]` 与微调级 `[Nit]`，禁止在合入前夕重写已测通的多文件测试套件；
   - **本地快检收敛**：本地以 `verify:fast` + 受影响定向 Vitest/Playwright + `test:governance:check` + `complexity:check` 为准，全量 Vitest 分片回归交由远端 PR CI 并行执行。

## 2. 五级反错结构化阶梯（Encode Lessons in Structure）

假设每一位后续协作者（包括新会话中的 Agent）都只看到它打开的局部文件、模仿最近样例并走能通过编译的最短路径。因此，凡发生**人工纠偏**，或**同类失误在提交历史、回滚记录、评审意见或缺陷排障中重复 ≥ 2 次**，禁止先往 `AGENTS.md` 堆砌自然语言提醒，必须严格按以下五级优先级从高到低固化：

| 优先级 | 固化层级 | 核心做法 | MetricCanvas 落地形态示例 |
|---|---|---|---|
| **Level 1（最高）** | **架构单真源消除** | 让错误用法在结构上根本无法表达：每份状态只保留单一所有者、每项能力只留一条受支持入口、以单真源派生取代手工同步清单、删除会被模仿的旧实现与死代码 | 页面协议契约从 `packages/page` 同源物化导出；跨层内部模块收口到显式入口并清除转发壳（见 [源码依赖门禁](architecture-ratchet.md)） |
| **Level 2** | **类型系统封死** | 利用编译期类型约束阻断非法状态与跨空间误传：判别联合、三层穷尽映射、只读契约、品牌类型（Branded Types，例如区分稳定页面字段 id 与 `queryField`） | `Record<Component['type'], ...>` 穷尽派发、`verbatimModuleSyntax` 与 `pnpm check` 编译期校验 |
| **Level 3** | **带修复指路的门禁脚本** | 编译期无法拦截时，将规则落入确定性检查脚本或 Biome 规则；**报错信息必须直接点名正确替代写法、文件、类型或命令**。存在历史存量时采用基线棘轮（只拦增量、存量只降不升） | `tools/scripts/check-repo-hygiene.mjs`、`tools/scripts/check-docs-consistency.mjs`、`tools/scripts/check-test-governance.mjs`、`tools/architecture/check.mjs`、`tools/scripts/audit-code-complexity.mjs` |
| **Level 4** | **公共接缝行为测试** | 在包公开入口接缝编写独立字面量断言与契约回归，守住外部可观察行为，不绑定私有内部实现、不 Mock 仓内自有模块 | 遵循 [测试治理规范](testing-governance.md) T1–T7 的各包单测与浏览器回归（`pnpm test`） |
| **Level 5（垫底）** | **评审文档与操作约定** | 仅用于前 4 级无法机械判定的纯判断类准则（如设计取舍、结构简化启发式、跨团队协作约定），写入 `docs/agents/` 或随仓 Skill | 本规范、[页面元数据变更与 Schema 最小化](page-metadata-changes.md) 与 [双轴独立审查 Skill](../../.agents/skills/dual-axis-review/SKILL.md) |

**落地动作要求**：

- 触发反错复盘时，每次收口须明确交代四项结论：**失误类别与重复证据**、**选定的固化层级（Level 1–5）**、**更高层级为何不可行**，以及**真错报红自证结果**。
- 例外豁免不得靠口头跳过：Level 3 门禁如确需极少数行级豁免，必须在违规位置就地声明具名原因标记并取得人工确认。

## 3. 新门禁强制真错报红自证（Red-First Gate Proof）

任何新增或收紧的 Level 3 门禁（仓库卫生、依赖边界、复杂度、活文档、测试治理、契约检查或 Biome 规则），**严禁只对当前干净仓库跑出退出码 0 就宣称生效**，合并前必须完成四步闭环自证：

1. **取真实历史样本或最小违规夹具**：优先从导致本次纠偏的真实历史错误（回滚 commit、失败 diff 或缺陷片段）提炼最小复现样本；无历史样本时，按目标失误形态构造最小违规夹具并写入对应检查单测（如 `tools/scripts/*.test.mjs` 或 `tools/architecture/ratchet.test.mjs`）。
2. **先跑红（Red）**：对违规样本实跑目标门禁函数或命令，验证其确定性失败（退出码非 0），且报错输出准确命中预期规则名、定位路径与**正确修复指路**。
3. **再跑绿（Green）**：按报错指路修正样本并验证退出码转为 0，同时在完整工作树运行该门禁确认存量零误报。
4. **本地与 CI 同命令闭环**：新门禁必须接入 `pnpm verify:fast` 或对应的 CI 任务（见 [代码复杂度规则](code-complexity.md) 与 [测试治理规范](testing-governance.md)），禁止新增只在文档提及却不进入自动执行的孤立脚本。

## 4. 规则逆向瘦身（Rule Pruning）

指令文档与系统上下文的注意力预算有限。约束每向上升维一级，自然语言叮嘱就应相应退场，防止 `AGENTS.md` 与 `docs/agents/` 只增不减导致高价值判断规则被噪音淹没：

1. **机械接管即同批删减**：每当某条规范被架构重构（Level 1）、类型系统（Level 2）、门禁脚本或 Biome（Level 3）100% 接管且本地与 CI 全链路生效时，**必须在同一变更批次**删除或压缩 `AGENTS.md` 及 `docs/agents/` 中冗余的自然语言说明，仅保留命令入口或单行路由指针。
2. **旧错法消亡即清场**：当旧接口、过渡兼容壳或历史文件形态被彻底清理、后继者已无法再犯该错误时，同步移除对应的防御性文字警示。
3. **文档失灵强制升维**：若某条约束已经写在 `AGENTS.md` 或 `docs/agents/` 中却仍再次被违背，说明纯文字提醒已失效；不得靠加粗、感叹号或重复抄写补救，而须按第二节阶梯将其升级至 Level 1–4，并在升级落地后瘦身原文档条目。
4. **唯一归属零双写**：遵守 [活文档与代码一致性规范](03-docs-and-onboarding.md)，每条治理规则只在其唯一归属文档维护，`AGENTS.md` 仅作摘要路由与阶段硬红线，绝不跨文档复制正文。
