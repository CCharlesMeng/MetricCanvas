# 组件：报告图表与明细表

- `barChart` 类目用 `categoryField`，双轴 `dualAxis:true` 时每条系列声明 `kind:"bar"|"line"` + `axis:"primary"|"secondary"` 且字段契约含 `unit`。
- 报告内明细表多为采集冻结的完整快照，使用 `defaultSort` + `pagination:{mode:"local",pageSize:10}`。
