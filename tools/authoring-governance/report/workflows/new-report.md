# 流程：新建分析报告

> 职责边界：纯步骤与工具顺序，不写 DSL 字段规则。

1. 先读 `patterns/page-assembly.md` 与 `catalog.json` 明确报告边界：
   - 核实报告统计基准期、公共维度全局参数及核心分析指标；基准期或口径不明时先向用户确认，禁止虚构数字。
2. 先行完成真实取数与归一化：
   - 整理取数规格调用 `query.prepare` 生成查询候选，由受控程序执行真实查询后调用 `results.normalize.v2` 产出标准结果字段契约与冻结采集初始行。
3. 选择受控装配或黄金模板克隆改写（禁止空手盲拼报告 JSON）：
   - **受控装配主路径**：调用 `page.compose.v2` 从归一化结果确定性生成完整报告候选（增量微调使用 `page.edit.v2`）；
   - **黄金模板克隆路径**：需定制多参数与复合图表排布时，读取 `golden-report-query-full-scene`（或对应 `examples/` 黄金示例）复制为基线，结合 `specs/filters-and-params.md` 与所涉 `components/` / `schemas/` 卡片替换为真实查询源与章节结论。
4. 保存前依次运行 `page.validate`、`page.lint` 与 `page.presentation` 复核，静态错误与跨节点预警全部清零后再保存交付。
