# 校验、错误与修复

先验证JSON结构和版本，再验证引用/角色/映射/绑定等页面语义。错误使用稳定type与JSON Pointer定位，message只用于解释。修复原始文档后重新完整校验，不能吞掉错误字段来强行渲染。

SCHEMA_ERROR对应结构和页面语义；FIELD_CONTRACT_ERROR对应结果字段契约；QUERY_MAPPING_ERROR对应查询输出映射；FILTER_BINDING_ERROR对应筛选绑定。查询执行错误是运行期证据，不能由静态例子证明。

本册example是完整页面，短JSON片段必须注明插入路径与依赖；生成器会核对完整例子。实际受控工具是否支持、外部服务是否接通分别查Authoring及集成证据。

<a id="runtime-capability-floor"></a>

## 统一运行时按实际配置兼容读取

对当前引擎已经支持的 6.x 页面，实际配置通过结构、引用及语义校验后，即使某个属性的引入版本高于文档声明，统一运行时也会使用该属性渲染。开启运行时调试告警时，控制台记录 `PAGE_SCHEMA_CAPABILITY_FLOOR` 和配置路径。历史修订的原文和版本相关行为继续按既有读取规则处理。未知版本和 5.x 只读兼容继续按各自原有规则校验。

独立校验器、保存与发布仍按页面声明检查能力下限。创作时根据校验路径确认最低版本，评估版本变化对历史行为的影响，再升级声明并重新校验。结构、引用和语义错误仍需按具体路径修复。

在 Playground 用 `/pages/bar-category-order` 的文档试改。将其 `6.132` 改成 `6.131`，柱图继续按 `props.order` 排序，创作校验同时提示发布前修复。将排序字段改成不存在的字段后，预览定位到 `props.order.field` 并停止渲染。步骤见 `pages/capabilities/chart/README.md`。

## 认证失败与页面失效

集成应用在运行时输入上提供 `onAuthRequired` 时，DQE HTTP 401、403、419 会使当前页面实例作废：MC 停止请求、丢弃迟到结果并清理页面查询、候选、子表、导出、呈现及本页 AI 总结缓存，再通知和调用集成应用的方法。MC 不等待重登、不重试原请求；登录后创建新页面实例重新请求。403 仍表示无权限，本次退出策略不改变查询错误分类。

未传方法时继续原有查询错误处理，其他 HTTP 状态、超时和取消不触发该处理。此能力属于集成接入，不在页面 JSON 内新增登录、凭据或重试字段，也不要求升级页面 Schema。可观察入口 `/auth-required-review` 使用既有 `dqe-request-timeout` 页面与本地 HTTP 仿真，不能证明真实登录跳转或 DQE 已联通。

## 页面数据源分支诊断

页面数据源按显式 `source.type` 报告对应结构分支的错误，不混入其他类型的字段要求；未知类型定位到 `source.type`，允许值由产品 Schema 提供。未声明类型时保留结构错误，不猜测类型。这只改善诊断，不改变文档接受规则，也不自动修正文档。

每个查询定义的 `body.dsl_list` 必须且只能包含一条查询。空数组或多条查询定位到该数组，并报告实际条数和修复建议；多条查询应拆为独立页面数据源，再按需关联展示。一个查询分支失败不应导致合法的 `queryField` 被报为未定义，也不应提示补其他分支的 `currency`、`items` 或 `members`。其他数据源和同一数据源内的独立错误继续保留。

可观察入口 `/pages/data-source-diagnostics`；使用合成初始行，不需要 DQE 服务。在 JSON 即时预览中复制该页唯一的查询项形成两项，应只报告 `dsl_list` 条数错误；步骤见 `pages/capabilities/query/README.md`。

## 文件与目录校验

