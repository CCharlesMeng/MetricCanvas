# 范式：IOC 单项目全景档案详情页（`ioc-project-detail-profile`）

- 基线：`golden-ioc-project-detail-profile`（无页头筛选的单对象档案页）。
- 拼装：
  - 双层 `/params`：`params.query.dimensions`（`opportunity-code`）锁定单项目查询；`params.display` 经 `{"param":"project-name"}` 渲染 `iocHeader` 单行纯标题（`back:"auto"`，不写多余 `identity.code` 或副标题）。
  - KPI 行（`container:"plain"`）：`primaryDetail(3) + primaryDetail(3)`（简洁无多余进度环）+ `compactStrip(6)` 三指标横排触达统计。
  - 中段两张满宽 `container:"card"` 表格：项目基础档案表 `table` + 分云服务产品族目标/拉升预测表 `table`。
  - 底部 `container:"plain"`：`4+4+4` 三栏等高 `fieldText(variant:"narrativeShort")` 定性纪要卡（项目背景 / SDT 评审纪要 / 条款风险闭环）。
