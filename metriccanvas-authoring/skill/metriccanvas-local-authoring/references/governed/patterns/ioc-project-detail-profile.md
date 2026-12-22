# 范式：IOC 单项目全景档案页（`ioc-project-detail-profile`）

- 基线：`golden-ioc-project-detail-profile`（无页头筛选的单对象详情页）。
- 拼装：
  - 双层 `/params`：`params.query.dimensions`（`opportunity-code`）驱动查询；`params.display` 经 `{"param":"..."}` 渲染 `iocHeader.props.identity`（`back:"auto"`）。
  - `7 + 5`：左 `table` 展示单行基础档案字段 + 右 `compositeCard` 规范卡。
  - 中段预测表 `table`；底部 `4+4+4` `fieldText`（`narrativeShort`/`narrativeMeeting`/`narrativeRisk`）。
