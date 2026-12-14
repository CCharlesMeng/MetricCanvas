# Dashboard 评测反馈适配器

把公司原始评分和 Relay 执行轨迹放到同一目录，在内网用 Node.js 22 或以上版本运行。无需安装包管理器、连接模型或访问 MC 仓库。脚本负责核对记录、提取可见证据和分发已复核的建议。两份 Skill 由具备文件访问能力的 Agent 使用。

| 工作 | 入口 | 产物 |
|---|---|---|
| 在内网复核根因 | [mc-relay-triage](skills/mc-relay-triage/SKILL.md) | 每项问题的依据、分流建议、待核事项 |
| 改进 MC | [mc-feedback-improve](skills/mc-feedback-improve/SKILL.md) | 复现用例、修改位置、改前改后结果、内网复验步骤 |
| Relay 自行建设第三份 Skill | [建设说明](relay/BUILD.md) | 输入约定、职责划分、验收场景和回执样例 |

## 先试一次

解压后在本目录运行。输出目录必须是新路径，其父目录须存在。

```sh
node adapter.mjs examples demo-output
```

打开 demo-output/index.json。run-1 有查数报错和截断，待补证，两侧队列均空。run-2 的虚构复核记录提供两份对照，区域条件丢失进入 relay.json，指标错绑进入 mc.json。样例只演示分发，未提供真实包或证明修复。

## 用自己的导出

每次请求一个目录。原始文件使用 UTF-8 JSON，单文件不超过 64 MB。单次输入可直接指向 case-01。批次输入指向 inbox，里面每个子目录采用相同约定。在 Windows PowerShell 也可执行下面的命令。

```text
inbox/
  case-01/
    score.json       公司评分原始导出，含 scores 和七项判定条件明细
    trace.json       含 trace_id、session_id、observations 的单次请求
    selection.json   多条评分时指定 {"scoreId":"选中的评分ID"}
    page.json        可选，预览的原始字节文件
    review.json      可选，分流 Skill 按验证结果填写的复核记录
```

```sh
node adapter.mjs inbox review-01
```

按 trace_id 核对目标请求，核验配置、评分项、得分及工具序号。带 page.json 时要求能匹配预览工具返回的 SHA-256；仅用于核对原件，不重跑页面或推断评测读取的修订。没有摘要时可先省略页面，另行在内网复核。重复请求与同一评分组合、输入错配、版本不兼容时退出 2。先校验整批，再写新目录。命令成功只代表处理完毕。

### 如何让 Agent 接着做

可以直接指定本目录下的 SKILL.md，或把 skills 下的两个子目录分别放到目标 Agent 支持的 Skill 目录，保留其中的 scripts。无需安装第三份。内网只需要分流 Skill 和原件；MC 开发侧需要第二份 Skill、获准的交接件及能复现的最小材料。

> 使用 mc-relay-triage 复核 inbox。按用户目标与实际版本检查原评分、轨迹、页面修订和对照证据。创建输入副本并在其中生成 review.json，重新运行分流。把无法定位的问题、最小补证动作和分给两侧的建议分别列出。不要修改产品或发送工单。

> 使用 mc-feedback-improve 处理这份 mc.json。先核验交接与同版复现，补最小反例和正确对照，在授权仓库实施修复并复验。未取得原件时只给待复现方案。保留问题编号和未测范围。

### 如何理解结果

- index.json 按运行汇总。多目录按名称排序。单组结果直接在根目录。needsReview 表示存在待核线索、复核缺口或评分不一致，不能用它判断发布。unresolvedCriteria 统计尚未关联处置项的失败判据，owners.pending 仅统计已写入 checks 但证据不足的条目。
- triage.md 列出双方需要核对的工具序号和补证动作。补证分工不计入整改任务。audit.json 保留代号、评分状态、工具线索、未决项和处置建议。检查编号对应 observation 的 idx，不等于会话轮次。相同 sessionAlias 可辅助串联多次请求，实际任务归并由分流 Skill 复核。
- mc.json、relay.json、external.json 按问题分开，一个请求可以同时进入多组。空 items 不代表成功。session.json 兼容已有 M2 人工反馈导入，只承载原判和故障线索，处理归属请看三个独立文件。
- 第一次只有原始导出时先生成复核入口。请让分流 Skill 依据实际材料填 [复核记录](examples/mixed/review.json)，在输入副本中保存为 review.json。key 沿用 review.template.json，换评分、轨迹或预览原件后重新生成。禁止复制示例结论充当证据。不同版本、不同来源或互相冲突的观察不能拼成一条实验。
- 审核条件见 [分流规则](skills/mc-relay-triage/SKILL.md)。脚本检查版本代号、工具序号、两个不同引用和对照关系，不能独立认证引用内容。单次报错、同一得分和模型自述均不足以归责。未做对照时给出待核事项。
- 原始导出只在获准环境读取。脚本不附原始提示、预览全文和用户 ID。复核摘要会进入输出，代号与散列仍具有关联性，自动检查无法替代人工脱敏。对外只提供获准的最小材料。整个流程不自动发单、修改 MC 产品或部署。
