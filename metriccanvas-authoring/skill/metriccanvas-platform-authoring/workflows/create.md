# 新建页面

1. 读取本轮可信 context_ref，调用 read_page_context 获取 pageId/workVersion；只有 mode=new 的空基线可创建。工具负责校验 mode，已有页的“增加图表”进入[修改流程](edit.md)。
2. 纯文本页面直接形成 sources={} 的结构；数据页面先完成[数据分析](data-analysis.md)的计划审核和证据读取。sources 直接写成 {页面数据源ID: query_data返回的原始resultRef字符串}，同一来源可供多个内容块复用。
3. 页面 title 由工具生成页头（保留 id=header/page-header），sections 只提交业务章节。默认报告顺序：`页头 → 独立报告摘要版块（container="plain"，text 块配 bodyFormat="semanticHtml" 与 variant="reportInline"，分点呈现核心结论，增长/向好标绿 .tone-positive、下降/预警标红 .tone-negative）→ 核心指标卡（1-A 规则：默认一行 4 卡 span=3，单卡封顶 span ≤ 4，N>4 均分无孤行）→ 趋势/对比/结构分析（container="panel"，非卡片行自动补满 12 列防留白，可省略 component 交由规则按 purpose 自动选型）→ TOP 客户归因与明细（优先 rankingDetailCard + variant="report" 或 presentation.kind="ranking-detail"，完整呈现变化/徽标/归因）`。样例或非生产标识放入第一个业务章节的短正文，与数据内容一起呈现；用户要求不单设说明章时直接合入相关章节。按读者的问题组织 title、layout、sections，参考[场景](../references/scenarios.md)。字段来自工具证据；标题说明对象与期间。提交前检查每张图的序列量级，即使单位相同，典型量级相差一个数量级时也拆成各自的图，或让次要指标只在核对表展示；不要用大系列掩盖小系列；正文只写有证据的数值与结论。

   Report新建／重组章节先读[PC章节组合](../references/layouts/report-composition.md)，或读取MC的 `layout/report-composition`。选用后逐项核对当前compose_page／edit_page能力；组合卡、页签或颜色属性不能表达时说明缺口，采用受支持的替代排法，不扩大工具枚举。
4. 调 compose_page(context_ref, request, expected_version=当前workVersion)。检查 status、operations、issues、adjustments 与 saveStatus。可选展示参数可能已由工具采用默认值，按实际调整交付即可；单块失败保留其他成功内容。核心证据不足不生成核心结论；辅助缺口可用可见说明交付 partial。
5. 页面有效且定义变化才会内部保存。有明确修正依据时定向修复：重新读取 workVersion，用 edit_page 和已读 pageId 修复当前工作稿，不能重复 compose 或重新取数掩盖装配错误。
6. saveStatus=saved 且 ref/draftId/artifactRef 完整后，准备匹配 artifactRef 的预览。全成功交付（status=changed 且 preview=ready）时仅原样输出主 Skill 的两个标记，**严禁在报告卡片下方追加冗长文字复述或技术回执**；仅在 partial、失败或存在未完成缺口时输出简短缺口说明。

保存冲突或未知状态交程序核对原操作。普通输入错误按具体路径局部修正，复用已有结果；成功内容继续，不重启整轮。保存回执、预览回执、业务证据和最终结构共同构成完成依据，见[执行检查点](../references/execution.md)。

取得实际预览后按PC章节组合核对主辅归属、四周空白、构成模块行宽、变化颜色和关键切换。缺少可查看预览时明确视觉未验；结构检查、保存回执和视觉结论分别说明。MC检查不新增保存或交付门禁。
