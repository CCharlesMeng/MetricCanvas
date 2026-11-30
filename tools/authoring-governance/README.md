# Authoring Governance Phase 0 试点：多源复杂表格治理与门禁

本目录是 [报告与报表双包拆分、知识入口重构及示例治理主计划](../../docs/plan/2026-11-30-authoring-profile-split-and-example-governance.md) 的 Phase 0 落地试点，聚焦 `pages/capabilities/table/` 中最易出错的 18 个多源复杂表格示例，验证“封闭集合 + 动静分离 + 机器能力覆盖矩阵 + 三步自然语言路由”的可运行闭环。

## 目录结构

```text
tools/authoring-governance/
├── README.md                                        本说明
├── check-pilot.mjs                                  机器门禁脚本（双校验 + 边界检查 + 覆盖矩阵 + 索引核对）
├── check-pilot.test.mjs                             正反例单测
├── routing-eval.json                                12 条口语化用户诉求路由评测集
└── dashboard/
    ├── catalog.json                                 业务决策树 + 正反向 L1 索引 + 原 18 页 L2 台账
    ├── workflows/
    │   └── edit-data.md                             纯动词流程（禁止 DSL 字段与 JSON 块）
    ├── patterns/
    │   ├── multi-metric-table.md                    多指标横向拼表（pagedJoin / records）
    │   ├── multi-object-table.md                    多对象纵向合并表（pagedUnion）
    │   └── pinned-summary-table.md                  多槽置顶汇总与跨槽搜索表
    ├── specs/
    │   └── data-sources.md                          封闭集 1/4：数据源选型边界
    └── examples/                                    4 份 6.142 纯净规范态 L1 黄金示例
        ├── golden-multi-metric-paged-join.json
        ├── golden-multi-metric-record-join.json
        ├── golden-multi-object-paged-union.json
        └── golden-multi-slot-pinned-table.json
```

## 运行门禁与测试

```sh
node tools/authoring-governance/check-pilot.mjs
node --test tools/authoring-governance/check-pilot.test.mjs
```
