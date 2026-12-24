# 领域建模、包边界与部署形态

**表头参数初始化（[ADR-0130](../0130-table-header-parameters-seed-session-view.md)）：** 6.85 的 initialParam 仅声明实例初值，TableSession 拥有用户当前选择；allBehavior 显式区分全选值集合与不限。共享执行先归一化再检查组合成员，恢复空视图与清空不补初值，导出冻结当前视图。参数、视图和 DQE HTTP 形状不变；缺少视图证明的远程快照继续拒用。此条扩充0128，保持0108/0125约束。


> 聚合根只有「页面」；包按 DDD 分层命名；从 Node 平台迁到静态 Svelte + Java 页面资产 + Relay/Python 的目标形态。

**形式化架构的范围与门禁([ADR-0076](../0076-formal-architecture-contract-scope-and-enforcement.md))：** 用户确认以概念、关系、公理和操作语义检查设计自洽性，并通过模块、接口、执行环境和交付物映射验证实现符合性。第一版覆盖 #95 主干，提供声明、校验和架构图，不生成业务代码。模型规范与源码/构建事实分开；新增或扩大的违规阻断开发检查，既存违规精确登记退出条件和执行票，目标交付不允许旧代码混入的迁移豁免。`CONTEXT.md` 的当前术语真源身份不变；具体表达方式、维护来源与行为验证深度仍待模型草案收口，当前已接入[源码依赖门禁](../../agents/architecture-ratchet.md)，覆盖页面领域层、共享取数、引擎与组件库的循环及分层依赖；完整形式模型与构建产物映射仍待落实。

