# Authoring Governance：双 Profile 知识树、L1 示例治理与门禁

本目录是 [报告与报表双包拆分、知识入口重构及示例治理主计划](../../docs/plan/2026-11-30-authoring-profile-split-and-example-governance.md) 的单一真源治理目录，维护 `dashboard`（报表）与 `report`（报告）双套封闭知识树、1:1 组件契约卡、L1 黄金示例库、257 页正式页全量分层台账（`pages/temporary/` 已清零）、213 项注册能力矩阵与机器门禁。

封包时 `profile-protocols.ts` 从各包的工具错误码和 invariants 生成 `protocols/error-catalog.json`，以 `errors[code]` 查询关联操作、规则和可用提示。规则全文按 invariantIds 查同目录 invariants.json。组件文档保留最小示例和 Schema 入口，完整属性表按 schemas/components/<type> 读取。组件必填项由 Schema 分片生成到 `protocols/component-preconditions.md`，部署前置条件随表格 lint 规则维护。两者均通过 `content.read` 按无扩展名的 key 读取。

## 核心门禁与不变量

- **门禁 A（1:1 组件卡精确双射）**：`dashboard/components/`（`index.md` + 13 张 `<componentType>.md`）与 `report/components/`（`index.md` + 12 张 `<componentType>.md`）必须与 `schema.authoring.{dashboard,report}.json` 的组件枚举 1:1 精确匹配，且每张卡 `≤ 4096` 字节、无流程步骤词或版本演进散文。
- **门禁 B（L1 黄金示例 100% 组件覆盖）**：`dashboard/examples/`（14 份，13/13 组件）与 `report/examples/`（3 份，12/12 组件）中每个枚举组件至少出现于 ≥ 1 份 L1 JSON，且全部通过 `schema.authoring.<profile>.json`、产品 `pnpm validate` 与 `lintPageTables` 零静态预警。
- **封闭防膨胀**：`workflows/`（纯动词，禁 DSL 与 JSON 块）+ `patterns/`（拓扑骨架）+ `components/`（1:1 跟随 Schema 组件枚举）+ `specs/`（封顶 4 张，报告裁剪为 2 张）。
- **能力全量覆盖与 `6.146+` 单向棘轮**：`capabilities/*.json`（7 个按业务域拆分的注册表文件）将全部注册能力显式归类为 `L1-*`、`LINTER_AND_CARD`、`SCHEMA_ONLY` 或 `LEGACY_COMPAT`，由 `scan-page-capabilities.ts` 自动扫描派生 L1/L2 页面实际覆盖能力。自 `6.146`（`NEW_CAPABILITY_RATCHET_MINOR = 146`）起，所有新引入的协议能力强制满足三项硬卡口：① 显式登记（禁止静默 `implicitSchemaOnly`）；② 在 L1 黄金示例 JSON 中实际命中（或声明非 L1 例外及 ≥8 字 `reason`）；③ 声明 `governedDoc`（或 `componentCard`）及非空 `docKeywords` 并实测命中对应 Skill 治理卡/规范正文。

## 运行门禁与测试

```sh
pnpm verify governance   # 已接入 pnpm verify:fast 与 CI authoring job
```
