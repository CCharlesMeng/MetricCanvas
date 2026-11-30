# 流程：新建分析报告

> 职责边界：纯步骤与工具顺序，不写 DSL 字段规则。

1. 明确报告主题、统计基准期与待核查指标；先经宿主程序完成数据发现与受授权查询。
2. 对照 `catalog.json` 命中报告范式并读取对应 `patterns/` 卡片。
3. 优先通过受控工具 `results.normalize.v2` → `page.compose.v2` 装配报告候选，不手写裸查询体。
4. 运行 `page.validate` 与 `page.presentation` 复核，分别汇报校验结果与交付状态。
