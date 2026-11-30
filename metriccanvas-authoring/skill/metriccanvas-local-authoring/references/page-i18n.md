# 页面多语言配置与存量国际化改造（6.143）

页面运行时保持双层架构：统一运行时承接通用 UI 壳文案与英文数值单位换算，页面 JSON 顶层可选 `i18n` 自包含目标语种译文，不在业务代码中维护运行时翻译字典。

跨页术语一致性通过两级术语源自动回灌到页面 JSON：
1. **Skill 内置通用词表**（`references/i18n-glossary.json`）：与渲染引擎内置通用词表同源导出，脚本自动加载，无需手写。
2. **业务项目术语表**（项目目录中的 `i18n-glossary.json` 或 `i18n/glossary.json`）：按目录向上自动发现，也可通过 `--glossary <file>` 显式指定；跨页高频术语优先沉淀至此。

## 一、存量页面国际化改造标准流程

对已有业务页面补齐英文（或其它目标语种）译文时，**禁止手工直接修改业务节点或手拼 `i18n` JSON**，全程使用同源脚本无损闭环：

1. **冻结原件基线**：
   ```sh
   node "<skill-dir>/scripts/snapshot-attempt.mjs" "<page-file>"
   ```
2. **（多页批量改造时可选）跨页高频术语挖掘**：
   ```sh
   node "<skill-dir>/scripts/i18n-page.mjs" mine --dir "<pages-dir>" --locale en-US --min-pages 2
   ```
   将跨页复用的业务术语统一审定后写入项目根目录 `i18n-glossary.json`（格式：`{ "locales": { "en-US": { "中文": "English" } } }`）。
3. **提取待译增量清单**（自动剔除机器键、内置词表、项目术语表与已有译文）：
   ```sh
   node "<skill-dir>/scripts/i18n-page.mjs" extract --page "<page-file>" --locale en-US --out "<pending.json>"
   ```
4. **仅翻译 `pending` 清单**：
   - 将增量译文写入 `{"原中文": "English"}` 临时翻译表（`translations.json`）。
   - `{0}`、`{1}` 动态槽位模板必须保留与源模板完全一致的占位符集合，可按英文语序调整位置。
   - 受控语义 HTML（`kind: "semanticHtml"`）必须保留原标签类型、受控类名和 `<data>` 数值字面量，禁止篡改或编造数值。
   - 引擎自动处理的单位（`个/家/户/条/人/次` 隐藏，`天→d`、`分钟→min`、`小时→h`、`核→cores`、`卡→cards`、百分点→`p`）无需加入译文。
5. **无损格式化回写**（自动升级 `schemaVersion` 到 `6.143`、写入顶层 `i18n`、清除过期键，并对非 `i18n` 业务区执行规范化哈希不变断言）：
   ```sh
   node "<skill-dir>/scripts/i18n-page.mjs" format --page "<page-file>" --locale en-US --translations "<translations.json>" --sync-glossary --prune-stale --write
   ```
   > 仅同步最新术语表变更（无新增待译项）时，直接运行 `--sync-glossary --prune-stale --write` 即可批量刷新整批页面。
6. **国际化专项校验与渲染物化验证**：
   ```sh
   node "<skill-dir>/scripts/i18n-page.mjs" check --page "<page-file>" --locale en-US --verify-render
   ```
7. **范围不变与完整页面验收**（锁死仅允许变更 `/schemaVersion` 与 `/i18n`）：
   ```sh
   node "<skill-dir>/scripts/finish-edit.mjs" --page "<page-file>" --baseline "<原件快照file>" --baseline-sha256 "<原件sha256>" --allow "/schemaVersion" --allow "/i18n"
   ```

## 二、新页面创作与迭代

新建或修改页面完成业务结构、查询和样式定稿后，按上述第 3–6 步执行 `extract` → 补译增量 → `format --sync-glossary --prune-stale --write` → `check --verify-render`，最后运行 `validate-page.mjs`。

## 三、约束与边界

- **只译展示，不改机器键**：`id`、`queryField`、`field`、筛选码值、路由目标和 DQE 查询体保持不变。
- **同名异义局部覆盖**：仅当同一页面内同一中文在不同业务位置需要不同译文时，才写入 `i18n.locales.<locale>.overrides`，键为稳定业务路径。
- **后端数据与币种**：DQE 查询行、权限组织树、后端候选值与指标定义由后端按 `locale` 返回；切换语种不自动换汇或改币种。
