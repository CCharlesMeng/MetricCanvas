# MetricCanvas（指标画布）

MetricCanvas 是以页面为核心资产的 AI 原生数据分析与可视化平台。页面使用领域 DSL 声明数据源、筛选状态、内容分区、组件和交互，统一运行时负责查询执行、状态管理与渲染。

## 核心模型

```text
页面创作
业务需求
  → 数据上下文
  → DQE 查询定义或 inline 静态数据
  → 页面
  → 校验与预览
  → 页面修订
  → 人工确认发布

页面运行
发布修订
  → 统一运行时
  ├─ inline → 数据快照
  └─ query  → 数据网关 → DQE → 数据快照
  ├─ 数据快照 → 组件数据槽 → 纯渲染组件
  └─ 数据快照 → AI 总结组件 → AI 总结快照 → 纯渲染 View
```

页面协议当前作者版本以 [`packages/page/src/version.ts`](./packages/page/src/version.ts) 的 `versionPolicy.current` 为唯一真源，可读范围与专题说明见 [PAGE-METADATA.md](PAGE-METADATA.md) 与 [页面参数专题](docs/page-parameters.md)。页面顶层结构示意为：

```json
{
  "schemaVersion": "<current>",
  "layout": "dashboard",
  "id": "page-id",
  "meta": {},
  "dataSources": {},
  "filters": [],
  "sections": []
}
```

## 数据模式

| 模式 | 说明 |
|---|---|
| `inline` | 静态数据行保存在页面文档中 |
| `query` | 统一运行时通过数据网关执行 DQE 查询 |
| `mixed` | 同一页面包含静态数据源和查询数据源 |

两类页面数据源都声明完整结果字段契约。查询数据源使用 `queryField` 把稳定页面字段映射到 DQE 输出字段。

## 快速开始

安装依赖：

```bash
pnpm install
```

启动 Platform 与 DQE Sim：

```bash
pnpm dev
```

按需启动页面试验场与 DQE Sim（仓库页面联调）：

```bash
pnpm dev:dqe
```

默认地址：

| 服务 | 地址 |
|---|---|
| 页面试验场（按需） | `http://127.0.0.1:5173` |
| Platform（Mac / Linux） | `https://127.0.0.1:5174`（也可用 `https://localhost:5174`） |
| Platform（Windows） | `https://local.cloudbu.huawei.com`（443） |
| DQE Sim | `http://127.0.0.1:18228/rest/cdi/cdinl2databuilderservice/v1/dsl/execute` |

Platform 根据操作系统自动选择上述域名与端口，统一使用 `pnpm dev:platform` 启动。
Windows 的域名解析与证书信任由开发者自行配置；Platform 使用开发自签名 HTTPS 证书。
页面试验场与 DQE Sim 默认监听 `0.0.0.0`，可使用启动机器的 IP 访问。

同时启动三个服务：一个终端运行 `pnpm dev:dqe`，另一个运行 `pnpm dev:platform`。
Platform 本地调试时，将 `/rest/cdi/cdinl2databuilderservice/` 前缀下的所有请求
代理到 `https://ioc.cloudbu.huawei.com`，保留原始路径与查询参数，并将请求 Host 改为目标域名。
页面试验场的 DQE 请求仍代理到本机 DQE Sim；`DQE_SIM_PORT` 可修改仿真端口，
页面试验场启动时也需设置相同的值。Platform 的 `/api/ai/conversations/` 请求仍使用本机 DQE Sim。

