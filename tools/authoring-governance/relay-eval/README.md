# Dashboard 离线评测

从仓库根执行 `pnpm relay:eval --replay <report.json>`。增加 `--gate` 后，必测失败返回 1，证据缺口返回 2，通过返回 0。查看历史记录默认不设门禁。空集、未知版本、会话复用、缺试次都不能放行。该结果只供本地审阅。

| 输入 | 记录映射和边界 |
|---|---|
| Relay 的 live-report.json | 每包按 cases 逐次复判。passRate 仍为合法文档数除以全部尝试的百分比。evaluation.schema 只计实检，task 只计可判定，passAt1 计全部发起。无页面记交付失败。runtime 需带 status 和 evidence。历史数据不会补造运行证据 |
| Platform v2 | 取 cases[].runs[] 或单次 cases、repeat、status、dimensionChecks、工具调用和耗时。保留原 eddScorecard。只有汇总的评分卡无法还原尝试 |
| Mini-Relay A/B | 每臂各自读取 details。finalPassed 只记模板验证，repairRounds 不增加试次 |
| scripted-report.json | 每个 probe 是基础检查，缺业务证据。scripted 模式不选择 IOC 五题 |

在 Relay 报告根部可附 plan 记录 batchId、source、model、caseIds、repeats、contextHash 和 softRequired。实际 releaseId 取包记录，每条 case 携带独立 conversationId、trial。重评更换 graderVersion，保留原始输入，禁止把同一批不同判定合计。0–2 软评记录评分者、维度和证据，工业级还需基础、探针及三次独立尝试。脚本与实际模型分开。

`tools/authoring-governance/relay-eval/ab-cases.json` 存放 Relay 四件套评测共享的控制矩阵（`dashboardControls`、`reportEditControls`、`diagnosticControls`、`dataErrorRepairControls` 等），供 `candidate.mjs`、`report-edit.mjs`、`diagnostic-links.mjs` 与 Vitest 契约回归统一消费，负例由独立评分器验收。

## 实包与多轮

仅针对本机可信构建运行。按顺序传入两个 handoff 输出目录与对应安装根、新建证据目录，可选最后一项为冻结的五题数组（每项含 caseHash 与 seed，分别为题目对象和原页 JSON.stringify 后的 SHA-256）。

```sh
node --import tsx tools/authoring-governance/relay-eval/candidate.mjs \
  "$BEFORE_PACK" "$BEFORE_INSTALLED" "$AFTER_PACK" "$AFTER_INSTALLED" "$NEW_OUTPUT"
```

candidate.json 保存双档 SHA、实际 releaseId、运行时、目录和文档入口、旧消费者交叉读、每题页路径及摘要、首错、缺次和建议。每个形态由 check-release 验证，扩展目录检查仅针对 Dashboard。两臂各执行一次脚本控制，计划三次只用于暴露稳定性缺口。calibration 为合成正反例，独立于结果。gradeFacts 对照同口径、同时间点的逐视图事实，缺事实保留未测。特殊能力由 probe 校准，实际路由需单独回执。

机会点连续场景使用固定角色、万元、华东与其他两档区域选项，按业务键解决同赢率并列。它只测临时筛选、查询分页与排序。Playground 入口为 authoring-governed-e2e.browser.ts 的 IOC-04，用相同生成器与模拟 DQE。原页中的区域树、动态候选、保存和真实导出不在此场景中。单轮用 replayGoal，整段用 runGoals，用户纠错不增加独立试次。

runPackModel 由已授权宿主注入 DeepSeek 对话传输及审计，默认离线。先读安装包两份手册，模型自主请求允许的工具，仅编辑任务传入创作基线。保留版本、实际读取摘要和调用结果，禁止上传未获授权的语境、公司页面或证据。外部响应仍须用同一判据重评。禁止将回传包当作可执行安装包。

## 回传与本地复核

```sh
pnpm exec tsx tools/authoring-governance/relay-eval/feedback-cli.ts "$INPUT" "$LOCAL_LEDGER"
```

INPUT 接受单个手工录入 JSON 或一个批次目录。LOCAL_LEDGER 选择独立的本机私有目录，存放已脱敏回执。导入失败返回 2，源文件留在原处，不写入有效台账。成功只打印同来源、同组合的本地分析草稿。使用 [mc-session-triage](../../../.agents/skills/mc-session-triage/SKILL.md) 复核。回传前人工脱敏，自动拒绝部分常见泄密模式，无法替代人工检查。

