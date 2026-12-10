# 组件：报告明细表（`table`）

- **克制红线（何时禁止用表）**：
  - **1 行汇总/属性严禁用表**：0 维或 1 行纯指标改 `metricCard` / `gauge`；1 行 4~12 异构属性改 `keyValuePanel`；单字段长文本改 `fieldText`。
  - **2~3 行窄表默认禁表**：Report 冻结快照仅 2~3 行且叶子列 `≤ 4`（且无同源主图）时，对比改 `barChart`、非负全量构成改 `pieChart`、已知 2~4 对象 KPI 改多张 `metricCard(match)`、环图旁紧贴伴随度量改 `categoryBreakdown`；仅 `≥ 5` 列多维异构宽核对允许用表。
  - **单意图分析禁纯表替代**：时间趋势（≥ 4 点）用 `lineChart`（2~3 点竖柱 `barChart`）；Top N 排名用 `rankingCard` / `rankingDetailCard`；需精确核对时做「主图 + 同源辅表」。
  - **「流水」双义消歧**：「月度流水走势 / 渠道流水对比 / 总流水」中“流水”是度量名，分别选 `lineChart` / `barChart` / `metricCard`；仅「交易/订单/审批流水明细、台账、清单、核对表」选 `table`。
- **形态收敛**：4~15 行紧凑统计对照优先 `variant: "reportCompact"`；滚动预测矩阵用 `variant: "forecastMatrix"`；宽核对表用默认 `table`（省略 `variant`）。
- **报告数据形态与必需配置**：默认消费采集时点冻结的完整数据快照，使用 `data.main` + `props.columns[]`（字段字符串或 `{ field, format }`）+ `props.defaultSort` + `props.pagination: { mode: "local", pageSize: 10 }`。
- **常用增强与边界**：支持 `rowNumber` 序号列、`arrowRule: { mode: "sign", positive, negative }` 趋势箭头、`fixed` 固定列、`mergeBy` 合并单元格、`kind: "group"` 多级表头（多阶段合并单表，不拆迷你表）。报告 Profile 不使用 `pagedJoin` / `pagedUnion` 后端分页联表；需多源实时后端分页时改走报表（`dashboard`）Profile。
