# 机制：交互、下钻与导出（封闭集 4/4）

> 绑定 Schema 真源：`packages/page/src/schema/{actions,navigation}.ts`

## 1. 下钻导航分工

- **单来源表格行下钻**：列配置 `link: true` + `navigate: { href, query }`，按行字段（`source:"row"`）或当前筛选值传参。
- **多来源合并表（`pagedUnion`）分流下钻**：合并源声明 `sourceField` 并在投影中保留原始行键；列配置 `link: true` + `navigateBySource: { field, cases }` 按来源跳不同详情页。
- **返回按钮**：下钻目标页在组件化 `iocHeader` 中配置 `back: "auto"`。

## 2. 表格导出

- `toolbar.export: { format: "xlsx", filename }` 导出冻结当前已提交筛选、搜索与排序视图；后端分页表由网关按完整匹配范围执行导出，不以当前页数据冒充全量。
