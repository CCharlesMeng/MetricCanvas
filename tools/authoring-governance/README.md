# Authoring Governance：双 Profile 知识树、L1 示例治理与门禁

本目录是 [报告与报表双包拆分、知识入口重构及示例治理主计划](../../docs/plan/2026-11-30-authoring-profile-split-and-example-governance.md) 的单一真源治理目录，维护 `dashboard`（报表）与 `report`（报告）双套封闭知识树、1:1 组件契约卡、L1 黄金示例库、257 页正式页全量分层台账（`pages/temporary/` 已清零）、213 项注册能力矩阵与机器门禁。

## 核心门禁与不变量

- **门禁 A（1:1 组件卡精确双射）**：`dashboard/components/`（`index.md` + 18 张 `<componentType>.md`）与 `report/components/`（`index.md` + 15 张 `<componentType>.md`）必须与 `schema.authoring.{dashboard,report}.json` 的组件枚举 1:1 精确匹配，且每张卡 `≤ 4096` 字节、无流程步骤词或版本演进散文。
- **门禁 B（L1 黄金示例 100% 组件覆盖）**：`dashboard/examples/`（10 份，18/18 组件）与 `report/examples/`（2 份，15/15 组件）中每个枚举组件至少出现于 ≥ 1 份 L1 JSON，且全部通过 `schema.authoring.<profile>.json`、产品 `pnpm validate` 与 `lintPageTables` 零静态预警。
- **封闭防膨胀**：`workflows/`（纯动词，禁 DSL 与 JSON 块）+ `patterns/`（拓扑骨架）+ `components/`（1:1 跟随 Schema 组件枚举）+ `specs/`（封顶 4 张，报告裁剪为 2 张）。
- **门禁 C（可执行正反例片段与代码规则真源对账）**：`check-doc-snippets.ts`（已并入 `check-governance.mjs` 与 `pnpm authoring:governance:check` CI 门禁）自动解析 `specs/`、`components/`、`patterns/` 中的 `mc-valid:<slot>` 与 `mc-invalid:<slot>` JSON 片段，直接经由 `deriveProfileAuthoringSchema`、`parsePage` 与 `lintPageTables` 实跑验真，并核对 `packages/page/src/` 导出的 `FILTER_CONDITION_PART_RULES` 与 `FILTER_GROUP_FIXED_FORBIDDEN_KEYS` 规则矩阵无漂移；打包与投影导出时自动剥离测试标注。
- **门禁 D（Dashboard 零 `inline` 与零 `source.initial`）**：Dashboard Profile 创作态 Schema 裁剪数据源 `initial` 字段，所有 Dashboard L1 示例严禁 `inline` 与 `source.initial`。
- **213 项能力全量覆盖**：`capabilities/*.json`（7 个按业务域拆分的注册表文件）将全部注册能力显式归类为 `L1-*`、`LINTER_AND_CARD`、`SCHEMA_ONLY` 或 `LEGACY_COMPAT`，补齐五维 `verificationTarget` 权威归属，由 `scan-page-capabilities.ts` 自动扫描派生 L1/L2 页面实际覆盖能力，`UNCOVERED = 0`。

## 运行门禁与测试

```sh
pnpm authoring:governance:check
node --import tsx tools/authoring-governance/check-doc-snippets.ts
node --test tools/authoring-governance/check-governance.test.mjs tools/authoring-governance/check-pilot.test.mjs
```