页面结构与语义校验、内容包完整性和运行依赖预检是不同证据。安装文件校验通过不表示页面可读、Node/编译依赖可用或真实服务已接通；命令退出 0 也不替代返回报告的 status、readable、truncated 和 correlation。安装或环境故障应按对应诊断恢复，不能修改页面 schemaVersion、跳过校验或修改摘要算法来放行。可观察入口 `/pages/mc-content-layout-demo` 展示实际本地接口生成的正常安装、依赖预检和换行转换拒绝结果，不代表 Relay 部署验收。

页面文件名去掉 `.json` 后须与页面 `id` 一致。目录可按业务或能力嵌套；路径只组织文件，不进入页面元数据，也不改变页面身份或跨页导航。

仓库 `pnpm validate <directory>` 与独立本地创作校验器的目录模式递归检查全部子目录中的 `.json` 页面，并拒绝跨目录同名页面。空目录或重复文件名属于目标目录错误；文件名与页面 id 不一致属于文档错误。只对专门存放页面文档的目录执行，其他 JSON 应放在目录外。Playground 按文件夹发现页面，继续使用 `/pages/<id>` 访问。新增业务主题只需在 `pages/business/dashboard/<业务>/` 或 `pages/business/report/<业务>/` 放入合法页面，目录与卡片自动出现，应用不维护逐页登记表；目录路径与页面实际布局形态应一致。目录直接显示实际路径，标题、说明、组件类型和数据来源从页面文档提取。体验步骤、运行条件和关联入口由同目录 README.md 承载，文档不参与渲染，也不推断未知数据服务。

## 查阅方式

字段和联合分支以本文件导出版本的生成结构表为准。完整页面示例用于结构/语义校验，渲染行为需结合对应浏览器证据。返回[模块索引](README.md)。


页面协议 6.152。结构真源为本册[schema.json](schema.json)，SHA256 `c0cb09407783dbee4b40068faf36bdee4acb7267b6657f57b27478908e01cc6a`。字段表自动生成；可选不等于有默认值。

## 结构与分支（生成）

## 语义规则与反例（生成）

