# Dashboard 离线评测

从仓库根执行 `pnpm relay:eval --replay <report.json>`。增加 `--gate` 后，必测失败返回 1，证据缺口返回 2，通过返回 0。查看历史记录默认不设门禁。空集、未知版本、会话复用、缺试次都不能放行。该结果只供本地审阅。

| 输入 | 记录映射和边界 |
|---|---|
| Relay 的 live-report.json | 每包按 cases 逐次复判。passRate 仍为合法文档数除以全部尝试的百分比。evaluation.schema 只计实检，task 只计可判定，passAt1 计全部发起。无页面记交付失败。runtime 需带 status 和 evidence。历史数据不会补造运行证据 |
| Platform v2 | 取 cases[].runs[] 或单次 cases、repeat、status、dimensionChecks、工具调用和耗时。保留原 eddScorecard。只有汇总的评分卡无法还原尝试 |
| Mini-Relay A/B | 每臂各自读取 details。finalPassed 只记模板验证，repairRounds 不增加试次 |
| scripted-report.json | 每个 probe 是基础检查，缺业务证据。scripted 模式不选择 IOC 五题 |

在 Relay 报告根部可附 plan 记录 batchId、source、model、caseIds、repeats、contextHash 和 softRequired。实际 releaseId 取包记录，每条 case 携带独立 conversationId、trial。重评更换 graderVersion，保留原始输入，禁止把同一批不同判定合计。0–2 软评记录评分者、维度和证据，工业级还需基础、探针及三次独立尝试。脚本与实际模型分开。

`tools/authoring-e2e/ab_cases.json` 的 dashboardControls 是两条链路共享的补充用例。将该字段与原 edd-smoke.cases.json 合并到本地文件后可通过 Platform 的 --cases-file 冻结同一输入。两个 Python runner 只执行各自的 cases，负例由独立评分器验收。原有 `pnpm edd:eval` 只有显式 --update-baseline 且成功、完整、同模型和同试次时才更新已有档。
