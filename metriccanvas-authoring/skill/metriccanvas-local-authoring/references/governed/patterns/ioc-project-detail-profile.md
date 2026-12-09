# 场景范式：IOC 单项目与机会点立项全景档案页（`ioc-project-detail-profile`）

- **克隆基线**：`examples/golden-ioc-project-detail-profile.json`（对应真源：`pages/business/dashboard/ioc/project/ioc-project-detail.json`）。
- **适用业务场景**：从机会点清单或作战沙盘点击单个项目编码进入的四级单对象全景作战档案页，融合客户立项属性、高层触达运作规范、分产品族销售预测表与多维定性评审纪要。
- **核心拼装范式**：
  - **双层参数驱动（`/params`）**：`params.query.dimensions` 传入 `opportunity-code` 驱动全部 DQE 查询；`params.display` 传入项目标题与立项级别（如 `L1重大立项`），在 `iocHeader.props.identity.title` 与 `identity.code.value` 中以 `{"param":"..."}` 动态渲染并开启 `back:"auto"`。
  - **左档案右规范（`7 + 5`）**：左 `keyValuePanel(variant:"detailSummary", columns:2)` 展示单行客户级别、行业与预签额；右 `compositeCard` 内嵌运作规范达成率与高层拜访频次 `metricCard`。
  - **预测表 + 多形态动态纪要（`4+4+4`）**：中段放分云服务产品族目标预测与拉升预测 `table`；底部三列并排 `fieldText`，分别使用 `narrativeShort`（项目背景）、`narrativeMeeting`（SDT评审纪要）与 `narrativeRisk`（条款风险闭环）呈现数据源返回的定性文本字段。