- `page-layout-compatibility`：6.1 layout 能力下限与单布局真源；6.0 layoutForm 仍可读取。反例：`layout-before-6.1`、`layout-dual-equal`、`layout-dual-conflict`、`layout-invalid-value`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `url-navigation-source-contract`：URL 与来源绑定可校验，目标存在性与必填项由目标负责。反例：`ioc-title-row-source`、`ioc-title-root-row-source`、`ioc-title-unsafe-url`、`ioc-title-missing-title`、`navigation-invalid-authority`、`navigation-invalid-port`、`navigation-scheme-without-authority`、`navigation-unsafe-url`、`navigation-missing-row-field`、`navigation-unknown-param`、`navigation-wrong-filter-part`、`navigation-text-row-source`、`navigation-text-unsafe-url`、`navigation-url-input-collision`、`navigation-url-input-wrong-part`、`navigation-clicked-slot-missing-field`、`navigation-legacy-target-rejected`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `schema-structure`：Page Schema 结构校验（ajv allErrors 文案与顺序）。反例：`missing-schema-version`、`unknown-top-level-field`、`layout-span-out-of-range`、`field-id-pattern`、`sections-empty`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `schema-version-supported`：schemaVersion 必须是当前主版本内的受支持次版本。反例：`version-major-unsupported`、`version-minor-ahead`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `composite-card-pure-container`：组合卡是纯容器：不声明 data / actions、至少一个子组件、不嵌套容器、子组件在白名单内。反例：`composite-card-with-data`、`composite-card-with-actions`、`composite-card-empty`、`composite-card-nested-container`、`composite-card-child-not-whitelisted`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `page-param-id-unique`：页面参数 id 唯一。反例：`duplicate-page-param-id`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `page-param-not-filter-name`：页面参数不得与筛选器同名。反例：`page-param-named-like-filter`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `page-param-default-type`：页面参数默认值符合声明类型。反例：`page-param-default-type-mismatch`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `text-value-param-declared`：文本取值只能引用已声明的页面参数。反例：`text-value-unknown-param`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `text-value-format-compatible`：文本取值引用的展示格式与参数类型相容。反例：`text-value-format-mismatch`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `page-param-consumed`：每个页面参数至少被一处文本取值消费。反例：`page-param-unconsumed`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `optional-param-not-in-required-text`：必填文本属性只能引用必需参数。反例：`required-title-references-optional-param`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `grouped-query-fields-unique`：按角色分组的查询字段在维度组与度量组之间不得重名。反例：`grouped-field-duplicate`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `grouped-query-field-label-not-id`：分组查询字段的 label 与字段 id 相同时应省略。反例：`grouped-field-label-equals-id`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `query-initial-rows-normalize`：DQE 内嵌初始行按 queryField 归一化，数值度量容错，维度和结构严格校验。反例：`missing-measures-still-requires-dimension`、`initial-row-missing-query-field`、`initial-row-scalar-object`、`initial-row-scalar-array`、`initial-row-date-object`、`initial-row-semantic-html-too-large`、`initial-row-detail-missing-query-field`、`initial-row-detail-null-not-allowed`、`initial-row-detail-type-mismatch`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-id-unique`：筛选器 id 唯一。反例：`duplicate-filter-id`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-range-default-calendar`：timeRange 绝对默认值须为合法公历值、精度一致且 from 不晚于 to。反例：`time-range-from-format`、`time-range-to-calendar`、`time-range-datetime-without-precision`、`time-range-from-after-to`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `relative-time-anchor`：结构化相对时间的 anchor 须为合法公历日期。反例：`relative-time-anchor-invalid`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `time-point-default`：timePoint 默认值符合其粒度的格式与日历。反例：`time-point-month-format`、`time-point-month-range`、`time-point-date-format`、`time-point-date-calendar`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `number-range-default`：numberRange 默认值至少有一端且 from 不大于 to。反例：`number-range-empty`、`number-range-inverted`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `hierarchy-level-id-unique`：层级 id 在同一筛选器内唯一。反例：`duplicate-hierarchy-level-id`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `default-level-declared`：defaultLevel 只能用于声明了 hierarchy 的筛选器并引用已声明层级。反例：`default-level-without-hierarchy`、`default-level-unknown`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `hierarchy-picker-requires-hierarchy`：hierarchyPicker 只能用于声明了 hierarchy 的维度筛选器。反例：`hierarchy-picker-without-hierarchy`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-depends-on`：级联只能依赖另一个已声明的 dimension 筛选器且不成环。反例：`depends-on-self`、`depends-on-undeclared`、`depends-on-non-dimension`、`depends-on-cycle`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `hidden-hierarchy-picker-needs-map`：隐藏层级切换器时必须有地图通过 hierarchyFilter 承担下钻。反例：`hidden-hierarchy-picker-without-map`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `section-id-unique`：内容分区 id 唯一。反例：`duplicate-section-id`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `component-id-unique`：组件 id 在整页（含容器内）唯一。反例：`duplicate-component-id`、`duplicate-component-id-in-container`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `layer-top-level-only`：layout.layer 只能声明在内容分区的顶层组件上。反例：`layer-inside-composite-card`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `single-backdrop-per-section`：一个分区最多一个 backdrop。反例：`two-backdrops`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `backdrop-needs-siblings`：声明 backdrop 的分区必须还有别的组件叠在其上。反例：`backdrop-only-section`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `backdrop-container-plain`：声明 backdrop 的分区必须使用 container: plain。反例：`backdrop-in-card-container`、`backdrop-without-container`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `column-track-span`：声明列轨的分区里顶层组件 span 不得超过轨数。反例：`span-exceeds-column-tracks`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `inline-rows-contract`：inline 数据行满足结果字段契约（字段集合、类型、nullable、明细约束）。反例：`inline-row-undeclared-field`、`inline-row-missing-field`、`inline-row-null-not-allowed`、`inline-row-type-mismatch`、`inline-row-date-invalid`、`inline-row-datetime-invalid`、`inline-row-semantic-html-type`、`inline-row-detail-undeclared-field`、`inline-row-detail-missing-field`、`inline-row-detail-null-not-allowed`、`inline-row-detail-type-mismatch`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `detail-item-object`：嵌套明细的每一项必须是对象；inline 在结构层拒绝，查询原始初始行在归一化层拒绝。反例：`initial-row-detail-item-not-object`、`inline-row-detail-item-not-object`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `detail-list-max-items`：嵌套明细最多 100 项；inline 在结构层拒绝，查询原始初始行在归一化层拒绝。反例：`initial-row-detail-list-too-large`、`inline-row-detail-list-too-large`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `captured-at-valid`：内嵌初始行的 capturedAt 须为有效的 RFC 3339 日期时间。反例：`captured-at-invalid-month`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `query-field-mapping`：query 数据源字段与 DQE 输出字段之间的显式、唯一、角色相容映射。反例：`query-field-without-mapping`、`query-field-duplicate-mapping`、`query-field-not-output`、`query-detail-item-duplicate-mapping`、`query-dimension-role-mismatch`、`query-role-mismatch`、`query-output-unmapped`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `filter-binding`：筛选绑定引用已声明筛选器，time / dimension 目标类型匹配，层级绑定逐级声明谓词字段。反例：`level-query-fields-on-flat-filter`、`level-query-fields-missing-level`、`level-query-fields-undeclared-level`、`hierarchy-filter-flat-query-field`、`time-point-target-not-time-point`、`boolean-target-not-boolean`、`number-range-target-not-number-range`、`time-point-initial-param-not-times`、`time-point-initial-param-precision`、`time-point-initial-param-range`、`time-point-initial-param-and-default`、`time-point-initial-param-without-query-target`、`unknown-filter-binding`、`filter-binding-time-target-not-time-range`、`filter-binding-dimension-target-not-dimension`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-operator-inputs`：算子引用的字段已声明、角色相容、数值算子输入为数值类型。反例：`compute-undeclared-field`、`compute-role-mismatch`、`compute-non-numeric-input`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-operator-outputs`：算子产出字段已声明、不重名、不来自外部响应。反例：`compute-duplicate-output`、`compute-output-with-query-field`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-folding-collapsible`：折叠算子只能作用于显式声明 collapsible 的度量字段。反例：`compute-fold-non-collapsible`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-row-kind-field`：行类别字段必须是可空的 string 维度。反例：`compute-row-kind-not-string`、`compute-row-kind-not-nullable`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-pivot-categories-unique`：透视类别取值只能映射到一个目标列。反例：`compute-pivot-duplicate-category`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `compute-output-not-in-rows`：算子产出字段不得出现在数据行中。反例：`compute-output-in-inline-rows`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `data-slot-known-source`：组件数据槽只能引用已声明的页面数据源。反例：`data-slot-unknown-source`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `field-binding-resolves`：字段绑定引用组件已声明的数据槽与数据源中存在的字段。反例：`field-binding-undeclared-slot`、`unknown-component-field`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `field-binding-role`：字段绑定的角色符合组件属性要求。反例：`field-binding-role-mismatch`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `detail-field-consumption`：嵌套明细字段只能由显式支持 detail 的组件属性消费。反例：`detail-field-in-generic-binding`、`record-list-in-table-column`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `field-binding-match`：行匹配字段必须是 dimension，匹配值符合其类型。反例：`match-field-unknown`、`match-field-not-dimension`、`match-value-type-mismatch`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ai-summary-related-data`：AI 总结关联数据引用已声明数据源中的非明细字段，不重复且术语一致。反例：`ai-summary-unknown-source`、`ai-summary-unknown-field`、`ai-summary-detail-field`、`ai-summary-duplicate-field`、`ai-summary-term-conflict`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `metric-row-link-needs-navigate`：指标行声明 link 时组件必须有 navigate 或 openDetail 动作。反例：`metric-row-link-without-navigate`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `bar-forecast-boundary`：实际 / 预测系列不得跨越采集时间所在月。反例：`forecast-before-captured-month`、`actual-after-captured-month`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `table-row-key`：多数据槽表格必须声明各槽都有且类型一致的 dimension rowKey。反例：`table-multi-slot-without-row-key`、`table-row-key-missing-in-slot`、`table-row-key-not-dimension`、`table-row-key-type-inconsistent`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `table-row-kind-field`：表格行类别字段必须存在且由该数据源的折叠算子写入。反例：`table-row-kind-field-unknown`、`table-row-kind-field-not-written`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `table-merge-by-column`：mergeBy 必须是表格已声明的列字段。反例：`table-merge-by-not-column`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `table-selection-writes`：单元格选择只能写入已声明的 dimension 筛选器。反例：`table-selection-writes-unknown-filter`、`table-selection-writes-non-dimension`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `table-column-binding-unique`：表格列字段绑定不重复。反例：`table-duplicate-column-binding`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `table-filterable-dimension`：表头筛选只能声明在 dimension 列上。反例：`table-filterable-on-measure`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `category-swatches-need-pie`：分类明细开启色点要求同页有饼图绑定同一类别字段。反例：`category-swatches-without-pie`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `map-legend-bands-increasing`：地图图例档位下界严格递增。反例：`map-legend-bands-not-increasing`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `map-pinned-summary`：固定地域摘要只用于 regionalOverview，匹配值符合类型，标签不重复。反例：`map-pinned-summary-wrong-variant`、`map-pinned-summary-match-value-type`、`map-pinned-summary-duplicate-label`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `map-hierarchy`：地图下钻字段只与 hierarchyFilter 一起使用，目标是声明了 hierarchy 的维度筛选器。反例：`map-level-fields-without-hierarchy-filter`、`map-hierarchy-filter-undeclared`、`map-hierarchy-filter-not-hierarchical`、`map-level-maps-unknown-level`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `tab-container`：Tab id 唯一且 defaultTab 已声明。反例：`tab-id-duplicate`、`tab-default-unknown`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ranking-detail-semantic-description`：语义 HTML 说明必须绑定 semanticHtml 类型的 detail 字段。反例：`ranking-semantic-description-not-detail`、`ranking-semantic-description-record-list`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `ranking-detail-records`：结构化明细必须绑定 recordList 字段，项字段存在且角色相容。反例：`ranking-details-not-record-list`、`ranking-details-item-field-unknown`、`ranking-details-item-role-mismatch`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `actions-live-only`：旧版本writeFilter只允许query组件；6.35的本地入口必须有查询或显隐消费方。反例：`write-filter-on-inline-component`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `write-filter-target`：回写目标是已声明的 dimension 筛选器。反例：`write-filter-undeclared`、`write-filter-non-dimension`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `navigation-filter-source`：导航绑定只能引用已声明的筛选器。反例：`navigation-filter-undeclared`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `pagination-local-inline`：pagination.mode='local' 只允许绑定 inline 或显式 complete 且无分页窗口的数据源。反例：`pagination-local-on-query`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `pagination-query-source`：pagination.mode='query' 只允许绑定 query 数据源。反例：`pagination-query-on-inline`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `pagination-query-order`：查询分页要求 DQE order.offset 为 0 且 limit 为正整数。反例：`pagination-offset-not-zero`、`pagination-limit-not-positive`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `pagination-initial-rows`：查询分页的内嵌初始行必须声明 totalCount 且是完整第一页。反例：`pagination-initial-without-total-count`、`pagination-initial-not-full-page`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。
- `pagination-exclusive-source`：查询分页表格必须独占页面数据源。反例：`pagination-shared-source`。反例文件给出触发点片段与预期type/path，完整页面见其fullInput指向的契约夹具；修复后须重新完整校验。

## 示例与溯源（生成）

- [inline-report](examples/inline-report.json)：完整合法页面；查询仅为静态契约证据。

## 联合分支见证（生成）
