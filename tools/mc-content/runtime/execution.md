# 执行检查点

Workflow 指导模型选择与组织任务；权限、引用、版本、页面校验和保存必须由程序执行。步骤没有成功回执就不能推导下一步已完成。以下表格同时是部署验收清单。

| 检查点 | 必要输入 | 可继续的证据 | 失败处理 |
|---|---|---|---|
| 本轮上下文（Stage 0） | 集成程序提供 context_ref、当前身份和完整创作基线；新建为空基线 | read_page_context 返回 pageId、workVersion、ref；已有资源通过 Java 当前读取核对 | 上下文缺失、过期、只读或 Java 读取失败，停止修改 |
| 修改目标（Stage 0） | 明确的章节/组件 ID 与必要配置；分页使用同版本 cursor | 目标唯一且属于本页；删除依赖已完整读取 | 歧义先澄清，缺失不从截图补造 |
| 分析计划（Stage 1） | 业务问题、指标定义、时间、筛选与核心问题 | 集成程序记录与 request 摘要和数据上下文版本匹配的授权 | ANALYSIS_PLAN_NOT_CONFIRMED 不查数；纯配置修改跳过本步骤 |
| 查询证据（Stage 2） | 已确认 request，或本轮 result_ref | 逐项检查 status、实际 scope、fields、rows、coverage；版本一致 | 空值、失败与零值分开；核心缺口阻塞对应结论；补查须有新增证据或明确的条件修正 |
| 页面表达（Stage 3–4） | resultRef、章节、字段选择与受控操作（适用时含 compiled.plan 与 inspectionSpec） | 标题/对象/期间一致；指标与单位相容；引用可追溯；章节顺序符合用户问题 | 不用无证据内容填充版面；未覆盖需求逐项报告 |
| 页面修改（Stage 5） | page_id、expected_version、operations；新建使用 compose 请求 | 目标页匹配、Java 当前基线匹配、工作版本竞争成功，逐操作整页校验 | 过期基线回到集成程序重建轮次；不自动合并或重放 |
| 程序级质检复核（Stage 6） | 候选页面 document、绑定本轮的 inspectionSpec 与 resultRef 真实数据行（纯配置修改含前后基线差分） | Schema 校验、inspect_assembly、正文数值事实核验与组件/量级规则全部通过；纯配置修改确认非目标路径零越界且零取数 | 仅回传有界诊断摘要，重读最新 workVersion 后用 edit_page 定向修复，最多 2 轮；严禁重跑 query_data 或重复 compose_page；超限降级为 partial 或显式缺口交付，不伪造成功 |
| 草稿保存（Stage 5/7） | 合法且有变化的定义，冻结的 base 与 operationId | saveStatus=saved 且 ref/draftId/artifactRef 完整 | unknown/pending/rejected 停止发送；程序核对原提交 |
| 产物交接（Stage 7） | 保存返回的精确 artifactRef | page_metadata_emit_preview 返回 ready，且 artifactRef/ref 匹配 | 已保存但交接失败时保留保存状态，只修复交接，不再次查数或保存；ready 不证明用户已看到 |
| 最终答复（Stage 7） | 逐项操作、质检回执与保存/预览回执 | 说明完成项、partial 缺口、保存状态；ready 时保留两个字面标记 | 不把合法 Schema、预览准备好或计划确认说成已发布 |

## 工具强制执行的边界

将基础设施错误与用户计划状态分开处理：`CURRENT_TURN_UNAVAILABLE`、`WORK_STORE_UNAVAILABLE`、`ANALYSIS_AUTHORIZATION_UNAVAILABLE`、`SAVE_CAPABILITY_UNAVAILABLE` 和 `RELAY_PREVIEW_UNAVAILABLE` 表示部署接口未装配，停止受影响操作并报告接口位置；不重复调用、不伪造 contextRef、不切换旧流程。`ANALYSIS_PLAN_NOT_CONFIRMED` 表示当前请求、确认范围或数据上下文版本没有匹配的确认记录，等可信程序取得对应确认后才查询。参数能力缺失只影响参数流程。`CURRENT_TURN_STALE`、`RESULT_VERSION_STALE` 和 `CURRENT_PAGE_STALE` 要由可信程序建立新轮次或重新核对，模型不能自行替换 binding。

保存 `unknown/pending/rejected` 时保留冻结提交和 operationId，停止自动重发并交程序核对。保存已成功而交接失败时只用相同 artifactRef 重试交接；交接 Adapter 必须返回匹配 artifactRef/ref 的接收回执。程序通道保存完整 document/previewJson，模型只读摘要；子进程 env 不承担向父进程回传产物。

暂不设置默认创作轮次的调用数、查询轮数、修改次数、累计时长与累计证据字节预算；语义发现的模型调用次数也不设默认上限。普通查询的模型证据保留全部返回行，不默认截取前 20 行或按字节裁剪。只有用户明确要求 Top N、并确认排序指标与方向时，才允许限制排名结果；工具不支持时报告缺口，不把任意前 N 行当排名。部署显式配置的单次容量上限只能明确报错，不能静默截断。单次外部请求超时、发现任务租约与容量限制仍生效。部署若显式注入 Limits 或 DiscoveryLimits 上限，以实际错误为准，交集成程序调整，不换 context_ref 绕过。相同查询复用成功结果；短暂读失败由程序有界重试，pending 返回就绪状态指引。只修改表达时不重查。

合法的独立成功操作可组成 partial 并保存；失败操作回滚，依赖操作 skipped。全失败、无变化或非法页面不保存。Stage 6 程序级质检复核（`inspect_assembly` + 数值事实核验 + 组件/量级规则 + Schema）不通过时，程序仅回传有界诊断摘要，允许最多 2 轮基于最新 workVersion 的 `edit_page` 定向修复，严禁重跑 `query_data` 或重复 `compose_page`；超限降级为 `partial` 或显式披露缺口，不伪造成功。未知保存属于程序恢复，不能算一次“修复”重发。

程序可以验证字段、单位、组件形状、正文数值一致性、序列量级规则和页面协议，不能仅凭 Schema 证明业务叙述与布局质量。模型必须在提交前检查阅读顺序、指标关系、期间和局限；实际页面呈现需要集成应用的渲染验收。没有渲染证据时如实说明验证范围。

## 部署验收

本发布要求上下文提供方、持久化工作存储、计划授权、数据发现/DQE、Java 当前读取与条件保存、Relay 预览适配器全部接通。仅启动 MCP 或 list_tools 成功不算功能就绪。至少实际跑通：新建、标题修改、新增数据块、partial、外部修订变化、保存结果未知、预览失败后恢复，以及取消后的迟到结果隔离。

Skill 内只引用可随包读取的执行规则。维护者查看 Bundle 的 tool/README.md，按调用链定位实现与测试；生产接通情况以集成回执为准，本地替身通过不能替代它。
