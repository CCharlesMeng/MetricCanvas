# 新建页面

按[阶段化参考索引](../references/stage-index.json)分阶段执行；简单单区看板跳过 Stage 3，纯文本页面跳过 Stage 1–3 直接形成 `sources={}` 结构。

1. **Stage 0（上下文与基线冻结）**：读取本轮可信 `context_ref`，调用 `read_page_context` 获取 `pageId`/`workVersion`；仅 `mode=new` 空基线可新建。工具负责校验 `mode`，已有页的“增加图表”转入[修改流程](edit.md)。
2. **Stage 1–2（语义发现、取数核对与批量取数）**：数据页面先完成[数据分析](data-analysis.md)的计划审核与 `query_data` 证据读取。`sources` 直接写成 `{页面数据源ID: query_data 返回的原始 resultRef 字符串}`，同一来源可供多个内容块复用。
3. **Stage 3（结构规划与确定性证据对齐，复杂报告/归因执行）**：按读者问题组织 `title`、`layout`、`sections`，参考[阅读层级与表达](../references/reading-design.md)与[场景](../references/scenarios.md)；消费确定性波动事实/单维贡献度与只读业务说明（若有），冻结章节顺序与证据映射。页面 `title` 由工具生成页头（保留 `id=header/page-header`），`sections` 只提交业务章节。默认报告顺序：`页头 → 独立报告摘要版块（container="plain"，text 块配 bodyFormat="semanticHtml" 与 variant="reportInline"，分点呈现核心结论，增长/向好标绿 .tone-positive、下降/预警标红 .tone-negative）→ 核心指标卡（1-A 规则：默认一行 4 卡 span=3，单卡封顶 span ≤ 4，N>4 均分无孤行）→ 趋势/对比/结构分析（container="panel"，非卡片行自动补满 12 列防留白，可省略 component 交由规则按 purpose 自动选型）→ TOP 客户归因与明细（优先 rankingDetailCard + variant="report" 或 presentation.kind="ranking-detail"，完整呈现变化/徽标/归因）`。样例或非生产标识放入首业务章节短正文，用户要求不单设说明章时直接合入相关章节。
4. **Stage 4（布局编译与规范对齐）**：按 `layout` 仅加载对应规范——Report 新建或重组读[PC章节组合](../references/layouts/report-composition.md)（或 MC `layout/report-composition`），Dashboard 读[看板布局](../references/layouts/dashboard.md)；经程序通道 `compile_layout` 生成绑定本轮的 `compiled.plan` 与 `inspectionSpec`。逐项核对当前 `compose_page`/`edit_page` 能力，组合卡、页签或颜色属性不能表达时说明缺口并采用受支持替代排法，不扩大工具枚举。提交前核对字段来自工具证据、标题说明对象与期间、每张图序列量级相容（即使单位相同，典型量级相差 ≥ 1 个数量级也拆成各自图表或将次要指标放入核对表，不用大系列掩盖小系列），正文只写有证据的数值与结论。
5. **Stage 5（页面装配）**：调用 `compose_page(context_ref, request, expected_version=当前workVersion)`。检查 `status`、`operations`、`issues`、`adjustments` 与 `saveStatus`。可选展示参数可能已由工具采用默认值，按实际调整交付；单块失败保留其他成功内容。核心证据不足不生成核心结论；辅助缺口可用可见说明交付 `partial`。页面有效且定义变化才会内部保存。
6. **Stage 6（程序级质检复核与定向修复）**：以程序通道质检回执为准（`Schema` + `inspect_assembly` + 正文数值事实核验 + 组件/量级规则）。质检不通过且有明确路径与修正依据时，重读最新 `workVersion`，用 `edit_page`（传入已读 `pageId`）定向修复当前工作稿，**最多 2 轮**；**严禁重跑 `query_data` 或重复 `compose_page` 掩盖错误**。超限按 `partial` 或显式缺口交付；保存冲突或未知状态交程序核对原操作，不重启整轮。
7. **Stage 7（保存回执与精确预览交接）**：确认 `saveStatus=saved` 且 `ref`/`draftId`/`artifactRef` 完整后，按[保存、预览与标记](../references/delivery.md)准备匹配 `artifactRef` 的预览。全成功交付（`status=changed` 且 `preview=ready`）时仅原样输出主 Skill 的两个字面标记（`{{RESPONSE_START}}` 与 `{{PAGE_METADATA_PREVIEW_JSON}}`），**严禁在报告卡片下方追加冗长文字复述或技术回执**；仅在 `partial`、失败或存在未完成缺口时输出简短缺口说明。保存回执、质检回执、预览回执、业务证据和最终结构共同构成完成依据，见[执行检查点](../references/execution.md)。

取得实际预览后按 PC 章节组合核对主辅归属、四周空白、构成模块行宽、变化颜色和关键切换。缺少可查看预览时明确视觉未验；结构检查、保存回执和视觉结论分别说明。MC 检查不新增保存或交付门禁。
