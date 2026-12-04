# 功能与协议能力两级验收规范

本页按改动影响面实行**两级验收**，避免小幅演进被六方同步填表与全链路重跑阻塞。修改页面元数据前，先按 [页面元数据变更与 Schema 最小化](page-metadata-changes.md) 确认最小声明。

## 两级验收矩阵

| 验收级别 | 适用范围 | 必须同批完成 | 无需强制同批完成（按需独立演进） |
|---|---|---|---|
| **一级：常规功能 / 小幅协议演进（默认）** | 新增可选属性/枚举、局部取数或容错语义调整、校验收紧、常规缺陷修复、单组件行为增强 | 1. 引擎/协议实现与定向单测（Vitest）；<br>2. 更新 `PAGE-METADATA.md` 或 `docs/page-metadata/` 对应语义模块（有参数时同步 `docs/page-parameters.md`）；<br>3. **若引入新 Schema 能力（`6.146+` 新 `pageCapabilities` 条目）**：同批在 `tools/authoring-governance/capabilities/*.json` 显式登记、将真实用法补入对应 L1 黄金示例 `golden-*.json`（确属非 L1 例外时须填非空 `reason`），并在对应 Skill 治理卡（`tools/authoring-governance/{dashboard,report}/{components,specs}/*.md`）写出说明且声明 `governedDoc` + `docKeywords`；<br>4. 运行 `pnpm sync` 刷齐契约、`metriccanvas-local-authoring` 与公开 API 快照；<br>5. 跑通 `pnpm verify:fast`（内含 `pnpm governance:check` 机械卡口） | 无需为每个细粒度 capability 新增 `pages/capabilities/` 聚合分区、README 四段式指南、`apps/platform` 页面搭建工作台属性面板或本地浏览器试驾 |
| **二级：重大新能力 / 视觉与跨页交互** | 新增组件类型、重大布局/交互机制、复杂视觉样式调整、复现或修复渲染期缺陷、外部设计源还原 | 在一级基础上追加：<br>1. **视觉与交互验真**：使用 [verify-metriccanvas](../../.agents/skills/verify-metriccanvas/SKILL.md) 在页面试验场真实浏览器复核（或补齐对应 Playwright 回归）；<br>2. **组件注册闭合**：新增组件类型时同步补齐 `tools/authoring-governance/{dashboard,report}/components/<type>.md` 与 L1 黄金示例覆盖；<br>3. **推荐示例维护**：确需沉淀为创作参考的页面按 [示例维护约定](playground-example-maintenance.md) 补齐说明 | 平台页面搭建工作台的高阶可视化编辑器可按需独立拆单，不阻塞底层协议先行合入 |

## 关键边界

- **派生产物由工具生成**：契约、知识投影、独立校验器与公开 API 快照统一由 `pnpm sync` 生成，不在文档或 Skill 中手写第二份协议规则。
- **Skill 验收范围**：按 [仓库约定](../../AGENTS.md#skill-验收范围) 默认只验收 `metriccanvas-local-authoring`；包导出或诊断工具入口变更时追加 `pnpm skills:repair:check`。
- **过程证据只留本地**：验收截图、日志与机器报告写入 `.scratch/`，结论写入最终答复或 PR，遵守 [提交内容与文件体积](../../AGENTS.md#提交内容与文件体积必选)。
