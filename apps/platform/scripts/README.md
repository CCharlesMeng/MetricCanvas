# 本地预置页面

仓库根执行 `pnpm dev:assets`，再打开平台的 `/manage`。浏览器通过同源相对路径访问页面资产，Vite 开发服务器代理到启动机器的 `127.0.0.1:8080`，因此也支持通过 IP 访问平台。资产服务只接受 `local-dev` / `developer-1` 开发身份，不改真实门户配置。

首次启动时，服务从 `pages/` 复制五个完整页面。已有本地存储时直接读取，不重新导入。

| 页面标识 | 初始状态 |
| --- | --- |
| `layout-cards-tabs-and-i18n` | 草稿 |
| `ioc-project-overview` | 草稿 |
| `tokens-report` | 已发布 |
| `flow-analysis-report` | 已发布 |
| `report-filters-and-queries` | 草稿 |

查询页面使用原始快照与现有 DQE 仿真。请同时运行 `pnpm dev:dqe`。

服务按顺序处理读取和写入。保存与删除先写临时文件并重命名，成功后更新内存中的记录。同一基线的重复保存会返回修订冲突。

页面修改保存在被 Git 忽略的 `.scratch/platform-page-assets/store.json`，重启继续保留。`pages` 原文件不改写。需要重置时先备份该本地文件，再移走它并重启服务；不要删浏览器中的未知保存或工作副本记录。

这是仅监听本机的开发夹具，支持现有目录分页/状态、当前记录读取、新建、明确保存及当前记录删除。历史目录为空，历史回退未实现；不证明真实 Java、独立发布副本或高级生命周期能力。

## 平台打包

`pack-microfrontend.mjs` 与 `pack-workbench-embed.mjs` 分别校验各自产物和入口。`pack-inputs.mjs` 共用版本与模式解析、文件枚举和源码摘要。调整参与摘要的源码范围时在该文件维护，并核对两种产物的 `release.json` 中 `sourceTreeSha256` 相同。
