# 流程：局部修改已有报告

> 职责边界：纯步骤与工具顺序，不写 DSL 字段规则。

1. 通过 `page.project` / `page.scan` 定位目标章节或组件，不重跑整份报告装配。
2. 仅涉及文案、数值格式或展示调整 → 读 `specs/formats-and-conditions.md` 或对应 1 张 `components/` 卡片。
3. 通过受控 `page.edit.v2` 提交最小变更并运行 `page.validate` 复核。
