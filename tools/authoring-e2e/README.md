# 无 Relay 环境下的本地轻量化三层端到端验收环

无需线上 Relay 平台即可在本仓离线闭环验证瘦身后的 `report` / `dashboard` 四项包、同源确定性算子链路、模型 A/B 对比与真实渲染引擎交互。

## 三层架构

| 层级 | 脚本 / 入口 | 验收范围 |
| :--- | :--- | :--- |
| **Layer 1（确定性工具链离线回放，0 模型秒级）** | `tools/authoring-e2e/layer1_replay.py` | 本地 `schema-metadata` + Mock DQE 串跑完整 `report` 链路（`content.read` → `query.prepare` → `results.normalize.v2` → `page.compose.v2` → `page.edit.v2` → `page.presentation` → `page.validate` → `page.lint`）与 `dashboard` 复杂表链路（4 类 `table.scaffold` + `scan`/`project`/`parameters`/`presentation`/`validate`/`lint`/`upgrade` + 负例拦截） |
| **Layer 2（轻量 Mini-Relay 本地 Agent A/B 评测）** | `tools/authoring-e2e/layer2_mini_relay.py` + `ab_cases.json`（18 条口语用例） | 暴露与线上同形的 `read_mc_content` / `invoke_mc_tool` / `mock_dqe_query` 三工具；支持 `--driver script` 零成本离线通道验证与 `--driver openai` 接入任意 OpenAI 兼容模型 API 对比旧包 vs 新包（首轮通过率、修复轮次、读取字节、Token、耗时） |
| **Layer 3（Playground + Playwright 渲染交互验收）** | `apps/playground/tests/core/authoring-governed-e2e.browser.ts` | 将治理 L1 页面与 `table.scaffold` 生成的多指标联查表喂入正式渲染引擎 + 仿真 DQE，无头浏览器验收地图/折线/仪表盘/排行/报告渲染，以及表格搜索、排序、列条件显隐与后端查询分页交互 |

## 常用运行命令

```sh
# Layer 1 离线回放与单测
python3 tools/authoring-e2e/layer1_replay.py
python3 -m unittest tools/authoring-e2e/test_layer1_replay.py tools/authoring-e2e/test_layer2_mini_relay.py

# Layer 2 真实模型 A/B 对比（示例：对比旧包 dist/relay-all 与新包 dist/relay-dashboard）
EVAL_API_BASE="https://api.example.com/v1" EVAL_API_KEY="..." EVAL_MODEL="..." \
  python3 tools/authoring-e2e/layer2_mini_relay.py \
    --pack-a dist/relay-all --pack-b dist/relay-dashboard \
    --profile dashboard --driver openai --output .scratch/ab-report.json

# Layer 3 无头浏览器渲染交互验收
pnpm --filter playground exec playwright test tests/core/authoring-governed-e2e.browser.ts
```
