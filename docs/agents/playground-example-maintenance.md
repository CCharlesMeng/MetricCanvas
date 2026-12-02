# Playground 示例维护

页面试验场的页面文件由 `pages/` 目录自动发现（`/pages/<id>`），文件名与页面 `id` 一致且全树唯一；新增示例默认显式声明 `layout: "dashboard"`，仅验收 Report 专属能力时使用 `report`。

## 四层资产分级与防误删保护

| 层级 | 目录与定位 | 维护与保护规则 |
|---|---|---|
| **L0 临时沙盒** | `.scratch/`（已忽略） | 单需求临时调试用，**禁止提交入仓** |
| **L1 黄金示例** | `tools/authoring-governance/{dashboard,report}/examples/` | 单一真源，支撑 AI 创作 Skill、组件覆盖率与 `$governed` 入口；`check-governance.mjs` 强制防删保护 |
| **L2 能力示例页** | `pages/capabilities/<域>/` | 优先向同域既有页面追加分区，避免“一属性一新文件”；**无需手工维护 `pages-inventory.json`**，增删合并不再因清单漂移阻断 CI |
| **L3 真实业务案例** | `pages/business/**`（`ioc/`、`ioc-archive/`、`report/`） | **受保护核心资产**：`check-governance.mjs` 按目录及 `protected: true` 强制拦截误删；未获用户逐文件明确确认严禁删除 |

## 推荐示例最小规范（仅适用于纳入推荐索引的页面）

普通能力调试页无需补齐四段式模板。仅当页面需要进入 `metriccanvas-local-authoring` 任务指南索引时，在同目录 `README.md` 对应章节加 `<!-- example-guide: task=<id>; page=<page-id>; components=<ids> -->`，并给出四项简明说明：

1. **复用用途**：解决什么任务及适用条件；
2. **参考对象**：关联页面与关键组件/字段/筛选稳定 id；
3. **移植边界**：需替换的字段与输入、不可照搬的合成数据；
4. **可观察预期与环境**：访问入口、操作步骤、预期变化与数据性质。

## 结构与体积约定

- 完整 JSON 是单一运行真源，单文件受 1 MB 上限约束；历史未标记页面不因普通版本升级批量重写。
- 共享组件或协议文档更新后，跑 `pnpm sync` 自动刷新 Skill 投影与校验器；不手改 `metriccanvas-authoring/skill/` 生成产物。