Windows 连接 gray 时，两个应用均可在各自 `.env.local` 配置开关、CFTK 和可选 Cookie；Cookie 仅由 Vite 代理发往上游。配置与操作见 [Playground](apps/playground/README.md#windows-本地连接-gray-cloudioc) 和 [Platform](apps/platform/README.md)。两端 gray 模式均占用 443，须择一启动。

## 常用命令

```bash
pnpm verify:fast  # 快速治理门禁（lint + hygiene:check + architecture:check + docs:check）
pnpm lint         # ESLint + R10 代码静态检查（修复用 pnpm lint:fix）
pnpm verify hygiene # 仓库卫生门禁（单文件 ≤1MB 与 docs/evidence 路径约束）
pnpm verify architecture # 源码包级循环与跨层依赖门禁
pnpm validate     # 递归校验 pages/**/*.json
pnpm test         # 自动化测试（按包定向跑用 test:page / test:data-execution / test:engine / test:platform / test:playground）
pnpm design:facts # 重新抽取设计稿字面量(docs/design-facts/)
pnpm check        # 各包 TypeScript 与 Svelte 检查(pnpm -r check)
pnpm build        # 构建引擎交付物与 Platform
pnpm build:packages # 单独构建 ui、data-execution、page、engine、metric-canvas
pnpm verify packages # 检查实际 tarball 的入口、声明和组件
pnpm dev:playground   # 按需启动页面试验场
pnpm build:playground # 按需构建页面试验场
pnpm test:embed   # 嵌入运行时浏览器测试
pnpm svg:optimize /path/to/image.svg # 按需生成 SVG 优化副本
```

SVG 优化的参数、体积报告与应用方式见 [SVG 优化工具](docs/svg-optimization.md)。

## 最小仅内联页面

以下示例展示最小仅内联页面结构；新建页面时 `schemaVersion` 写 `packages/page/src/version.ts` 中 `versionPolicy.current` 对应的当前作者版本（兼容读取版本由 `supportedVersions()` 定义）：

```json
{
  "schemaVersion": "<current>",
  "layout": "dashboard",
  "id": "hello-revenue",
  "dataSources": {
    "overview": {
      "fields": {
        "revenue": {
          "type": "number",
          "role": "measure",
          "label": "成交总额",
          "unit": "元",
          "nullable": false,
          "defaultFormat": "number-grouped"
        }
      },
      "source": {
        "type": "inline",
        "rows": [
          {
            "revenue": 128600
          }
        ]
      }
    }
  },
  "sections": [
    {
      "id": "overview",
      "components": [
        {
          "id": "revenue-card",
          "type": "metricCard",
          "layout": {
            "span": 4
          },
          "data": {
            "main": "overview"
          },
          "props": {
            "rows": [
              {
                "label": "成交总额",
                "valueField": "revenue"
              }
            ]
          }
        }
      ]
    }
  ]
}
```

完整页面协议见 [PAGE-METADATA.md](./PAGE-METADATA.md)。

## 仓库结构

`packages/` 包含面向集成应用的交付物包与仓内共用基础包；`application-runtime` 是平台与页面试验场共用的私有配置模块。旧 TypeScript 页面生命周期、Postgres 持久化与 Java 适配器已退出主线，页面资产由外部 Java 服务持有（[ADR-0071](./docs/adr/0071-four-release-artifacts-with-standalone-page-protocol.md)）。各包依赖方向、边界门禁与改动定位见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

仓内直接消费源码，无需预构建；`pnpm pack` 将发布入口写成 `dist` 中的 JS、组件和类型声明。构建与打包门禁见 [引擎交付物构建](./tools/package-build/README.md)。

| 路径 | 职责 |
|---|---|
| `packages/page/` | **交付物**（`@metriccanvas/page`）：页面协议、类型、JSON Schema、校验器、版本策略与能力推导 |
| `packages/data-execution/` | **交付物**（`@metriccanvas/data-execution`）：共享取数编排、条件/定稿/候选准备、组合查询与 DQE 协议执行（含 Node CLI） |
| `packages/ui/` | **基础组件库**（`@metriccanvas/ui`）：底层 UI 原语组件，供渲染组件与页面交互控件共用 |
| `packages/engine/` | **交付物**（`@metriccanvas/engine`）：渲染引擎，下列子目录收入同一个包 |
| `packages/engine/runtime/` | 页面数据编排、导航意图和筛选状态 |
| `packages/engine/widgets/` | 纯渲染组件 |
| `packages/engine/runtime-ui/` | 正式渲染入口 `RuntimeView`、共享渲染主体与布局 |
| `packages/engine/runtime-ui/src/ai-summary/` | AI 总结垂直组件 Module 与私有 SSE Adapter |
| `packages/engine/data-gateway/` | 面向浏览器的 DQE 数据网关 |
| [`packages/metric-canvas/`](./packages/metric-canvas/README.md) | **交付物**（`@metriccanvas/metric-canvas`）：独立创作组件 `MetricCanvas`，选中、拖拽和编辑意图回传 |
| `packages/embed/` | **交付物**（`@metriccanvas/embed`）：浏览器嵌入产物（ES / global 入口与 Shadow DOM 挂载） |
| `packages/application-runtime/` | 平台与页面试验场共用的私有运行配置读取器，不对外发布 |
| `apps/playground/` | 页面试验场：开发态仓库页面浏览与 JSON 即时预览 |
| `apps/platform/` | 页面搭建与管理 |
| `tools/dqe-sim/` | DQE HTTP 仿真 |
| `tools/design-facts/` | 设计稿字面量抽取 |
| `pages/` | 页面示例与能力验收场景 |
| `docs/design-facts/` | 设计稿字面量取证产物(设计稿本身不随仓交付) |

旧对话、会话存储、MCP、模板库及其播种、旧 Java 源码、TypeScript 页面生命周期、Postgres 持久化、compose 与纵切命令已退出主线。完整历史见 [固定基线](https://github.com/CCharlesMeng/MetricCanvas/blob/09a7815c965bce921c2ef50202fa727ba9a8e705/docs/evidence/2026-09-08-legacy-baseline.md)。Platform 已是静态 SPA，目录、详情、保存和更新由浏览器直接消费外部 Java 页面资产接口；未确认的历史修订与差异能力显式不可用。

公共 Chat 尚未接通，问数入口显示不可用。页面目录中的已保存页面可打开页面搭建工作台，进行十类组件切换、文档编辑、布局、保存和当前修订预览。本版不提供历史修订、发布治理、模板与 ACL 界面；上方发布模型描述治理目标，保存修订不等于人工确认发布。

## 文档入口

| 文档 | 内容 |
|---|---|
| [文档导航](./docs/README.md) | 按任务选择现行协议、接入说明、执行待办和历史依据 |
| [新人代码导读与本地调试手册](./docs/onboarding.md) | 端到端代码走读、本地多服务启动与高频排障手册 |
| [代码架构与维护者指南](./ARCHITECTURE.md) | 包职责、依赖方向、自动化门禁、改动决策树与快速验证矩阵 |
| [产品目标与边界](./docs/product-vision.md) | 产品定位、能力和非目标 |
| [领域词汇表](./CONTEXT.md) | 当前领域术语 |
| [页面协议](./PAGE-METADATA.md) | 协议概览、版本边界、模块参考与专题导航（演进记录见 [changelog](./docs/changelog/page-metadata.md)） |
| [页面参数与筛选](./docs/page-parameters.md) | 分层参数、顶部时间筛选、期间文字、窗口与旧数组兼容 |
| [级联查询](./docs/cascading-queries.md) | 查询结果绑定、执行顺序及完整声明示例 |
| [报告导出与PDF下载](./docs/report-export.md) | 集成应用公共方法、下载范围与编码接线 |
| [数据上下文 Schema 元数据](./docs/schema-metadata.md) | 创作期 Schema 元数据规则 |
| [整体解决方案](./docs/solution.md) | 当前架构和模块职责 |
| [页面构建流程](./docs/page-building-process.md) | 从需求到发布的业务工作流 |
| [创作 Agent 架构](./metriccanvas-authoring/ARCHITECTURE.md) | Relay、Skill、Python Tool、外部 Adapter 与维护定位 |
| [运行态架构](./docs/runtime-architecture.md) | 页面加载、查询和渲染 |
| [嵌入运行时](./packages/embed/README.md) | 浏览器接入契约 |
| [架构决策记录](./docs/adr/README.md) | ADR 基线入口:速查表给每份 ADR 的当前状态,[主题页](./docs/adr/topics/)按问题域聚合现行结论;原始决策记录见 `docs/adr/000N-*.md` |
| [在执行中的计划](./docs/plan/README.md) | 还在做的计划,以及过程文档四层寿命的判据 |
| [证据附件](./docs/evidence/README.md) | 被 ADR 正文或代码当论据引用的报告与基线 |
| [归档](./docs/archive/README.md) | 已收口批次,每个批次一页结论页;探索时默认不读 |
