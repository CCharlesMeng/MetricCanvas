# 伙伴健康度业务页面

页面由 JSON 自动发现，本目录维护从历史临时目录收口还原的伙伴健康度变体页面；主业务页面 `partner-health` 因既有回归与资产清单仍直接引用仓库根目录路径，继续保留于 [`pages/partner-health.json`](../../../../partner-health.json)。

## 伙伴健康度组织并集与缺项（DQE 仿真预览）

- 入口：`/pages/partner-health-union-null-probe`（[页面文档](partner-health-union-null-probe.json)）
- 说明：保留组织键并集、缺项得分归零与零总数兼容的业务排查版本。本地可在页面试验场配合 DQE 仿真（`pnpm dev:dqe`）访问 `/pages/partner-health-union-null-probe?state=zeroTotal` 验证；其配套夹具真源位于 `apps/playground/fixtures/organization-union/partner-health-union-null-probe.json`。

## 伙伴健康度（不查询声音闭环率得分排查版）

- 入口：`/pages/partner-health-without-voice-score`（[页面文档](partner-health-without-voice-score.json)）
- 说明：保留去除声音闭环率得分查询后的业务排查版本，用于对照验证其余查询页面数据源与总分计算行为；真实业务结果需接入实际数据网关与 DQE 服务。
