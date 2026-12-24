# 真源与派生链

| 内容 | 权威维护源 | 派生/消费位置 | 更新方式 |
|---|---|---|---|
| Java 数据集语义元数据接口 | 根仓 `service/dataset-detail-java.yaml` | `contracts/metriccanvas/data-context/rest-services-dataset-detail.yaml` | 原文更新后运行 `pnpm authoring:materialize` |
| 页面协议、能力、校验与组件目录 | 根仓 `packages/page/src/` 与对应合法/非法夹具 | 根仓 `contracts/metriccanvas/` | `pnpm authoring:materialize` |
| 产品参考语义、示例索引 | 根仓 `docs/page-metadata/` 与 `tools/scripts/page-reference.ts` | `contracts/metriccanvas/page/reference/` 与本地 Skill 参考 | 同一导出器；不得手改生成物 |
| 创作输入与平台发布契约 | `metriccanvas-authoring/contracts/authored/` | `metriccanvas-authoring/contracts/exported/` 与 `apps/platform` / `tools/authoring-governance` | 修改真源后运行 `pnpm authoring:materialize` |
| 独立本地创作 Skill | `skill/metriccanvas-local-authoring/SKILL.md`、作者维护的 `references/*.md`、`scripts/snapshot-attempt.mjs` | 整目录独立安装；`.agents/skills/metriccanvas-local-authoring` 为仓内发现入口 | 只在作者文件维护流程；安装后链接必须在目录内闭合 |
| 本地创作知识与校验器 | 产品页面参考；`tools/scripts/local-authoring/local-authoring-projection.ts`、`local-authoring-validator.ts` | 本地 Skill 的 `references/page-metadata/`、`references/knowledge.json`、`scripts/cli.mjs` 与第三方许可证 | `pnpm authoring:materialize` 生成；校验器仅依赖 Node.js 22+ |
| 成型页面范式与 PC Report 章节组合参考 | `tools/scripts/local-authoring/local-authoring-patterns.ts` 与 `tools/authoring-governance/report/report-composition.md` | 本地 Skill `references/page-patterns/` | `pnpm authoring:materialize` 单向投影 |
| 地图地名与治理知识分片 | 产品 `page/map-regions.json`、`tools/authoring-governance/{dashboard,report}` 与 `schema-slicer.ts` | 本地 Skill `references/map-regions.json`、`references/governed/` | `pnpm authoring:materialize` 单向投影 |

修改真源后的检查顺序：

```sh
pnpm authoring:materialize
pnpm verify authoring-contracts
pnpm verify skills
```

本地 Skill 的完整维护流程见 [仓库维护入口](../docs/agents/local-authoring-skill-maintenance.md)；Relay 纯 JS 四件套构建与校验见 [治理目录](../tools/authoring-governance/README.md)。
