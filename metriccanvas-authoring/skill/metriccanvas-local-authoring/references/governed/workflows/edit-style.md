# 流程：局部样式、格式与多语言调整

> 职责边界：纯步骤与工具顺序，不写 DSL 字段规则。

1. 调用 `snapshot` 冻结当前页面，再调用 `scripts/cli.mjs scan` 定位目标组件及所涉字段契约，禁止通读全页 JSON。
2. 仅涉及数值精度、单位、正负号、配色、显隐或多语言 → 只读 `specs/formats-and-conditions.md`。
3. 涉及列宽、固定列、表头外观、图表外观或页头布局 → 只读对应 1 张 `components/` 卡片。
4. 仅修改目标路径，保留无关结构与共享数据源；运行 `scripts/cli.mjs validate` 并汇报变更差异与校验回执。
