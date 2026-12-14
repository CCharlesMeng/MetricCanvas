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

## 实包与多轮

仅针对本机可信构建运行。按顺序传入两个 handoff 输出目录与对应安装根、新建证据目录，可选最后一项为冻结的五题数组（每项含 caseHash 与 seed，分别为题目对象和原页 JSON.stringify 后的 SHA-256）。

```sh
node --import tsx tools/authoring-governance/relay-eval/candidate.mjs \
  "$BEFORE_PACK" "$BEFORE_INSTALLED" "$AFTER_PACK" "$AFTER_INSTALLED" "$NEW_OUTPUT"
```

candidate.json 保存双档 SHA、实际 releaseId、运行时、目录和文档入口、旧消费者交叉读、每题页路径及摘要、首错、缺次和建议。每个形态由 check-release 验证，扩展目录检查仅针对 Dashboard。两臂各执行一次脚本控制，计划三次只用于暴露稳定性缺口。calibration 为合成正反例，独立于结果。gradeFacts 对照同口径、同时间点的逐视图事实，缺事实保留未测。特殊能力由 probe 校准，实际路由需单独回执。

机会点连续场景使用固定角色、万元、华东与其他两档区域选项，按业务键解决同赢率并列。它只测临时筛选、查询分页与排序。Playground 入口为 authoring-governed-e2e.browser.ts 的 IOC-04，用相同生成器与模拟 DQE。原页中的区域树、动态候选、保存和真实导出不在此场景中。单轮用 replayGoal，整段用 runGoals，用户纠错不增加独立试次。

runPackModel 由已授权宿主注入 DeepSeek 对话传输及审计，默认离线。先读安装包两份手册，模型自主请求允许的工具，仅编辑任务传入创作基线。保留版本、实际读取摘要和调用结果，禁止上传未获授权的语境、公司页面或证据。外部响应仍须用同一判据重评。禁止将回传包当作可执行安装包。