```json
{
  "format":"dashboard-manual/1", "batchId":"demo", "taskId":"goal-1",
  "messages":["只看华东","金额至少 500 万"],
  "goal":"保留区域并增加金额下限", "expected":"仅华东", "actual":"范围扩大",
  "outcome":"modified", "reason":"恢复区域", "change":"correction",
  "events":[{"turnId":"2","kind":"context-omitted","proof":"hint","expected":"华东","actual":"无区域"}]
}
```

历史材料可只给 format 和 batchId，缺项进入待补证。轮次从 1 编号。change 区分 correction、preference、addition、changed-goal。outcome 记录 direct、modified、rejected、abandoned、unknown。每个 events 条目承载一项观察，可连同 evidence 写入脱敏依据。未提供运行证据时禁止据此宣称命中。仅修错经人工确认后，可调用 `regression.ts` 的 `regressionDraft`，指定两份独立获准的本地脱敏页面、原因与复核人，由内置纯 TS JSON Pointer 差分脱敏生成草案，不执行回传指令。

标准目录要求 manifest.json 含 format 为 dashboard-feedback/1、batchId、source（relay、manual 或 synthetic）、redacted 为 true、可选 combinationId、supersedes 和 files。files 为相对文件名到 UTF-8 文件 SHA-256 小写十六进制的映射。只接受下列四个 JSONL 文件和 evidence/ 下单层字母、数字、连字符或下划线命名的 .txt 或 .json 摘要，拒绝链接和额外文件。附件通过 attachment 相对路径引用。每批归一化后最多 1 MB。记录字段使用字符串，未填写的可选字段省略。

| 文件 | 键与约定 |
|---|---|
| tasks.jsonl | taskId、userId 代号、goal、expected、actual、outcome、reason、change、可选 issueId 和固定题 caseId |
| runs.jsonl | runId、taskId、sessionId、trial、实际 releaseId、hit、crossVersion、status、可选 retryOf、技能和框架版本 |
| turns.jsonl | runId、turnId、可选 eventId、parentTurnId、message、reason、修订和状态摘要。按时间顺序传入 |
| checks.jsonl | runId、turnId 或最终节点、checkId、graderVersion、kind、status、expected、actual、proof、evidence、tag、可选 issueId。只追加新检查或新评分版本 |

kind 采用 missing-key、tool-replay、render-mismatch、workflow-misdirected、context-omitted、definition-conflict、dependency-error、false-pass 表示已观察的区别。正常结果用 success，改口用 changed-goal。proof 为 boundary 或 replay 且有实际差异及依据时才建议负责流程。hint 和 unknown 保留待核实。tag 沿用 12 项 Failure Taxonomy 标准失败标签。恢复原操作前需确认首错和当前有效要求。有效样本数仅供核对，正式灰度决策另行评审。

## 从原始产物复算

用 `--replay` 读取 format 为 dashboard-outputs/1 的本地 JSON，根部放 plan 与 attempts。每条记录保留 trial、raw（scoreCaseOutput 的原始入参，含冻结题目、页面、协议验证和效率记录）、可选 runtime 与 ratings。它重新计算静态业务断言，沿用原协议验证与交互记录。若更换协议验证器，请重跑实包流程。多次重复须在 raw 中提供不同的 conversationId，禁止按对话轮号补齐。直接读取历史 live-report 时仅能重评原有检查。所有输出都写新文件，保留之前的判定。

### 创作期编辑与诊断专项

在仓库根目录，将同一次交付的两份包分别解压到 `$root/dashboard` 和 `$root/report`。先用改前版本留存基线，再用改后版本执行相同命令。任一断言失败时脚本非零退出，JSON 中列出各项结果。

```sh
node tools/authoring-governance/relay-eval/report-edit.mjs "$root/report"
node tools/authoring-governance/relay-eval/diagnostic-links.mjs "$root"
```

输入取自 `tools/authoring-governance/relay-eval/ab-cases.json`。这些用例直接调用包内 CLI，覆盖 Report 换型、工具栏、批处理及双布局诊断归属。模型选型和线上接入需另行验证。
