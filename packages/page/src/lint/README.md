# 页面诊断（`packages/page/src/lint/`）

面向页面元数据的静态跨节点语义诊断，区分可修 JSON 配置风险（`warnings`，阻断 `ok: false`）、非阻断建议（`advisories`，仅非空时输出且不阻断 `ok`，用于允许明确业务例外的页头后半段筛选顺序建议及局部 `filterGroup` 带 `visibleWhen` 却无绑定 `when` 提示）与需部署侧/上游核验的外部前置条件（`runtimePreconditions`，不阻断 `ok`）。结构校验（Schema 与字段契约错误）由 `../validate/` 负责，不在此层重复实现。

页签内图表的静态诊断从 [组件规则](component-diagnostics/chart-rules.ts) 读取字段索引。结构校验使用 `validate/`，跨节点语义诊断与兼容入口共用下列索引和遍历顺序。

## 公开与内部入口

- `page-diagnostics.ts`：`lintPage(document)` 在原始文档上复用 `walkDocumentComponents`，按分区、页签、组合卡、详情顺序访问。表格能力检查接受缺少 props 或 layout 的输入。组件通用规则先行，专属规则仅接受已登记的自有键。详情的配套图表按视图隔离，报告正文与滚动目标仅使用主页面。
- `table-linter.ts`：保留历史入口 `lintPageTables(document)` 与 `TableLintFinding` / `TableLintReport` / `TableLintSeverity` 类型导出（`packages/page/src/internal.ts`、创作治理与工具链直接消费）。单次建立索引后依次执行表格能力前置检查与跨节点规则。
- `cross-node-rules.ts`：跨节点诊断组织者，导出 `lintCrossNodeRules(document, warnings)`（供定向单测复用）与 `lintCrossNodeRulesWithIndex(index, warnings)`，按确定顺序派发数据源、画布与各组件规则。

## 模块分工

| 文件 | 职责 |
|---|---|
| `page-lint-index.ts` | 公共类型、基础 JSON/字段辅助与单遍跨节点索引 `createPageLintIndex`（数据源、筛选器映射、分区/组件路径、查询与全局消费筛选集合、IOC 区域页头标记） |
| `data-source-rules.ts` | 数据源级诊断：查询初始行标量类型校验、`rowFilter` 命名集合拼写/自定义/IOC 桥接检查、层级筛选 `levelQueryFields` 完整性 |
| `component-diagnostics/chart-rules.ts` | 图表与可视化诊断：`plain` 分区裸图、双轴柱/线图冲突与缺单位、单系列双轴、`lineChart` 误写 `series[].axis`、`echartsOption.legend` 缺 `grid` 留白、同轴系列量级悬殊（≥ 10 倍）、无 `seriesField` 重复横轴、饼图表格图例字段、`categoryBreakdown` 色块配对、`mapChart` 地名映射/层级筛选/中国地图 `region-dept` 行过滤冲突与空 `output_metrics` 查询 |
| `component-diagnostics/filter-rules.ts` | 筛选与页头诊断：组件 `visibleWhen` 筛选引用、`filterGroup` 声明/查询消费/带 `visibleWhen` 却缺少绑定 `when`、自然期间筛选下非趋势查询硬编码 `fixed/month` 期间策略、`iocHeader` 位置/主行/下拉标签/排序/声明/消费与候选项 |
| `component-diagnostics/table-rules.ts` | 表格能力前置检查（远程分页与 `defaultSort`、排序列与 `canSelectPage`、多字段 OR 搜索与 `queryField`、`pagedJoin` 对称筛选与 `records` 行键前置条件）及表格跨节点规则（`rowExpansion`、条件列、报告表格克制、`defaultSort` 命名集合拼写、本地分页窄高度） |
| `component-diagnostics/component-rules.ts` | 其余组件与分区排版诊断：分区/组合卡单组件双标题、`card` 分区套 `tabContainer`、`dashboard` `card` 分区混排指标卡与高组件、`dashboard` 误用 `rankingCard`/`rankingDetailCard`、`tabContainer` 默认页签、`aiSummary` 关联数据源/分区、`metricCard` 的 `scrollTo` 歧义、变化项条件筛选与裸变化卡 |

## 原始输入和规则适用范围

- 查询字段可平铺，也可按 `dimensions` 和 `measures` 分组。诊断按稳定页面字段读取。初始行标量检查只传入通过现有标量声明校验的映射，明细结构由正式校验处理。横轴重复值检查只比较字符串、布尔值和有限数字。
- 组合查询源的搜索字段只沿成员投影追溯到普通查询一次。查询子表显式声明层级联动、完整 Excel 导出范围和非空去重的父表主数据槽字段时，保留该导出。实际导出时仍要核对字段是否可见。
- 查询直接绑定和模式选择进入 `queryBoundFilters`，用于 IOC 页头范围开关排序。`queryConsumedFilters` 还包含维度绑定 `when` 引用的筛选器，供筛选按钮组和全页消费检查使用。AI 总结已有非空正文时，解析与展示跳过生成配置；静态诊断仍检查显式填写的关联来源和内容分区。关联来源须为页面数据源的自有键。
- `conditionFilterRefs` 只沿 `all`、`any`、`not` 枚举条件引用。显隐条件和地图层级引用复用 `expandIocHeaderRegion` 的只读投影，识别有效页头注入的 `region`、`mtime` 和 `key-national-only`，不改写原始文档和页头排序索引。显式同名筛选器优先，地图仍要求维度筛选器具有至少两层层级。组件和列的显隐诊断及嵌套修复建议定位到各自的 `filter`，指标卡变化项保留原有的 `visibleWhen` 路径。主表和行内子表的列组、叶列均检查显隐条件。主表排序规则只检查主表叶列。
- 数据源行筛选和表格默认排序共用 `suggestBuiltinNamedSetId`，别名只取映射的自有键，避免将原型方法误作内建集合名。
- 原始输入中某个节点不完整时，保留其他节点的可确定诊断及路径。不得吞掉规则内部异常。

## 扩展约定

1. **复用索引**：新增规则优先读取 `PageLintIndex`，避免在规则内部重复遍历整份 `dataSources` 或 `sections`。
2. **落位清晰**：按「数据源 / 图表 / 筛选 / 表格 / 其余组件」归入对应模块；仅在引入新组件类型时在 `cross-node-rules.ts` 的 `COMPONENT_RULE_HANDLERS` 登记。
3. 诊断路径中的动态键统一使用 [JSON Pointer 片段编解码](../json-pointer.ts)，只转义单个键。根路径、数组索引和缺失值由各自的遍历器处理。
4. **保护诊断契约**：保持既有诊断码、JSON Pointer `path`、`relatedPaths`、`fixOptions`、输出顺序与 `ok` 阻断边界不变；新增或调整规则时在 `packages/page/tests/diagnostics-and-errors.test.ts` 补定向行为用例。
