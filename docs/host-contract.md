# 集成应用契约

MetricCanvas 统一运行时（渲染引擎）不拥有应用路由器、返回栈或面包屑，也不决定自己有多宽。直接调用引擎的应用拥有挂载容器的几何。IOC 微前端子应用和 platform 自行处理应用集成，单页嵌入不要求实现微前端协议。页面试验场是同一份契约的参考实现，不是生产环境的集成应用。

面包屑是集成应用的导航 UI。页面标题栏（`reportHeader`）是页面内容，由页面参数驱动。二者视觉上可以相邻，所有者不同。

## 接入与状态边界

[ADR-0066](adr/0066-self-contained-rendering-engine-host-boundary.md) 确认集成应用边界；[ADR-0067](adr/0067-url-navigation-with-explicit-parameter-bindings.md) 的 URL 导航已由 #109 实现，具体 6.0 协议见 [ADR-0068](adr/0068-plain-url-navigation-protocol.md)。

- Svelte/页面搭建类集成应用用 npm 入口；普通 HTML/异构集成应用通过 JS 地址加载预构建引擎，再 `mount(target, options)`，使用返回的 `update()`、`downloadReport()`、`downloadReportPdf()` 和 `destroy()`。`packages/embed` 提供 JS 挂载入口，构建与发包方式以 #100 为准。
- 引擎统一提供字体、颜色、间距等视觉呈现，集成应用不配置字体、主题或自定义 CSS。`--mc-*` 是实现细节。已有页面文档的受控布局与组件配置继续生效；现有系统字体回退不保证跨操作系统字体完全一致。
- JS 挂载入口的样式随产物注入 Shadow DOM。集成应用不依赖内部 DOM/类名；npm 入口亦不承诺能抵挡集成应用任意 CSS 覆盖。无需安装 shadcn-svelte 作为接入前置。
- 集成应用自行获取页面文档并处理获取失败/重试，再传 `document`；渲染入口不接 `PageRepository`。页面校验与运行期间的数据状态归引擎。
- 动态查询由集成应用提供 `dataGateway`。可用随引擎入口提供的 `createDqeGateway` 按端点配置构造；端点、请求凭据及其更新由集成应用负责，只有用到维度候选值时才需要相应能力。仅内联页面不必提供数据网关。真实身份、CORS 与生产接线由 #101/#3 对账。
- 取数失败通过现有数据错误语义报告；集成应用负责登录恢复及重试，引擎不增加身份端口，不承诺自动登录或无损恢复。凭据可在集成应用的网关内部更新，不必仅为刷新凭据替换整个网关对象。
- [ADR-0069](adr/0069-local-boundary-substitutes-and-host-owned-credentials.md) 明确所有数据请求的请求头与相关 Cookie 均由集成应用决定，覆盖集成应用向 DQE、页面资产和公共 Chat 发出的请求。本仓不新增开发身份适配器或用户切换器，不自行补默认用户或覆盖集成应用提供的凭据；Cookie 由浏览器按集成应用选择的请求策略处理。该边界不免除服务端必填字段与权限校验，具体接口与 CORS 接线由 #101/#105/#106 对账。
- `update(input)` 是完整运行输入替换，`document` 必填，省略的可选输入不会沿用旧值。文档、网关或初始查询串变化按既有语义初始化，不保证保留筛选与分页；同容器同时只允许一个实例，重复 `mount` 更新完整运行输入并返回原句柄，本次 `onEvent` 替换旧回调（省略则清除），普通 `update` 保留回调。同一容器须有一个生命周期所有者，任一共享句柄调用 `destroy` 都会销毁该实例。`destroy` 可重复调用，销毁后不能继续 `update`，容器可以重新挂载新实例。组件卸载仍须显式 `destroy`。
- Report 发出 `ready` 后，集成应用可以调用实例的 `downloadReport(options?)`（默认 2 倍 PNG 且直接复用当前页面已加载数据，可传 `{ format: 'pdf', scale?: 2 | 3 | 4, completeData?: boolean }` 或使用兼容入口 `downloadReportPdf()`），将当前已应用筛选下的整份报告保存为 PNG 或 PDF。global 接入也可以调用 `window.metric_canvas.downloadReport(target?, options?)`（兼容 `downloadReportPdf(target?)`），有多个挂载实例时传入挂载目标。页面可以省略下载按钮配置。调用方式和 Promise 语义见 [Embed 接入](../packages/embed/README.md#由集成应用触发-report-下载)。

## 实例数据诊断

- 独立 Platform 工作台及可编辑阅读页默认显示「数据诊断」。嵌入 Platform 显式授予 `runtime.permissions.canInspectData: true` 才启用。可选的 `runtime.onDataInspector(reader)` 必须返回注销函数。使用 [Embed](../packages/embed/README.md) 或直接挂载引擎时，每个授权实例单独创建 `createDataInspector()`，通过 `dataInspector` 传入。授权变化时撤销旧实例的订阅和读取器，销毁后释放引用。
- 面板可按组件、数据源和执行记录检索。点击数据源关联的组件可以回看绑定。工作台允许定位配置并进入数据源工作室。阅读和修订预览仅查看。试跑可在执行记录中按用途筛选。打开、关闭和复制均不重查。
- 组件视图默认展示全部组件，包含容器和未激活页签内的组件。编辑态可切换为只看选中组件。无直接绑定的组件单独标记。其余组件、数据源与执行记录共用通过、未通过、需留意、未判定四种结论。允许零行与合法空值通过检查。传入 `surface` 可在面板和当前页面间联动高亮。只有点击「在页面查看」才主动滚动画布。
- `read()` 提供当前来源、状态、字段摘要、依赖及历史的隔离副本。可用 `fieldLabels` 解释 `request` 和 `firstRowFields` 中已声明的字段标识。查询项的 `shape` 记录返回结构，`snapshotShape` 仅描述页面快照。最多检查前 100 行与 32 个声明字段，统计实际类型、缺失次数和空值次数。抽样仅作对照，筛选值和业务明细均省略。仅保留最近 100 条，超出时同时显示淘汰数量。单次字段摘要最多 32 项。取消、过期、恢复以及候选、试跑、导出记录不作为新的屏幕失败。
- `currentIssues()` 在无会话时返回 `undefined`，无当前直接失败时返回空数组。调用者可在确认文档、身份和读取轮次后包装为 `{ dataErrors: issues }`。若仍在加载或无法核对归属，应停止交接。每项仅有 `dataSourceId`、`code`、固定描述 `message` 和可选的 `detail.path` 或 `detail.upstreamCode`。不自动上传。现有 `data-error` 和登录处理保持不变。

- 可编辑工作副本可通过 [盘古 Runtime 对接](pangu-data-repair-integration.md) 显式启用修复。按当前失败标记 `issueToken(id)` 校验本轮归属，禁止持久化或向外发送标记。常规诊断读取权限不授予完整报文发送权。阅读、修订预览、历史记录和纯挂载适配器不投递。

## DQE 401 / 403 / 419 登录处理

JS `mount` / `update` 与 Svelte `RuntimeView` 接受可选 `onAuthRequired(event)`。集成应用只增加这个方法，既有 `createDqeGateway`、请求头和拦截器无需调整：

```ts
mount(target, {
  document,
  dataGateway,
  onAuthRequired: ({ status }) => app.goToLogin()
});
```

DQE HTTP 401、403、419 触发同一页面实例的失效处理：MC 先关闭请求入口、取消在途任务、丢弃迟到结果和清理自身页面缓存，再发送 `onEvent({type:'auth-required',status})` 并调用一次处理方法。其中 403 仍保留无权限的错误含义；本次集成策略选择退出页面，不将它归为会话过期。

未提供方法时只通知，继续既有查询错误处理，不终止页面；仅监听 onEvent 不启用整页失效。其他 HTTP 错误、网络失败、超时和取消不触发该方法。MC 不等待方法返回、不重试、不实现登录或默认跳转；方法与监听器抛错不会恢复页面或导致重复调用。

`update` 省略方法即移除，替换方法本身不重启查询。已经失效的实例不能经 update 恢复；登录后销毁并重新挂载，Svelte 创建新的 RuntimeView 实例，重新执行查询。MC 清理页面查询、候选、子表、详情、导出、呈现及本页 AI 总结缓存；集成应用自行拥有的缓存、凭据和浏览器存储由其处理方法管理，MC 不清空 localStorage 或 Cookie。

内置 DQE Adapter 在释放并发名额之前报告 HTTP 状态，阻止排队请求继续发送；页面内部包装为自定义网关的结构化 `detail.status` 提供兼容观察，并丢弃不响应取消的迟到结果。自定义网关未暴露结构化 HTTP 状态或隐藏在内部的队列/缓存，不能由 MC 推断或清理。集成应用使用内置 createDqeGateway 时无需增加接线。

可观察本地仿真入口 `/auth-required-review`，使用既有 `dqe-request-timeout` 页面声明，不新增页面 Schema。升级需复制完整运行时分发目录及 chunks，真实登录跳转和登录后返回由目标集成应用联调验收。

## 平台的运行配置注入

这一段与上面不同层：上面是渲染引擎对集成应用的要求，这一段是**平台**（第一方集成应用）对装载它的集成门户的要求。平台以纯前端静态产物部署，没有服务端可以藏凭据或代理请求，因此端点与凭据只能由门户在运行时给（[ADR-0073](adr/0073-static-platform-direct-access-with-injected-runtime-config.md)）。

微前端通过 `readConfig()` 每次读取以下配置；独立入口与页面试验场仍可使用 `globalThis.__METRICCANVAS__` 包装：

| 字段 | 说明 |
|---|---|
| `dqeEndpoint` | DQE 执行地址（DQE 查询时必填）。相对路径表示同源反代，绝对地址表示 CORS 直连，两种部署形态共用同一份产物 |
| `pageMetadataBaseUrl` | 页面元数据接口基址（页面资产读写时必填） |
| `cftk` | 可选，页面元数据与 DQE 请求的 `cftk` 头；每次请求现读，空值不发送 |
| `authToken` | 可选兼容/元数据字段，不参与前端鉴权校验，不再作为 `X-Auth-Token` 请求头发送 |
| `operatorId` | 可选兼容/元数据字段（本地工作副本作用域兜底为 `anonymous`），不再作为 `X-Operator-Id` 请求头发送 |
| `workspaceId` | 可选兼容/元数据字段（本地工作副本作用域兜底为 `default`），不再作为 `X-Workspace-Id` 请求头发送 |
| `env` / `userNo` / `userId` / `userName` | 可选运行元数据字段，无默认值，不参与前端鉴权校验 |
| `columnCandidatesMaxRows` | 可选正安全整数，表格列候选原始结果扫描上限，默认1000；更大范围须显式提高 |

归档内 `portal-contract.d.ts` 可直接供门户 TypeScript 使用，不依赖 npm 包或 Svelte 插件；可选可信创作扩展仍须对齐其程序契约；基础部署声明以泛型留出类型位置，当前不把仓内 AuthoringIntegration 深导入当成独立交付方式。AI 接线与完整声明分发需单列验收。微前端 props 的完整正式类型见 [`portal-config.ts`](../apps/platform/src/microfrontend/portal-config.ts)。读取源由门户转换，业务不读取门户变量；页面试验场的既有全局读取语义不变。

- **平台每次请求现读配置，不在前端维护或预检登录态。** `cftk` 与 Cookie 由集成门户与浏览器维护，请求层直接以 `credentials: 'include'` 发出请求（当前 `cftk` 存在时附带 `cftk` 请求头）。当后端返回 HTTP 401/419 或既有鉴权失败错误码时，统一调用集成门户传入的 `requestLogin?.()` 回调（同时保留 `onEvent({ code: 'login-required', ... })` 兼容通知），不做自动登录或刷新重试（ADR-0069 已定本仓不建登录体系）。
- **微应用仅保留普通卸载清理生命周期 `destroy()`。** 卸载时中止在途请求并级联清理工作会话、对话会话、查询缓存与提示队列，不维护前端身份比对状态机。
- **配置缺失时平台照常启动**，页面目录与内联页面仍可查看，缺对应服务端点（`dqeEndpoint` 或 `pageMetadataBaseUrl`）时在调用阶段明确报告集成应用未注入运行配置，不与网络失败混同。
- **平台提供 qiankun HTML 微前端及独立入口。** 业务保持实例化，生命周期适配集中在接入层（ADR-0093）。DQE 与 Java 页面资产需允许 `cftk` 请求头跨源并允许携带凭据，对账见 #3 / #105。

### 平台页面资产访问

页面元数据与 DQE 请求统一使用 `credentials: 'include'`（Fetch 对应 XHR 的 `withCredentials: true`），配置了 `cftk` 时同时发送 `cftk` 请求头，不再发送 `X-Auth-Token`、`X-Operator-Id`、`X-Workspace-Id`。Cookie 仍由浏览器按目标域、路径等限制选取；前端不能借此把只属于 `portal.example.com` 的 Cookie 发送给 `api.example.com`。

从 `https://portal.example.com:443` 直连 `https://api.example.com` 属于跨源请求。服务端需允许实际 Origin `https://portal.example.com`（默认 HTTPS 端口不包含在序列化 Origin 中），返回 `Access-Control-Allow-Credentials: true`，并在 OPTIONS 预检中允许 `cftk`、`Content-Type` 以及实际请求方法。携带凭据时 `Access-Control-Allow-Origin` 不能是 `*`。仅修改前端凭据设置不保证消除 CORS 错误。

本地 mock 运行配置：将 `apps/platform/.env.example` 复制为 `.env.local`，填写 `VITE_LOCAL_PAGE_METADATA_BASE_URL`、`VITE_LOCAL_CFTK` 及可选本地参数，重启开发服务。只在 DEV 入口生效，已有完整门户注入优先；生产仍由门户提供运行配置。本地模拟值可以验证头部发送，不能代替真实服务的有效凭据。现有 `/apply-page` 模拟入口使用内存数据，不发 HTTP 请求；联调请求头应使用普通工作台或页面目录。

平台的页面目录、页面详情、保存与更新共用当前实例的浏览器页面资产客户端。客户端每次请求现读 `pageMetadataBaseUrl` 与可选 `cftk`，不存在 Node 适配器或同源 `/api/pages` 回退。目录查询默认携带 `layout=dashboard`（支持 `report` | `dashboard`）；编辑态页面读取调用 `/query-page-metadata-for-edit?page_metadata_id=...`（当 `pageMetadataBaseUrl` 以 `/user-page-metadata` 结尾时自动剥离该段再拼接），支持仅凭 `resource`（`page_metadata_id`）读取并从响应提取 `page_id`；保存与自动保存更新（`PUT /user-page-metadata/{page_metadata_id}`，自动保存仅在已有持久化修订基线时触发）在请求体顶层携带与 `page_metadata_definition` 平级的 `layout: "dashboard"` 且不在 `page_metadata_definition` 内部携带 `layout`，读取回填时自动恢复文档 `layout`。缺少 `pageMetadataBaseUrl` 时以 `DQE_CONFIG_ERROR` 报告「集成应用未注入运行配置」。

当指定修订就是接口返回的当前修订时，平台客户端将其交给 `RuntimeView` 就地呈现。已确认接口尚未提供历史修订列表、历史详情或 diff；请求非当前修订时显式返回 `REVISION_NOT_FOUND`，不用当前内容伪装历史修订。Java 路径的 `dataContextVersion`、`createdBy` 或 `contentHash` 未提供时显示「接口未提供」，不在前端伪造。

### 平台挂载容器与样式

平台根节点 `.platform-app` 占满集成门户提供的宽度和高度；门户须给挂载节点明确的可用高度。独立入口 HTML 提供全页高度，应用外壳本身不使用视口单位，存活页面的响应式断点按平台容器宽度判断。内容区独立滚动，导航留在容器内原位；平台 token、字体和表单继承规则只作用于应用根节点及后代。

元数据抽屉与沉淀面板限制在同一根节点的定位和堆叠上下文内，只禁用平台内部背景交互，不锁定集成门户的 body、不使用浏览器顶层模态层；关闭或卸载会恢复背景与焦点。原有 pagehide 监听器仍随组件卸载清理。

### 平台应用路由前缀

平台以 `routeBase` 拥有路径段及其后代，例如 `/metrics` 匹配 `/metrics/create`、`/metrics/manage`，不匹配 `/metrics-other`。内部导航不重挂；正式创作入口为 `/create`，页面目录为 `/manage`，已保存内容阅读为 `/manage/pages/:pageId?resource=...`，阅读由路径决定，不要求 `reading=1`。已有页面编辑使用 `/create?resource=...`（不含 `page` 参数，兼容旧的 `?page=...` 链接并在解析出 `resource` 后收敛去掉 `page`），临时任务使用 `/create?task=...`；`new=1` 仅是明确新建意图，在地址提交前生成任务身份并移除。

旧 `/`、`/ask` 和 `/manage/pages/:pageId/edit` 入口统一转到 `/create` 并保留有效查询参数；尾斜杠和查询参数顺序统一规范化。路由解析与生成由平台路由模块拥有，根组件不再按旧入口或 `reading` 参数反复重定向。普通跨页下钻 URL 仅在明确属于平台前缀时接管。

点击、参数补齐和浏览器后退共享导航事务；guard 串行执行，后续意图使过期请求失效。异步补齐提交前核对原地址与导航版本，取消后退恢复原 URL 与视图；本实例拥有索引的历史条目同时恢复历史位置，其他实例或门户的历史条目不伪造本实例索引。内部切换隐藏工作台并停用其对话/创作入口，同时保留任务实例和工作副本。

恢复旧工作会话时仅规范化任务 URL 和目录 URL，保留任务 key、当前指针、目录滚动及焦点，不删除或重放工作副本和未决保存记录。任务 key 必须与 URL 中的任务或页面/资源身份一致；不一致记录停止恢复并保留原记录，不自动修补身份或循环跳转。迁移后的 `/create` 地址不能保证被旧平台版本读取，回退时须保留记录并使用兼容版本。

嵌入产物支持运行时前缀，资源相对 HTML entry 解析，不按业务 URL 拼接；不设置全局 `<base>`，标题由门户拥有。独立构建通过 `METRICCANVAS_BASE_PATH=/metriccanvas/ pnpm --filter platform build` 绑定静态资源和路由前缀。

### 平台 HTML 微前端契约

`pnpm --filter platform pack:microfrontend` 输出 `apps/platform/dist/microfrontend/` 和同级版本归档、SHA-256；独立构建仍在 `apps/platform/build/`，互不覆盖。`release.json` 包含候选版本、Git 基线、工作区修改标志、源码树 SHA-256 及各资源摘要。工作区产物的基线 SHA 不应冒充全部修改已提交的源码 SHA。

`pnpm --filter platform pack:microfrontend:debug` 输出独立的 `apps/platform/dist/microfrontend-debug/` 和 `metriccanvas-platform-<version>-debug.tar.gz`、SHA-256。调试包保持同一生产编译逻辑，开启统一运行时的控制台 warning，JS/CSS 不压缩，附带含 TS/Svelte 源内容的 JS source map。`release.json.profile` 区分 `production` 与 `debug`。`pack:microfrontend:all` 连续生成两种归档，目录互不覆盖。两种包均可用归档自带的部署组合脚本接入仓外 Adapter，调试时将门户 entry 指向组合后的调试目录即可；具体操作见 [平台打包与调试](platform-build.md)。

| props | 语义 |
|---|---|
| `routeBase` | 必填绝对路径前缀；门户按路径段激活 |
| `readConfig` | 必填，每请求返回当前配置或 null；不得固化初始凭据 |
| `subscribeConfig` | `(changed) => unsubscribe`，原地身份/配置变化时必填 |
| `configChanges` | 默认订阅模式；部署保证身份/目标变化整页重载时可显式设为 `reload` 并省略订阅 |
| `onEvent` | 可选，接收 `{code,message}`；code 为 `ready`、`login-required`，消息不含凭据 |
| `requestLogin` | 可选 `() => void`；当 DQE、页面资产或对话后端返回 HTTP 401/419 或既有鉴权失败错误码时触发，由集成门户处理登录恢复 |
| `registerLeaveGuard` | 可选 `(guard) => unregister`；guard 返回 boolean 或 Promise<boolean>；门户在区域外导航及浏览器后退提交前调用，取消时恢复 URL |
| `dialogueAdapter` | 可选，沿用 DialogueAdapter：mount(element, context?) 返回实例清理函数，可选 agent 保持真实会话与创作发送；显式注入优先，不能清理门户共享 SDK |
| `readPanguDeployment` | 可选同步函数，每次默认盘古适配器挂载时读取 `{resourceUrl, version}`；显式 dialogueAdapter 优先。只有未提供函数时才读取旧全局配置；函数返回 null/undefined 或抛错均不回退 |
| `authoring` | 可选，沿用可信创作 AuthoringIntegration；缺席时受控创作不可用，人工页面搭建不受阻 |

平台内部通知统一使用平台所在的 `window`，不通过门户 props 注入事件总线。发送方用 `window.dispatchEvent(new CustomEvent('metriccanvas:apply-page', { detail }))`：`detail: { previewJson }` 直接应用完整页面文档（对象或 JSON 字符串），`detail: { pageId }` 重新读取当前页面；两者同时提供时优先使用 `previewJson`。工作台仅在活动时处理应用通知，保留身份、受控操作及未保存工作检查，并在卸载时移除监听。`metriccanvas:draft-saved` 同样使用 `window`，仍须经过精确草稿读取与校验。

平台自带的盘古适配器使用 `pangu.instance(id).renderChat(...)` / `destroy()`。部署可通过 `props.readPanguDeployment` 注入自己的配置读取函数；旧的 `window.__METRICCANVAS_PANGU__ = {resourceUrl, version}` 入口继续兼容。函数在每次挂载时读取，不在 connect 或平台服务创建时执行；返回空值明确显示配置缺失，抛错显示固定的部署配置读取失败提示，不展示原始异常。它只提供资源地址和版本，不承载身份、凭据、SDK 等待或异步初始化。

所有默认适配器共享同一 document 的资源版本保护，注入读取函数不会绕过它；资源 URL 或版本变更仍须整页重载。此配置入口不增加对 `setChatConfig` 单例 SDK 的支持。单例 SDK、用户身份及登录恢复仍由部署侧 `dialogueAdapter` 完整实现；存在显式 adapter 时不执行 `readPanguDeployment`，不触发默认 SDK 加载。`currentUser`、`onLoginRequired` 不属于平台 props。迁移步骤、当前创作上下文保留及验收见[内网对话兼容同步方案](https://github.com/CCharlesMeng/MetricCanvas/blob/archive/pre-slimming-2026-12/docs/archive/plan-cleanup-2026-11-30/2026-10-16-intranet-dialogue-sync.md)。这次是部署契约 v1 的可选增量，旧接入不要求新增字段；旧平台不会消费该字段，先按方案做桥接再切换。

**默认交付：内部组合后的完整子应用包。** 原始平台归档是内部流水线的输入；若集成门户只提供 `appList/roleList`，直接注册原始包会因为缺少 `readConfig` 而失败。独立部署项目通过 `MetricCanvasDeploymentAdapter` 契约 v1 转换主应用已有 props/全局能力，提供上表中的标准配置。接线实现、私有 SDK 和环境配置由内部项目维护，平台只消费标准输入。

平台归档附带 `pack-deployment.mjs` 和 `compose-deployment.mjs`，内部流水线只需 Node.js 和 tar，无需克隆平台仓库或安装其依赖：

```sh
node /downloaded/platform/pack-deployment.mjs \
  /downloaded/platform \
  /private-adapter/dist/adapter.js \
  /private-release/metriccanvas-20260929-1
```

命令生成指定的新目录、同名 `.tar.gz` 和 `.tar.gz.sha256`。原平台包保持不变，组合目录记录平台和 Adapter 各自摘要；任何已有输出都不会被覆盖。若打包途中失败，已生成的目录或归档保留以便检查，重试使用新的输出路径。内部流水线另行记录 Adapter 源码提交，并在归档所在目录执行 `shasum -a 256 -c metriccanvas-20260929-1.tar.gz.sha256` 核对传输结果。

集成门户可继续从 `moduleInfoList` 直接注册，例如以下**合成示例**（地址、名称、容器和权限菜单记录均须按实际部署填写）：

```ts
// moduleInfoList 中的注册信息；entry 指向完整组合目录。
const moduleRegistration = {
  name: 'metriccanvas',
  entry: '/micro/metriccanvas/releases/20260929-1/index.html',
  container: '#metriccanvas-container',
  activeRule: '/metrics'
};
// 保持集成门户已有逻辑：注册前整体替换 props。
app.props = {appList: permittedApps, roleList: currentRoles};
```

Adapter 在平台脚本之前执行，只注册接线对象，在 mount 时才连接实例。不能依靠上述替换前的 `app.props` 保存配置；不能从 `appList/roleList` 猜 token、用户或工作空间。Adapter 显式提供与 `activeRule` 对齐的 `routeBase`，静态资源 `entry` 与业务路由前缀相互独立。内部须验证实际 loader 的激活规则，包括相邻前缀不会误激活。

集成门户若在 `afterMount` 初始化共享 SDK，平台 mount 及 Adapter connect 不得等待该初始化；后续能力按实际就绪通知接通。原地身份变化需真实通知；`reload` 只用于保证整页重载的部署。完整规则见 [部署维护边界](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/qiankun-platform/design-baseline/deployment-boundary.md)。

以下为主应用已能直接提供标准 props 时的注册示例（另一种接入方式，不在 platform 内另启主应用）：

```ts
registerMicroApps([{
  name: 'metriccanvas',
  entry: '/micro/metriccanvas/releases/1.0.0-rc.1/index.html',
  container: '#metriccanvas-container',
  activeRule: ({pathname}) => pathname === '/metrics' || pathname.startsWith('/metrics/'),
  props: {
    routeBase: '/metrics',
    readConfig: () => portal.readMetricCanvasConfig(),
    subscribeConfig: changed => portal.subscribeIdentityAndConfig(changed),
    registerLeaveGuard: guard => portal.router.registerRegionLeaveGuard('/metrics', guard),
    onEvent: event => {
      if (event.code === 'login-required') portal.requestLogin();
      if (event.code === 'session-invalidated') portal.schedulePlatformRemount();
    }
  }
}]);
```

`portal.*` 为门户提供的接线示意，须替换为真实实现。`ready` 只表示本地组件挂载完成，不表示 Java/DQE/AI 已就绪。挂载不等待业务网络；unmount 串行、可等待且幂等，取消请求、清理路由/事件订阅及组件，保留恢复记录。SDK 迟到挂载仍释放自己拥有的实例；提供方应保证 mount 有限返回。unmount 不承担离开确认，不保存、不发布，不保证撤回服务端已接受的写入；未知结果停止且不重试。

同一部署首版固定 Java/DQE 服务目标，端点变化仅用于使旧会话失效；**不承诺跨目标恢复隔离**。门户负责明确容器高度、区域外 guard、真实配置通知、CORS/CSP 与静态发布。部署先上传完整不可变版本目录再切 entry；回滚切回完整旧目录，并保留旧会话所需资源。深链接 `/metrics/...` 回退门户 HTML；`/micro/.../assets/*` 缺失必须 404，API 不回退 HTML。

候选验证：qiankun 2.10.16、Chromium 151；需要浏览器支持 AbortSignal.any、ResizeObserver 与现有渲染引擎能力。其他浏览器、目标门户与真实服务均不得从本地通过推断，详见 [实施验收](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/qiankun-platform/implementation.md)。

### 可嵌入工作台组件 SDK（远程加载）

当集成应用（如 OM）本身已是微前端子应用、且持有大量私有运行接缝（含 `appId`/`orgId` 请求头的 `dataGateway`、组织筛选树、重点名单、定稿日期、地图视口 `regionMap`、展示字典 `displayDictionaries`、导出权限与导出回调等）时，**禁止在子应用内再嵌套第二层 qiankun**。集成应用应改用平台输出的远程工作台组件 SDK（`pnpm --filter platform pack:embed`），与原 qiankun 微前端产物并行共存。

工作台 SDK 保留完整的左侧「创作 / 页面管理」导航栏、AI 对话与可视化画布，默认采用 `routingMode: 'memory'`（纯内存路由，不读写 `window.history`、不监听 `popstate`、不修改集成应用 `<title>`），样式使用 `.platform-app` 强作用域 Light DOM（兼容盘古等第三方对话 SDK）并默认随模块地址自动加载同目录 `metriccanvas-workbench.css`。

```ts
// OM 等集成应用通过远程静态 URL 动态加载，平台保持独立构建与发版：
const { mountWorkbench } = await import(
  'https://<platform-static>/workbench-embed/metriccanvas-workbench.es.js'
);

const workbench = await mountWorkbench(containerEl, {
  // 直接复用集成应用传给 @metriccanvas/embed 的同一套运行能力（无需抽离 OM bridge）：
  runtime: {
    dataGateway,          // 含 appId/orgId 请求头、组织树、重点名单、定稿日期、指标定义
    displayInputs,
    displayDictionaries,
    regionMap,
    permissions,
    exportHandler,
    aiSummary,
    onAuthRequired,
    locale,
  },
  // 平台页面资产与 AI 对话配置（集成应用已提供 runtime.dataGateway 时，readConfig 可省略 dqeEndpoint）：
  readConfig: () => ({
    pageMetadataBaseUrl,
    authToken,
    operatorId,
    workspaceId,
    cftk,
  }),
  dialogueAdapter,
  initialPath: '/create',
});

// 集成应用切换应用（appId/orgId）、权限或语种时原地热更新，不重挂工作台、不丢失未保存草稿：
workbench.updateRuntime(nextRuntimeBindings);

// 接入集成应用路由守卫（例如 Angular CanDeactivate）：
const allowed = await workbench.canLeave();

// 页面卸载时彻底清理 DOM、监听器与引用计数样式表：
await workbench.destroy();
```

- 集成应用同时传入 `runtime.dataGateway` 时，画布编辑态、草稿预览态、修订阅读态及发布评审预览统一使用该网关，确保平台预览态与集成应用正式挂载态行为一致；未传入时自动回退平台默认注入网关。
- 看板形态页面（`layout: "dashboard"`）在工作台预览与阅读容器中自动去掉外层内边距并交出满宽，与正式集成应用渲染几何一致。
- **在 qiankun 子应用内加载工作台 SDK 的注意事项**：
  - 优先使用浏览器原生 `import('https://.../metriccanvas-workbench.es.js')` 动态加载，它直接走浏览器原生 ESM 模块管线，不受 qiankun `<script>` 沙箱拦截影响且 `import.meta.url` 始终精确指向远程静态目录；
  - 若集成应用使用经典 `<script src=".../metriccanvas-workbench.global.js">` 且运行在 qiankun 沙箱下（`document.currentScript` 可能为 `null`），加载前设置 `window.__METRICCANVAS_WORKBENCH_BASE_URL__ = '<完整 global.js URL>'` 即可确保正确解析同目录 ESM 与 CSS；
  - qiankun 包裹容器默认高度为 `auto`，集成应用须保证工作台挂载容器具有明确高度（例如在子应用容器或路由视图上提供 `height: 100%` / `flex: 1`），并在子应用卸载（如 Angular `ngOnDestroy` / qiankun `unmount`）时调用 `await workbench.destroy()`。
- 如集成应用需要经典 `<script>` 加载，可加载同目录 `metriccanvas-workbench.global.js` 并等待 `await window.MetricCanvasWorkbench.ready` 后调用 `mountWorkbench`。打包清单见 [平台打包与调试](platform-build.md#工作台组件-sdk远程挂载产物)。

## DQE 查询项返回兼容

HTTP 与响应信封成功后，`results` 中 `code: "SUCCESS"` 的查询项按原规则消费；其他返回码（包括 `NO_PERMISSION`）只要 `data` 是非空数组，也继续归一化并交给统一运行时渲染。没有数据行的非成功查询项仍按原错误规则处理，维度候选值查询返回能力不可用。数据行、查询字段映射和总条数仍须通过各执行适配器的既有校验，HTTP 401/403 与失败信封仍失败。

## 筛选与 URL 的可选同步

运行时通过 `filter-change`（筛选）与 `tab-change`（活动页签）事件输出编码后的 `search`，集成应用自行选择是否同步 URL。参考方式替换当前 URL，避免每次筛选新增一条浏览历史；**不要把这次 URL 写入立即原样回灌 `update`**。实际切页或浏览器前进/后退恢复时，再传完整输入与初始查询串。查询串未编码的分页、排序与滚动位置不在恢复承诺内。

```js
function onEvent(event) {
  if (event.type !== 'filter-change' && event.type !== 'tab-change') return;
  const url = new URL(window.location.href);
  url.search = event.search; // 独立单页示例：集成应用自身的参数需由应用保留/合并。
  window.history.replaceState(window.history.state, '', url);
  // 本次不调用 runtime.update；引擎已经持有最新筛选状态。
}
```

## URL 导航

页面内容提供方声明 `href` 与可选 `query` 绑定，承担部署地址变化后的链接调整。相对地址按浏览器文档基址解析，不按引擎 JS 地址解析。无需 pageId 地址解析器或导航回调，链接默认按浏览器语义跳转。

动态参数可取当前行、当前页面参数或当前筛选值，只携带显式声明内容。普通值使用标准查询编码，多选重复键，范围与层级拆键；非空绑定覆盖同名键，缺值省略并保留基础地址中的值，其他查询键与 hash 保留。引擎不探测目标页面或预检其必填项。文本、表格链接和指标卡使用 anchor；图表直接点击内容，不增加提示框中的导航入口。

取消的是导航目标对 pageId 的依赖，页面资产身份和修订归属仍保留。导航栈、面包屑和来源恢复继续归应用。

## 集成应用必须交出宽度

页面外框几何由页面文档的 `layout` 决定，它是唯一真源（[ADR-0052](./adr/0052-dashboard-layout-form-backdrop-and-safe-area.md)）：

| `layout` | 页面期望的容器 |
|---|---|
| `report`（缺省） | 不敏感。页面自己定宽居中，集成应用给多宽都对 |
| `dashboard` | **挂载容器的可用宽度就是页面宽度。** 集成应用不得再加 `max-width` 或水平内边距 |

看板形态的页面在定宽容器里就是错的：满幅布局、铺底层与分区内的悬浮排布都按"页面拥有全部宽度"设计。门户若有统一的内容区宽度限制，渲染看板页时必须让这一页跳出该限制，或者不接受看板形态的页面。

运行时**不能**检测到集成应用违反了这一条：它只看到一个较窄的容器，并按该宽度正常渲染。因此这是集成应用侧的实现义务，没有运行时兜底。

`apps/playground` 的参考做法：正式路由的页面外框按 `layout` 切换，报表沿用定宽居中，看板去掉内边距并使用集成应用实际交付的全部可用宽度。1980px 是 IOC Page 的回归视口，不是集成应用固定的槽宽，也不会进入组件契约。顶栏、侧栏与菜单树仍归生产门户，不进入页面试验场的页面内容、`RuntimeView` 或 `packages/embed`。

Page Metadata 的结构仍然是 `Section → Component`，不存在中间业务实体。运行时仅为每个 Component 生成一个组件布局盒（`mc-component-box`），用来承接 `component.layout`、Grid 落位、创作态安装点和容器查询边界；它是 DOM / CSS 实现细节，不是 Page Metadata 层级。组件根节点只占满这个布局盒；跨组件比例只属于 Page Metadata 的 `columnTracks`，组件不得反向读取 Page id、布局形态或全局视口来推断自身宽度。

## 可选导航接管

`RuntimeView` 与 JS 挂载入口均接收可选的 `navigation`。`navigation.navigate(target)` 返回 `true` 表示集成应用已接管，否则继续默认导航。只拦截普通主键点击；修饰键与新标签操作保持浏览器语义。`onEvent` 是观察通知，不通过其返回值接管导航。

```js
const runtime = MetricCanvas.mount('#dashboard', {
  document: pageDocument,
  initialSearch: location.search.slice(1),
  navigation: {
    navigate(target) {
      const url = new URL(target.href, document.baseURI);
      if (!hostRouter.owns(url)) return false;
      hostRememberReturn(url, target.sourcePageId, target.sourceSearch);
      hostRouter.navigate(url);
      return true;
    }
  }
});
```

`navigate` 事件字段：`type: "navigate"`、完整目标 `href`、来源 `sourcePageId` 与来源查询串 `sourceSearch`。删除旧目标 `pageId/search` 和 `navigation.href()` 解析器。来源字段供集成应用记录返回路径，不用于解析目标地址。

IOC Region 初始化下钻的 `navigation.navigate(target)` 和 `navigate` 事件携带 `replace: true`。集成应用接管时，使用路由器的替换历史记录选项，并跳过来源返回记录。未接管时引擎调用 `location.replace()`。页头主动选择代表处和现有表格导航沿用普通历史记录。

集成应用实际切页、同页更换 URL 参数、浏览器前进/后退时，用完整 `update({ document, initialSearch, ... })` 重新初始化。`filter-change` 仅同步 URL 时不立即回灌；未编码的排序、分页和滚动位置不保证恢复。

用户从 IOC 页头选中代表处下钻后，如果同一运行实例先收到同一代表处的 URL 回传，且页面文档、修订及用数会话仍属于来源页，引擎保留来源页当前的筛选、内容显隐和结果。回传可使用标准 `rep-office`、旧版代表处 `region` 输入，或此次导航显式绑定到 Region 取值的参数。目标文档到达后，代表处参数用于初始化详情页。

## Embed 默认 URL 输入

Embed 的 `mount` 和完整 `update` 在省略 `initialSearch` 时自动读取当前 window 的 URL：合并 `location.search` 与 `#/...?...` / `#!/...?...` 路由查询串，同名键由 hash 路由整组覆盖，重复值保留；普通锚点不作为参数。显式 `initialSearch`（包括空串）优先且不再合并 URL，空串用于隔离集成应用 URL。只在挂载/更新时读取，不监听地址变化、不写 URL、不读取父窗口。参数解析、必需/单值校验与执行回执输入的权威性沿现行规则；直接使用 RuntimeView 时仍由集成应用传入 initialSearch。合成入口 `/pages/embed-url-params?account-name=合成账号甲` 及 embed 的 `examples/url-params.html`，不访问真实账号或 DQE。

## 查询串约定

| 输入 | 示例 |
|---|---|
| 页面参数 | `code=A001&month=2026-04`，按接收页声明转换类型 |
| 维度多选 | `region=SH&region=BJ` |
| 层级维度 | `region=SH-01&region.level=office` |
| 时间或数值范围 | `period.from=2026-04-01&period.to=2026-04-30` |
| 时间点、布尔、搜索 | `month=2026-04&active=false&search=cloud` |

页面参数键为其 id；筛选键缺省为 id（范围、层级有上述后缀），可通过筛选声明的 `urlParams` 显式映射成目标需要的 `value/from/to/level` 键名。未声明键保留并忽略。6.0 不解析旧的 `p:/d:/h:/t:/m:/b:/n:/s:` 前缀；旧文档与旧链接需要显式迁移。

## 页面试验场中的集成示例

IOC 页头 `props.back:true` 默认按浏览器可否后退显示并调用 `history.back()`；6.111 起 `false` 或省略隐藏。旧 `"auto"` 已废弃，兼容为 `true`，不再要求来源记录或 `navigation.returnContext.entryId`。自定义行为统一通过 `navigation.back`，提供函数即显示；旧 `returnContext.back` 不参与页头动作，`returnContext.label` 可保留为无障碍标签。静态导出不含按钮。

Playground 与 Platform 阅读页不再为 IOC 页头提供来源 URL 返回覆盖。后退遵循当前窗口的真实历史，包含其他页面与同页参数变化；Navigation API 不可用时回退到 `history.length>1`。Playground 在没有运行时返回页头的页面上仍可提供独立的来源链接；这不决定 IOC 返回按钮是否显示。公开的 `createBrowserDrillReturn` 与 `preserveNavigationEntry` 保留给已有自定义集成使用，使用它们不是 IOC 返回的前提。入口与操作见[返回按钮](../pages/capabilities/navigation/README.md#下钻详情页自动返回)。


6.1 的布局兼容读取与存量迁移见 [迁移说明](page-metadata/layout-migration.md)：旧 `layoutForm` 仅在文档输入边界接受，双字段同时出现拒绝，规范化后只写6.1 `layout`。先核验原始修订hash，再规范化；历史修订不原地重写。

## 报告完整导出

Report页头通过`pdfExport: {label?, filename?}`启用引擎内置PDF下载，与日期控件共用工具带；集成应用无需安装编码库，旧`withExportView`入口已移除。编码由内嵌Dedicated Worker执行，主线程分批准备DOM；集成应用浏览器支持Worker、ImageBitmap、OffscreenCanvas，并允许`worker-src blob:`。引擎重取捕获查询作用域内的完整数据、展开正文、移除日期输入、固定资源并在任务结束后清理。见 [内置下载与完整性边界](report-export.md)。


## 表格列候选值网关注入

表格列候选与页面维度取值域分开。DataGateway 可实现 `fetchColumnCandidates(request, diagnosticContext?, signal?, onProgress?)`；request 包含保留原查询定义及业务条件的生效查询、目标页面字段和查询字段、独立候选 search/offset/limit。返回 unavailable 或 candidates/totalCount；totalCount 必须是当前候选搜索范围的去重数量，单页长度与总数须一致，稳定值保留 string/number 类型，label 独立。对 offset 为0的读取，适配器可通过第四个参数交付已校验的累计去重候选，按发现顺序追加并保留前缀和显示名。该回调不能证明完整性。若已发布进度且最终成功，最后一次进度应覆盖全部匹配值，最终回执仍按规范排序提供该页和准确总数。只有最终回执进入共享结果缓存。旧适配器可沿用原签名。

平台和 Playground 的 `createInjectedDqeGateway` 已注册 `columnCandidates: {mode: 'fullQuery'}`。独立集成应用可在 `createDqeGateway` 使用同一配置，`batchSize` 可选、默认200；`maxRows` 可选、默认1000（最多5批）。两者必须为正安全整数，批次不超过剩余扫描预算。平台注入源（门户 `readConfig()` 或独立入口 `__METRICCANVAS__`）可通过 `columnCandidatesMaxRows: 2000` 显式提高上限，每次候选读取现读；独立网关使用 `columnCandidates: {mode: "fullQuery", maxRows: 2000}`。该配置只控制候选，既有表格分页不变。每批调用同一网关的 fetchData，复用原查询编码、端点、身份头、并发、取消和诊断；保留全部输出指标和维度，前端按目标页面字段去重。原始结果 total_count 与去重候选 totalCount 分别计算；首批拿到准确总数后，实际候选原始行域（保留业务 TopN）若超出上限，返回 `DQE_CANDIDATE_LIMIT_EXCEEDED`，停止后续批次并提示缩小筛选范围或显式提高上限，不返回部分候选；校验通过的批次可先发布去重进度，验证完整性后发布准确总数及最终候选分页。超时和传输错误可在当前菜单暂留已验证的单项，权限和完整性错误会撤回暂存结果。此方式按完整结果传输数据，未命中候选页缓存时重新读取，不要求 DQE 支持 DISTINCT，也不宣称跨批事务快照。

预加载由运行时按可见性、完成绘制和空闲时机触发，执行优先级不写入页面JSON或DQE业务条件。后台读取串行，主查询及显式菜单请求优先；主查询可取消在途候选并释放执行位置，取消信号传给同一网关。候选快照与主数据快照分开，候选等待/失败不参与整表loading门禁。只复用同一生效作用域的候选页或在途请求；身份与权限约束仍沿用原集成会话。

有专用去重能力的部署仍可提供 encodeColumnCandidates（优先于 fullQuery），输入上述受控请求，返回 query、valueField 及可选 labelField。query 必须按真实 DQE 契约编码，保留原业务查询粒度、权限链路及固定窗口，并映射候选字段；不得仅改输出维度就宣称已实现聚合后去重。独立网关未配置任一方式时不发候选 HTTP 请求，显示能力不可用；配置函数不放入页面 JSON。两条路径沿用既有 NO_PERMISSION 非空数据消费规则，完整性另验。参数示例与真实服务验证边界见[DQE 说明](https://github.com/CCharlesMeng/MetricCanvas/blob/archive/pre-slimming-2026-12/docs/archive/plan-cleanup-2026-11-30/table-column-candidates/dqe-handoff.md)。

## Operation Map Region 接入

Schema 6.91 的 IOC Header 可显式声明 `regionFilter`。标准层级与候选路由由引擎拥有，集成应用只在创建数据网关时安装一次 Adapter，随后所有此类页面复用接线：

```ts
import { mount, withOperationMapRegion } from '@metriccanvas/embed';

const dataGateway = withOperationMapRegion(existingGateway, {
  async fetchRegionCandidates(request, { signal }) {
    // 现有组织桥接负责身份、权限及完整组织树；返回 FilterCandidatesResult。
    return operationMap.fetchFilterCandidates(request, { signal });
  }
});
const handle = mount('#dashboard', { document: pageDocument, dataGateway });
```

`operationMap` 为集成应用已存在的桥接对象，不是引擎新增的全局变量。Adapter 接收标准 `FilterCandidatesRequest`，只路由 `filterId:"region"` 及 `geo-pc-code` / `region-dept-code` / `rep-office-code`；返回带 `level`、中文业务 `value`、显示 `label` 和 `parent` 的完整候选树，或现有 denied/unconfigured/unavailable 状态。请求取消须传到上游；成功回执在提交前再次核对取消。“全球”节点及父引用由封装统一规范，其他值不从 label 猜测。其他筛选及业务查询继续使用原数据网关。

页面只写 `{ "id":"region-control", "type":"regionFilter" }`，不再复制 Region 定义；业务 `filterBindings.region` 仍保留原字段映射。现有 `initialSearch`、URL 和选择事件接线不变，不新增实时同步或默认全球选择。尚未安装 Adapter 的页面沿用既有候选能力缺失诊断；封装不会制造候选或跨权限回退。合成验收 `/pages/ioc-header-controls`，真实接口须在集成应用验证。

组织地理资料、页面覆盖、数据来源及操作验收见[Operation Map 地图实施交接](operation-map-geography.md)。

## Operation Map 地图视口接入

集成应用可在 `mount` 或 `RuntimeView` 注入可选的 `regionMap`，与 `withOperationMapRegion` 候选接线独立。

```ts
import { mount, type RegionMapAdapter } from '@metriccanvas/embed';

const regionMap: RegionMapAdapter = {
  async resolveViewport({ level, value, basemap }, { signal }) {
    return hostMapData.viewport({ level, value, basemap }, { signal });
  }
};
mount('#dashboard', { document, dataGateway, regionMap });
```

`level` 为 `region-dept` 或 `office`，`value` 为当前授权候选的业务值，`basemap` 为引擎实际选择的 `world` 或 `china`。回执为 `{ center: [longitude, latitude], zoom }`，中心经纬度有效范围分别为 ±180°、±90°，缩放为有限正值，以请求底图为基准。无匹配返回 `undefined`。集成应用向上游传递取消信号，负责业务组织映射与参数发布。引擎隔离迟到回执、校验回执并应用视口，缺失、无效或失败时保留默认视角。切换全球恢复默认视角。

启用后，标准 IOC Region 地图的显式写入动作及地区部内代表处地图点击依据当前候选树接入页头选择。代表处地图通过已声明的 `codeField` 与 `parentField` 读取组织值与父级。地图资料只影响地图呈现，业务查询继续按现有筛选绑定。可用 `packages/embed/examples/ioc-region-map.html` 查看独立合成集成应用。

## 通用展示字典接入

Schema 6.145 起，集成应用可在 `mount` / `handle.update`（或 `RuntimeView`）全局注入可选参数 `displayDictionaries`（`Record<string, Readonly<Record<string, string>> | ((value: string | number) => string | undefined)>`），按通用字典标识注册静态映射或纯函数转换器：

```ts
import { mount, type DisplayDictionaries } from '@metriccanvas/embed';

const displayDictionaries: DisplayDictionaries = {
  'region-dept-short': (value) =>
    String(value) === '中国地区部' ? '中国区' : String(value).replace(/地区部$/, ''),
  'rep-office-short': (value) => String(value).replace(/代表处$/, ''),
};
mount('#dashboard', { document, dataGateway, displayDictionaries });
```

只有页面在字段 `defaultFormat` 或组件绑定 `format` 中显式声明 `{"type":"dictionary","id":"..."}` 时才会消费对应字典；未声明该格式的页面不受影响，集成应用无需按页面分支判断。字典仅用于展示与导出（Excel / PDF / PNG），不改写原始行值、行键、点击回写与 DQE 查询；未命中、异常或空白返回均安全回退原值。详见 [展示字典格式](page-metadata/field-bindings-and-formats.md#dictionary-format) 与 [OM 展示字典接入 Handoff](integrations/om-display-dictionaries-handoff.md)。

## 通用命名排序表接入

Schema 6.150 起，集成应用可在 `mount` / `handle.update`（或 `RuntimeView`）全局注入可选参数 `sortOrders`（`Readonly<Record<string, readonly (string | number)[] | ((value: string | number) => number | undefined)>>`），按命名排序 ID 注册有序数组或纯排名函数：

```ts
import { mount, type SortOrders } from '@metriccanvas/embed';

const sortOrders: SortOrders = {
  'region-dept': ['中国地区部', '亚太地区部', '欧洲地区部'],
  'risk-level': ['高风险', '中风险', '低风险'],
};
mount('#dashboard', { document, dataGateway, sortOrders });
```

只有表格在 `props.defaultSort` 中显式声明 `{"field":"...","order":"..."}` 时才会消费对应排序表；未声明的表格不受影响。对于带标准 IOC `region` 筛选的页面，即使集成应用未显式传入 `sortOrders`，引擎也会为 `"region-dept"` 与 `"rep-office"` 自动桥接 `withOperationMapRegion` 返回的 `region` 候选树顺序；若集成应用同时传入同名 `sortOrders`，则以集成应用传入优先。`handle.update({ sortOrders })` 支持运行期热更新，不重置会话或重查 DQE；Excel / PDF / PNG 导出前自动冻结当前排序表以保证与屏幕一致。详见[命名自定义顺序默认排序](page-metadata/components/table.md#local-default-sort-order)。

## 通用命名集合行过滤接入

Schema 6.151 起，集成应用可在 `mount` / `handle.update`（或 `RuntimeView`）全局注入可选参数 `valueSets`（`Readonly<Record<string, readonly (string | number)[] | ((value: string | number) => boolean)>>`），按命名集合 ID 注册白名单数组或纯成员判断函数：

```ts
import { mount, type ValueSets } from '@metriccanvas/embed';

const valueSets: ValueSets = {
  'region-dept': ['中国地区部', '亚太地区部', '欧洲地区部'],
  'active-product-lines': (value) => value !== '已下线产品线',
};
mount('#dashboard', { document, dataGateway, valueSets });
```

只有完整本地结果数据源显式声明 `rowFilter: [{"field":"...","in":"..."}]` 时才会消费对应集合；未声明的数据源与页面不受影响（非默认行为）。对于带标准 IOC `region` 页头的页面，即使集成应用未显式传入 `valueSets`，引擎也会为 `"region-dept"`（排除 `"全球"` 与禁用项）与 `"rep-office"`（排除禁用项）自动桥接 `withOperationMapRegion` 返回的 `region` 候选树，同时作用于共享该数据源的表格、地图（`mapChart`）与导出；集成应用显式传入同名 `valueSets` 时优先。页头候选加载期间保持骨架防闪烁；若候选接口失败、为空或自定义 ID 未注册，引擎安全降级保留全部源数据。`handle.update({ valueSets })` 支持运行期热更新，不重置会话或重查 DQE；Excel / PDF / PNG 导出前自动冻结当前集合。详见[数据源命名集合行过滤](page-metadata/data-sources.md#data-source-row-filter)。

## 定稿日期查询

6.120 页面支持结构先呈现、相关查询等待异步时间条件；旧页面保持原初始化路径。Dashboard 期间筛选声明 `default.finalizationName` 时，明确输入的月份也要等待定稿日期校验。端口及字段映射沿用下述约定。

页面配置 `filters[].default.finalizationName` 后，引擎通过数据网关执行固定的统一截止表查询；查询定义只配置一次。6.120 页面按浏览器当地自然日复用完整成功结果。缓存未命中的页面独立发起查询和处理超时、取消。旧页面保持每实例独立查询。集成应用提供经确认的 DQE 请求体及外部字段映射，端点与身份沿用已有网关。

```ts
const dataGateway = createDqeGateway({
  endpoint,
  finalizationSource: {
    body: verifiedFinalizationQueryBody,
    nameField: '定稿名称',
    dateField: '截止日期',
    timeoutMs: 5000
  }
});
```

`body` 是标准 `{dsl_list:[固定查询项]}`，应返回完整记录组，不能依赖待初始化的页面筛选或带分页窗口。字段名以实际结果为准；网关映射后的name为字符串、date为YYYY-MM-DD。引擎查询独立超时默认5秒，超时会取消这次请求，保留页面的当前日期回退。自定义 RuntimeDataGateway 可以直接提供同名 `finalizationSource` 配置，继续实现 fetchData；无需新增查询方法。embed 通过既有 dataGateway 输入接入。

Platform 的 `readConfig()` 与独立入口运行配置可提供同形的 finalizationSource；createInjectedDqeGateway 在每次请求时现读端点与可选 `cftk`，并以 `[dqeEndpoint]` 作为缓存作用域标识。Node取数入口支持 DqeGatewayConfig.finalizationSource；CLI由部署环境的 `METRICCANVAS_FINALIZATION_SOURCE` JSON 提供，不从页面读取端点或凭据。

6.119 及更早页面先取得定稿日期，再应用导航输入或有效执行快照。6.120 起先呈现页面结构，月模式的明确输入在缓存命中或定稿查询返回后校验并应用，其他合法明确期间可先应用。无配置、查询失败或查不到名称时沿用当前日期规则，业务查询根据已应用筛选和当前权限执行。完整声明、期间适配与下钻窗口见[定稿日期默认值](page-metadata/filters.md#定稿日期默认值6104)。

内置网关可从 `createDqeGateway` 的端点和标准身份请求头（`X-Operator-Id`、`X-Workspace-Id`、`X-Auth-Token`）识别认证上下文。使用自定义传输时，可以在同一网关配置中提供 `finalizationCacheIdentity`，包含端点及认证会话、用户和工作区的稳定标识。引擎对该上下文和固定查询配置计算摘要，浏览器仅保存摘要键及完整返回的名称和日期。缺少可信认证上下文、浏览器存储或摘要能力时，复用同一数据网关会话的内存缓存。

身份、租户或权限上下文变化时更新或重建所用网关会话。HTTP 登录失效时清除当前缓存。完整成功的结果可在同源页面或重新挂载时使用。跨日后的首次请求重新读取，由用户在已打开的页面上继续决定所选期间。
