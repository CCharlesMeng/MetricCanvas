# 修改页面

编辑前读[精确编辑与操作回执](../references/editing.md)；操作闭集与字段来自本轮完整工具 Schema；按[阶段化参考索引](../references/stage-index.json)加载对应阶段参考。MC 提供基线、依赖和回执事实，以下步骤由 Skill 决定。

1. **Stage 0（上下文与目标基线冻结）**：明确目标页与组件，同名歧义先澄清。用本轮 `context_ref` 调 `read_page_context` 读取当前 `pageId`、`ref`、`workVersion` 和目标配置，补齐本次操作所需依赖。截图或摘要不替代完整基线。
2. **短路分流（Stage 1–3 按需进入）**：
   - **纯配置修改**（样式、标题、列宽、格式、重排）：严格走短路路径 `Stage 0 → Stage 5 → Stage 6 → Stage 7`，直接形成受控操作，不调用 `discover_data_context` 或 `query_data`（取数次数为 `0`）。
   - **新增取数或改口径**：必须先执行 Stage 1–2（[数据分析](data-analysis.md)）——先调 `discover_data_context` 获取本轮真实 `dataContextVersion`（即使计划已确认也严禁猜测 `"v1"` 直接调 `query_data`），再调 `query_data` 取得新 `resultRef`，复用仍有效的结果；多章重组或归因增补先在 Stage 3 冻结章节安排与证据映射。已有章节适合时直接新增内容；仅用户要求或现有章节都不适合才新增章节。
3. **Stage 5（局部受控编辑）**：跨分区移动、删除章节、替换内容或增量加图按 MC 的逐操作校验与 `dependsOn` 约束形成可执行计划。用户明确指定严格标题时必须逐字一致。**新增查询结果组件必须使用 `add_result_component`**：`sectionId` 指向页面已有合适分区，`resultRef` 传入新查询结果引用，`block.source` 必须写该 `resultRef` 对应的新 `dataSourceId`（不可与页面已有数据源重名，否则触发 `DATA_SOURCE_CONFLICT`），`block.fields` 使用该 `resultRef` 返回的字段名或字段 ID；**禁止**在 `add_section.blocks` 中引用尚未注册的新结果源。保留未要求修改的身份项、日期/筛选顺序、高级配置（含既有 `props.echartsOption`）及业务正文；未取得正文先补读。提交 `edit_page(context_ref, page_id, request, expected_version)`，逐项检查 `applied`/`failed`/`skipped`、新 `workVersion` 和 `saveStatus`；独立成功项继续，`partial` 说明未完成项。
4. **Stage 6（程序级质检复核与定向修复）**：以程序通道质检回执为准（纯配置修改重点核对非目标路径零变更与 `Schema`；涉及数据或正文变更并核对 `inspect_assembly`、正文数值事实与组件/量级规则）。可修复错误按精确路径重读最新 `workVersion` 并用 `edit_page` 定向修复，**最多 2 轮**，**严禁重跑 `query_data` 或改调 `compose_page`**；超限降级为 `partial` 或显式缺口交付。收到 `WORK_VERSION_CONFLICT` / 竞争、权限、旧基线或未知保存时**立即停止且不自动改换 `expected_version` 重放写入**，交程序核对原提交。
5. **Stage 7（保存回执与精确预览交接）**：按[保存、预览与标记](../references/delivery.md)准备精确 `artifactRef` 预览，结合[执行检查点](../references/execution.md)核对用户授权项、业务证据与可见表达。结构有效与业务/视觉正确分别报告。
