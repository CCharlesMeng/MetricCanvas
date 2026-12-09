# 流程：局部修改已有报告

> 职责边界：纯步骤与工具顺序，不写 DSL 字段规则。

1. 通过 `page.project` / `page.scan` 或基准示例定位目标章节或组件，不重跑整份报告装配。
2. 仅涉及文案、数值格式或展示调整 → 读 `specs` 下的 `formats-and-conditions` 或对应 `components` 卡片；补充页面级摘要时保持页头后的独立首版块，给单个业务章节补加模块级 AI 总结时必读 `components` 下的 `aiSummary` 卡片，置于目标章节首位并采用模块内行内样式与容器作用域（或静态语义 HTML），保留原有兄弟组件不变。
3. 通过受控 `page.edit.v2` 或最小局部变更提交修改，并依次运行 `page.validate`（传 `document` 与 `expectedLayout`）与 `page.lint` 复核至零错误零预警；全成功交付时仅输出必要预览标记，不在报告卡片下方重复正文或追加技术回执，仅在 `partial`/失败时简短说明缺口。