**人工搭建与旧链路隔离的后续裁决([ADR-0074](../0074-browser-component-building-and-isolated-legacy-baseline.md)，#102)：** 人工组件切换和沉淀的最小能力归页面搭建工作台，浏览器与 Python 同步支持全部可装配组件（当前十类），共享用例约束共同规则；AI 整页装配仍归 Python，搭建画布不接管文档与业务规则。旧服务链以完整仓库提交和固定 tag 保存为可复现历史基线，按需在仓外检出；主线完成活能力、客户端和契约生成解耦后移除相应旧实现，依赖可达性与实际构建产物共同验证隔离。旧基线不进入默认安装、开发、测试、构建或 CI，主线保留有来源的验收用例。生产门槛继续保留，但不再要求为等待它们而把旧代码留在主线。旧 Java 停止交付，旧适配器待新客户端验证后退场；`ioc-data-dev/` 退主线，页面资产与 DQE 仿真保留，顶层模板播种随模板库退场。#122–#125 已建立基线并完成主体解耦清理，以下早期条目须按此边界理解。

**平台侧边编辑器语义映射与治理（[ADR-0134](../0134-platform-inspector-semantic-mapping-and-governance.md)）：** 页面搭建工作台侧边检查器不再直读编译后 JSON Schema 反向猜测控件，也不在协议内嵌入 UI 提示，而是以 `z.registry()` 在 `@metriccanvas/page` 就地标注纯领域语义并经 `internal-design.ts` 导出 `ComponentFieldManifest`（不进入 `z.toJSONSchema()` 与公开契约面），`apps/platform` 经 `page-bridge.ts` 消费并承担全部 UI 映射。平台取消跨组件全局 `TIER2_COMPOSITE_KEYS`，按组件建立 `Record<keyof ComponentProps<T>, FieldBinding>` 五态编译期穷尽账本（`compiled` / `collection` / `custom` / `protected` / `hidden`）与 `Record<SemanticKind, ControlAdapter>` 确定性控件编译器，配套统一 `CollectionEditor` 集合钻取骨架、全字段往返矩阵、DOM 探针、覆盖率单向棘轮与 20 类 Kitchen-Sink 交互预算门禁；脱敏逃逸/瞬时撤回反证信号保留为默认关闭的可选端口。

**页面试验场的开发工具定位（[ADR-0075](../0075-page-playground-as-development-tool.md)，#102）：** 原 Canvas 应用更名为**页面试验场（Page Playground）**，目录 `apps/playground`、包名 `playground`。保留仓库页面浏览与 JSON 即时预览，移除旧平台 API 来源；按需启动和构建，不参加默认产品启动与交付，测试与类型检查继续覆盖。平台、搭建画布 `MetricCanvas` 与渲染引擎的职责不变。这补齐 ADR-0074 留给 #102 的去留单项，其余旧服务与静态化由 #125/#104 接续。**本节后文按原措辞提到的 `apps/canvas` 指的就是它**，历史 ADR 正文不改写。

**共享页面取数（[ADR-0105](../0105-shared-page-data-execution-and-initial-consumption.md)）：** 新增纯TS/JS交付物`@metriccanvas/data-execution`，依赖page，供引擎与Relay单次Node执行进程共用。局部修订下文0060/0061的Python-only执行依赖与0071的取数实现归属；不新增常驻Node服务，不迁移Python创作取数。页面定义、initial快照消费与展示计算仍按原职责区分。

**现行结论:** 领域层不建模传统业务实体,只有聚合根**页面**(0052 以前称"看板页面");包按 DDD 分层围绕这个聚合根命名(领域包 `page`、应用层 `runtime`、基础设施适配器 `data-gateway` 等),端口按意图命名、适配器按系统命名,依赖方向全部指向 `page`。词汇表历史上出现过的"页面规格"一等术语已降级为普通词"页面文档",序列化形态不占领域词汇位置。

**四项交付与线上执行归属（[ADR-0129](../0129-four-artifact-product-tools-and-relay-execution.md)）：** MC 交付资源、两份指南和无网络产品工具，确定性规则及同源生成仍归 MC；真实 MCP 装配、授权/查询、状态/CAS、Java 保存与程序产物交接归 Relay。稳定 facade、资源 ID 和版本化机器契约隔离内部重构，固定回归和整批切换保证普通升级可自动采用。此项修订下文 0060/0061 的交付及接线归属，不改变引擎/Java/local 独立安装职责；目标迁移尚未全部完成，实际状态见 Spec/执行台账。

**创作流程与版本术语硬切换([ADR-0090](../0090-authoring-flow-hard-cutover-and-version-vocabulary.md)):** 生产只保留一套平台页面创作流程和一套现行页面结构计划。结构计划、页面 Schema、Bundle 与外部 API 是不同版本序列；文档出现 v1/v2/v3 时必须标注所属序列。内容工具可提交平台草稿，Java 页面资产服务负责持久化与发布状态，Relay 负责会话检查点和产物交付；普通问数仍不自动落库。旧创作入口与候选提交链只能作为归档或迁移证据，不得作为生产 fallback。

部署目标已由 ADR-0060 改为静态 Svelte SPA + 外部 Java 页面资产服务 + Relay Skill-Play + Python FastMCP Tool：Java 拥有页面资产，Python 拥有确定性页面装配算法，Relay 拥有内网模型、Skill 与分析会话，生产不运行 Node 服务端。`apps/platform` 已成为纯前端 SPA（当前按 ADR-0093 使用普通 Svelte 与客户端 URL 路由），删除全部 `+server.ts`、server hook 与服务端生命周期/持久化依赖；页面资产客户端按 ADR-0070 直接消费提供方 `user-page-metadata` 接口。当前资产接线按 ADR-0080 使用单次保存和回执确认，历史精确读取不作为接入前置；真实部署载体及盘古接线仍需提供方验收。

ADR-0061 冻结了不等待真实 Relay 仓库的迁移边界:仓根自包含创作 Bundle 是锁步发布容器,内部的 Skill 与 Python Tool 是两个平级 Module,只通过 MCP Tool Interface 协作;Authoring contracts 只拥有 Page Build Spec 等 Skill↔Tool 接口,产品中立契约则由仓根 `contracts/metriccanvas` 承载,Bundle 携带摘要锁定的只读快照。FastMCP 只作为入站 Adapter,Fake 与 fixture 只属于 Test Harness。TypeScript/Zod 在迁移期单向导出 Page Schema、组件能力目录、错误闭集与共享向量,Python 运行时不加载 Node。模型只形成 Page Build Spec,DQE 查询、字段契约、组件选择、布局与当前页面协议由 Python 确定性派生。

ADR-0062 把 Java 页面资产落为仓根 `metriccanvas-page-assets/` 的第一方 Maven module 组(`model` / `service` / `bootstrap`),形状按"可被 `CDINL2DataBuilderService` 整体吸收"设计:挂 `cbcbi-parent`,包根 `com.huawei.cdi.pageassets`,MyBatis XML + Druid + MariaDB 驱动,Swagger 2.0 + `dfs-codegen` spec-first(作者文件在 Java,副本导出到 `contracts/metriccanvas/page-assets/`),Flyway 启动迁移且独立历史表,`/rest/cdi/{service}/v1/` 路径与 `X-Operator-Id` 作为 actorId,tar.gz + Docker 交付。有意分歧:JUnit 5、无 Redis(`GET_LOCK`)、`utf8mb4`、HTTP 状态语义信封。Java 完整复验页面(JSON Schema + 全部跨引用不变式,共享向量为门禁),`(operation, actorId, idempotencyKey)` 指纹幂等,固定锁序,首批不建发布/租约/审计表。**前端接线只接 `apps/platform`**:一个 Java HTTP Adapter 实现完整 `PageLifecycle`,四接口真实调用,其余返回 `NOT_SUPPORTED`;`apps/canvas` 定位为示例与参考宿主,只读 `pages/`。由此,ADR-0060 的"唯一产品界面、生产不运行 Node"指向的是 platform,"platform 去 Node 服务端"成为已登记、待单独裁决的必经轨道。

ADR-0063 用 Relay 与 DQE 的真实接口修正了创作期的四个前提:Relay 无 Run 概念,`source.relay` 改为 `{ sessionId?, runId?, skillVersion }` 且 `skillVersion` 由 Tool 从 `bundle.json` 提供;`build_page` 幂等键由 Tool 派生 `hash(pageId, baseRevisionId, canonical(spec))` 以吸收模型与 Planner 重试;Tool 以 sdist 交付供 Relay `uvx` stdio 拉起(修正 0061 "不发布 wheel");Relay 的 MCP 路径不传用户身份,第一阶段以 MCP config `env` 的服务态身份调 DQE——**这是对 0060 "不以后台身份替用户验真"的明确偏离**,收敛在 `IdentityPort` 后面,生产门禁是经 Relay Plugin `on_tool_execute_before` 注入按用户身份。DQE 只经 `CDINL2DataBuilderService` 的 `dsl/execute`,永不直连 Lab;元数据发现接受全量、执行按身份(放宽 0060 的按身份过滤);`metric_code` 只用于鉴权、DQE 用中文名的关系至此确认。当时的 Chat 调查是 WebSocket + `role_name`，现已不作为浏览器接线依据：按 [ADR-0077](../0077-pangu-dialogue-in-existing-workbench-and-ask-turn-outcomes.md) 使用盘古实例 API + adapter，受控 skill 字段和回调语义仍待 #106 实证。

ADR-0064 再把页面装配与持久化拆开:Python Authoring Core 的目标 Interface 是
`compose(PageBuildSpec) -> PageBuildArtifact`,不拥有 `PageAssetPort`;Relay 保存分析会话、
步骤事件与最新检查点,Svelte 只在用户显式沉淀时以平台身份调用 Java 页面资产 Interface。
Relay 当前会把 MCP 完整返回值送回模型,所以目标接线必须在 MCPToolProxy/observer seam 增加
双通道 Adapter:完整页面构建产物写 Relay 最新检查点并供 Svelte 按身份读取,模型只接收不含页面
文档和数据行的摘要。`compose_page` 在该 Adapter 完成前不得向真实模型开放。0063 的 Python
保存幂等键与取消后仍可能落修订因此退出目标架构,但身份、DQE 和 sdist 事实继续生效。

包边界方面,治理对象从"预定义指标"整体转为"可执行查询"后(见[数据获取与查询模型](./data-fetching-and-query-model.md)),配套的指标履约与目录发现包已确认为空壳并物理删除;当前 TypeScript 创作期一侧(`agent-runner`、`data-context`)按同一套 DDD 标准做了进一步收敛,`agent-runner` 解散进 `apps/platform`,`data-context` 并入 `packages/server/mcp`,并修正了一处因两个包各自定义同名 `DataContextProvider` 而产生的真元归一违规。该结构仍是迁移前代码的行为基线;目标形态不在 Java 或 Node 重建 Agent Runner,而由 Relay 承担 Agent 运行、Python Tool 承担页面装配、Java 承担页面资产治理。

表现层一侧随后按同一套判据做了包内收敛:`widgets` 的职责收紧为"页面组件的纯渲染实现",三组在包内零消费者、只服务包外的文件迁入 `runtime-ui`——快照态外壳 `WidgetHost`、筛选控件(职责表本就把"筛选控件"判给 `runtime-ui`,此前是实现与文档漂移)、以及只服务 AI 总结正文的 `SafeMarkdown`(迁入后 ADR-0019 的垂直组件目录首次完整)。`widgets/src` 同时从平铺改为按组件类型分目录,与 `page/src/schema/components/` 对齐;受控语义 HTML 在 `rankingDetailCard` 与 `text` 出现两个真实消费者后提升为共享 Module,Interface 只接收原始字符串,安全解析、失败关闭、节点渲染和颜色映射全部由其 Implementation 独占。**`aiSummary` 刻意不进 `widgets`**:它是生成型垂直组件,搬入会给纯渲染包引入 `runtime` 依赖与网络代码,`components/` 的完整性由"纯渲染"而非"schema 组件类型全集"定义。

来源:[ADR-0006](../0006-metadomain-layering-and-naming.md)、[ADR-0007](../0007-demote-spec-to-document-form.md)、[ADR-0004](../0004-git-storage-first-platform-later.md)、[ADR-0009](../0009-node-postgres-platform-beside-runtime.md)、[ADR-0023](../0023-remove-metric-fulfillment-and-catalog-packages.md)、[ADR-0024](../0024-converge-authoring-time-packages.md)、[ADR-0025](../0025-converge-runtime-presentation-packages.md)、[ADR-0029](../0029-share-controlled-semantic-html-rendering.md)、[ADR-0060](../0060-static-svelte-java-page-governance-relay-python-authoring.md)、[ADR-0061](../0061-self-contained-authoring-bundle-and-neutral-contract-export.md)、[ADR-0062](../0062-first-party-java-page-assets-module.md)、[ADR-0063](../0063-relay-dqe-facts-revise-authoring-boundaries.md)、[ADR-0064](../0064-agent-returns-page-artifact-relay-and-java-own-persistence.md)。

**创作与正式渲染的交付切口([ADR-0065](../0065-separate-metric-canvas-authoring-package.md))：** 创作覆盖层拆为独立包，对外组件名为 `MetricCanvas`，正式渲染使用 `RuntimeView`；创作包依赖渲染包，纯渲染的安装依赖与产物均不含创作专用代码。两种入口共用布局与渲染，文档、属性面板、保存和撤销历史仍由宿主管理。platform 一次性迁移并删除旧 `authoring` 参数与创作专用导出，不设兼容入口。该边界已由 #56 实现并完成专项回归，不再以 #55 的运行时会话提取为硬前置；包名、版本策略和跨包导出的公开契约由 #100 对账。本决策不重开 ADR-0060～0064 的目标架构。

**宿主与嵌入交付([ADR-0066](../0066-self-contained-rendering-engine-host-boundary.md))：** 引擎固定提供视觉呈现，宿主不指定字体、主题或其他样式。宿主获取并传入页面文档，提供数据网关并负责端点、凭据、登录恢复与重试；不新增页面仓储/身份端口。Svelte 使用 npm 入口，异构/普通 HTML 使用 JS 地址 + `mount`，`embed` 是包而非应用，不新增自定义元素、iframe 或引擎微前端协议。IOC 子应用与 platform 自行承担应用集成。embed 省略 `initialSearch` 时，在挂载或完整更新时读取当前 URL 的 search 和 hash 路由 query；同名 hash 键优先，显式值及空串优先，不自动订阅或回写 URL，不读取父窗口。`update` 为完整输入替换，运行依赖变化按原语义初始化；`filter-change` 只通知宿主，URL 同步可选且不得原样回灌重启会话。

**导航目标的新裁决([ADR-0067](../0067-url-navigation-with-explicit-parameter-bindings.md)，由 #109 / ADR-0068 实施）：** 页面声明绝对/相对 URL 与显式参数绑定，默认普通链接，宿主地址解析和点击接管不再必需。参数来源可以是当前行、当前页面参数、当前筛选值；内容提供方负责部署地址正确性。页面资产身份与修订归属保留，导航栈和回跳仍归应用。该目标部分取代 ADR-0048；下文提及 5.1 的 pageId 导航时描述的是已替换的历史实现，不是新的接入要求。#56 已交付且不重开，#100 对账公开 API，#103 最终验收依赖 #109。

**本地首版的替代边界([ADR-0069](../0069-local-boundary-substitutes-and-host-owned-credentials.md)，#99)：** 使用真实 Java HTTP 服务与已有内存存储，接受重启清空；页面校验、修订与幂等逻辑保持真实，不以 Node offline lifecycle 绕过 Java。DQE 沿用 HTTP 仿真，只承诺有依据的协议和明确测试场景，未知能力明确失败，不代表真实 DQE/MySQL 验收。所有宿主数据请求的头和相关 Cookie 由宿主决定，本仓不新增身份适配器或用户切换器，也不补默认用户；服务端既有必填项与权限校验保留。旧 scripted/lexical 模型仅作测试与迁移对照，公共 Chat 未接通时显示不可用，其删除时机由 #102 与 #107/#108 对账；不可用状态不能满足 #95/#104 的完整终点线。

**发布形态与公开面门禁([ADR-0071](../0071-four-release-artifacts-with-standalone-page-protocol.md)，#100)：** 渲染引擎按四个交付物锁步同版发布——`@metriccanvas/page`(协议/校验，无 Svelte) + `@metriccanvas/engine`(`runtime`+`widgets`+`runtime-ui`+`data-gateway` 收入一个包，另给 `./widgets`/`./ui`/`./dqe` 子路径) + `@metriccanvas/metric-canvas`(创作) + `@metriccanvas/embed`(JS 挂载，ESM+IIFE 自包含)。**页面协议必须独立成包**：服务端六包依赖 `page` 且不依赖任何渲染包，并入会让持久化与 MCP 包装上 ECharts 与 Svelte。`page` 主入口收窄为协议契约面并上快照门禁，组件属性类型移入 `./internal`；**组件属性类型不得迁往 `widgets`**——它们是 Zod schema 投影即协议本身，迁移会造成依赖成环并让三语言共享契约需 Svelte 包参与生成。`schemaVersion` 超区间不进 `ERROR_TYPES`(跨语言闭集无「引擎版本」概念)，走独立引擎级失败关闭通道。开发期查询明细实现移入 platform，不得随包发出。Svelte manifest 的 peer 区间保留 `>=5.29.0 <6`；2026-10-14 按用户决定移除 5.29.0 验证，门禁只验证锁文件安装的当前版本（见 [兼容性门禁](../../../tools/package-build/README.md)）；`runtime` 的虚假 Svelte peer 删除但不因此拆包。目录按交付物分组；`engine` 一名为词汇表已有词条「统一运行时(Runtime，又称渲染引擎)」的缩写，命名依据在裁决时即已就位(该 ADR 原先声称词条缺失并把补齐列为发包前置，已按 [ADR-0072](../0072-integrating-application-rename-and-authoring-render-time-split.md) 更正)。

**中性 UI 的第五交付物（[ADR-0102](../0102-independent-neutral-ui-with-unified-product-engineering.md)）：** `@metriccanvas/ui` 独立 SemVer，同仓共用 workspace、锁文件、构建与 CI；原四产品包继续锁步，产品精确消费已验收的 UI 组合。UI 不导入页面协议、引擎、图表、DQE 或资产，平台与引擎向下使用；固定 OS Theme 资源归控件，内容视觉仍归统一运行时。人工明确保存与本地保护分离，内部切换保留实例工作会话；服务缺口按真实能力限制，0080 的当前 Java 保证不被界面声明取代。

**领域语言的一次改名与一次澄清([ADR-0072](../0072-integrating-application-rename-and-authoring-render-time-split.md)，#95 同批)：** 「宿主」在本仓重载了三个意思，**只有「装载渲染引擎的应用」改称集成应用，英文保留 `Host`**；Java 宿主服务 `CDINL2DataBuilderService` 与包内技术容器(`WidgetHost`、「ECharts 宿主」)不在改名范围，代码标识符与 ADR 文件名零改动。改名范围限词汇表加七份活文档共 72 处，**ADR 正文与 `docs/plan/` 保留原措辞**，靠词条 `_Avoid_: 宿主（旧称）` 导航。**创作期与渲染期是一对对立时段，创作期同时容纳 AI 装配与人工页面搭建**——ADR-0043 的下钻对立与 ADR-0032 的「人机分工」是依据，因此 ADR-0065 的「创作包」「创作画布」用词全部成立。**问数不拆形态**：「一次性看数」与「用 AI 起页面」是同一次问数的两种结局，系统在沉淀之前分不出来，platform 收窄的是入口语义而非能力，问数留在 platform。「画布」一词归搭建画布，页面外框视觉面改称外观／底色。新增词条：创作期、渲染期、页面搭建、搭建画布、页面搭建工作台、平台、集成应用；「改版」立词条但进提议段——**该能力当前不存在**，建成前不得在设计中假定它已存在。

**Java 接入责任的新裁决([ADR-0070](../0070-consume-host-java-page-assets-api.md)，#105)：** Java 服务由外部宿主提供，本仓只负责接口消费与前端验证，不设计或实现 Java 服务。上文 ADR-0062 的第一方 Module 建设是历史背景；现有 Java 代码/旧 Swagger 不再自动充当宿主接口真源。POST/PUT/DELETE、资源身份、响应形状与 SLA 按提供方资料对接；本轮未确认的四项后端方案作废。接口资料缺口作为待确认事实，不猜能力，也不删除现有 Java 代码。

**平台 HTML 微前端与实例生命周期（[ADR-0093](../0093-platform-html-microfrontend-and-instance-lifecycle.md)）：** 平台在 `src/microfrontend` 实现 qiankun 生命周期，交付完整 HTML/UMD/CSS 静态目录；独立入口和嵌入入口共用普通 Svelte 与客户端 URL 路由。Kit 生产探针显示入口需适配且无销毁句柄、卸载残留全局路由监听，故采用交接文档允许的后备路径。门户拥有路径前缀、配置源与区域外 guard，平台拥有内部地址和取消离开后的视图一致性。配置每请求现读，token 刷新不重建；身份/目标变化使旧会话失效。页面资产服务、DQE、通知与对话按实例组装。卸载不保存、不重试未知写入，不迁移恢复记录。候选 qiankun 2.10.16 已用实际生产产物验证；目标门户与真实服务为 NOT_RUN。正式契约见 [`docs/host-contract.md`](../../host-contract.md)。

**[ADR-0073](../0073-static-platform-direct-access-with-injected-runtime-config.md) 保留的数据与身份通路：** 平台仍为静态浏览器应用，直连 Java 与 DQE，凭据由集成门户拥有，每请求现读，不自建登录或刷新重试。DQE 使用用户态 header token，服务端验证身份；Java 页面资产不要求 DQE 端点完整。application-runtime 与页面试验场保留全局包装。0073 的“不实现微前端协议”、只接受全局对象及不提供生命周期限制已被 0093 替换。

**独立部署接线（[ADR-0094](../0094-independent-platform-deployment-adapters.md)）：** 平台 GitHub 只维护通用微前端、实例服务与版本化契约；门户变量、鉴权映射、私有 SDK/补丁及部署配置归仓外独立项目。部署 Adapter 以经典脚本和固定平台静态产物组合，记录双方摘要，不深导入平台源码；配置订阅与显式整页重载模式各自有明确保证，不能凭部署 Adapter 存在推断真实服务已接通。

[ADR-0108](../0108-paged-join-and-unified-source-program.md) 将纯 compute/TableView、执行范围和 SourceProgram 收敛到 data-execution；引擎保留生命周期与公开快照发布，TableSession 持有提交状态，UI controller 持草稿和导出任务。共享包不得依赖 UI、widgets、Svelte、DOM 或文件编码；组合内部角色不新增稳定公开承诺。
