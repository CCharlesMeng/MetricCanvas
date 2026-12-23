# 流程：新建看板/报表页面

> 职责边界：纯步骤与工具顺序，不写 DSL 字段规则。

1. 按入口速查表读 `topic:"patterns", key:"page-assembly"` 与 `topic:"root", key:"catalog"`（键名不带 `.md`/`.json` 扩展名），明确整页输入与布局主线：
   - 确认外部传入的全局参数、页头交互筛选器与目标呈现形态；判别信息不足或语义模型缺失核心业务指标时暂停向用户澄清，严禁拿不相关指标硬拼页面。
2. 选择最高稳的骨架生成路径（禁止从空白手拼整页大 JSON）：
   - **多源联查/合并/置顶汇总复杂表**：直接调用 `table.scaffold` 算子生成对齐的完整骨架；
   - **IOC 总览 / 专题大盘 / 代表处下钻 / 项目档案 / 图表页**：通过 `content.read` 读取命中的全查询黄金示例（如 `golden-ioc-contract-business-overview`、`golden-ioc-governance-efficiency-board`、`golden-ioc-rep-office-drilldown`、`golden-ioc-project-detail-profile`）复制为工作副本基线，严禁在看板中手写静态内联数据源，并补读所涉 `patterns/`、`components/` 与 `specs/` 卡片（长尾子属性按需查 `schemas/`）。
3. 执行真实数据对接与头部筛选联动：
   - 自由 DQE 场景优先调用 `dataSource.build`（或具备标准数据上下文时调用 `results.normalize.v2`）生成结果字段契约与 DQE 查询定义，再经 `page.bind` 确定性合并到页面（Dashboard 创作态零静态初始行，禁止保留模板演示数据）；
   - 为页头业务维度筛选器配置动态候选查询源以拉取全量候选项，并逐一核对全页受控数据源的查询筛选绑定与条件显隐覆盖；
   - 将页面标识、全局参数、页头筛选、数据源及组件字段绑定替换为当前真实业务内容；
   - 执行克隆黄金示例后的双向对账：删除需求未提及的示例残留组件（禁残留排行卡等无关组件），并逐项核对用户明确点名的图表类型（如环形图、进度环、柱折图、指定指标卡）全部实际落盘，不得用默认指标卡替代点名图表。
4. 保存前依次运行 `page.validate`、`page.lint` 与 `page.presentation`：
   - 将协议错误与静态跨节点预警修复至零；
   - 将外部数据网关运行前置如实写入交付说明，不盲改合法页面文档。
