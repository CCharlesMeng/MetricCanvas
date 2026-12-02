# IOC 历史原始业务案例归档

本目录原样保留未改写历史查询字段或未迁移旧页头的真实 IOC 业务案例，用于回归参照与页面试验场直达预览（路由仍为 `/pages/<id>`），避免与 `pages/business/dashboard/ioc/` 下统一要求中文组织字段与 `iocHeader` 的活跃 IOC 看板契约测试冲突：

- [business-rejection-details.json](business-rejection-details.json)：商务驳回明细原始元数据（`schemaVersion: 6.69`，保留 `dashboardToolbar` 与 `region_dept_code`/`rep_office_code`）
- [business-rejection-details-pagination-10.json](business-rejection-details-pagination-10.json)：商务驳回明细 10 条分页原始对照（`schemaVersion: 6.69`）
- [business-result-metrics-2.json](business-result-metrics-2.json)：业务结果指标配置审计历史版本（`schemaVersion: 6.92`，保留 `region_dept_code`/`rep_office_code`；现行已迁移版本见 [business-result-metrics.json](../ioc/commercial/business-result-metrics.json)）
