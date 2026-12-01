# 共享用数关联与受控换源

打开 Playground 的 `/pages/authoring-capabilities`。两张表共享 `sales`，都显示 CN=10.00、EU=20.00；独立对照表显示 CONTROL=999.00。所有行均为合成数据。页面显式使用 Dashboard，不包含创作报告或中间状态字段。

本地演示使用独立 Skill 的 Node 工具目录，不依赖 Python、仓库内运行时包或外部查询服务。在仓库根目录执行，替换 `--tools` 为实际已安装的 Skill `scripts` 目录，`--out-dir` 必须尚不存在：

```sh
node tools/fixtures/local-authoring-association/run-demo.mjs \
  --tools /absolute/path/to/metriccanvas-local-authoring/scripts \
  --page pages/capabilities/authoring/authoring-capabilities.json \
  --out-dir /tmp/authoring-analysis-rebind-demo
```

脚本先按完整原始字节建立报告，再显式提交需求、现有 `DataRequest`、结果记录和关联。虽只选 `sales-main` 阅读，报告仍覆盖 `sales-shared` 和独立对照。合成结果 CN=30.5、EU=40.25 用于核对普通换源，候选保留两个共享消费者的全部章节、列、格式与布局，独立来源保持。结果行不会写入报告或候选 `initial`；没有真实服务时候选查询不声称已执行。

输出目录包含 `draft-result.json`、`linked-result.json`、`candidate-result.json`、`candidate-page.json`、`duplicate-key-result.json` 及相应显式输入。检查最后一个失败结果：重复区域行键必须返回 `document: null`。脚本同时断言源文件字节未变、候选章节和独立来源未改。候选仅保存在新建演示目录，供审查，不写回原页。

原始文件摘要包含空白；同一页面 ID 的新字节、工作副本版本/绑定、材料、Schema 或用数位置变化都会使旧关联失效。图表或表格重排可保留语义 `useId`，当前 JSON pointer 仍重新核对。Node 定向测试覆盖这些拒绝边界，以及共享消费者篡改、辅助槽行键、独立置顶汇总、字段契约、粒度、周期、筛选和参数变化。

本场景证明本地合成页面呈现与纯产品候选生成。真实结果查找、权限、CAS、Java 保存、CI、部署和真实 Relay 接入需各自验收。详细操作边界见 [创作分析关联与受控换源](../../../../docs/page-metadata/authoring-analysis-rebind.md)。

---

# 创作期时间校验

完整页面：[authoring-capabilities.json](authoring-capabilities.json)。页面 id 与文件名一致，显式使用 `layout:"dashboard"`；Schema 6.82，无新增页面字段。

## 页面与浏览器操作

在集成工作树根目录启动 `pnpm dev:playground`，打开 `/pages/authoring-capabilities`，无需 URL 参数或 DQE 服务。页面使用既有 Dashboard 统一筛选栏展示日期和月份，正文通过文本筛选引用显示已应用值；`filterGroup` 只支持固定维度单选，不用于这两个时间点。

1. 初始日期为 `2020-01-01`，月份为 `2020-01`；正文的日期、月份与筛选一致。
2. 将日期选为 `2020-01-02` 并应用，正文日期同步变化，月份不变；再将月份选为 `2020-02`，正文月份同步变化。
3. 两个筛选均声明 `disableFuture:true`。正常渲染仍按执行环境当前时间限制未来输入；省略工具评估上下文不会改变旧渲染行为。

该页只使用静态日期声明和文本，没有页面数据源或查询。浏览器只证明控件、统一筛选状态及文本引用正常；页面不会自动执行下面的 Node 工具时区对照，也不展示伪造的工具回执。实际浏览器验收由主控在集成工作树执行。

## 同一页面的工具边界复现

以下步骤读取此页，复制候选后仅把 `/filters/0/default` 改为 `2027-01-01`，保留月份 `2020-01`。`evaluation` 只放在工具 `input` 中，绝不加入页面 JSON。该上下文由程序在创作轮次开始时冻结供给，模型不能覆盖；下例是显式固定输入的验收程序。

在仓库根目录设置已导出的四项根目录，然后调用其中稳定 facade（需要首次准备好的 Python/Node 环境；此步骤不构建、不安装依赖）：

```sh
export MC_RELEASE_ROOT=/absolute/path/to/four-artifact-release
python3 - <<'PY'
from copy import deepcopy
import json
import os
from pathlib import Path
import subprocess
import sys

page = json.loads(Path('pages/capabilities/authoring/authoring-capabilities.json').read_text())
candidate = deepcopy(page)
candidate['filters'][0]['default'] = '2027-01-01'
instant = '2026-12-31T16:30:00Z'
cases = [
    ('shanghai', {'instant': instant, 'timeZone': 'Asia/Shanghai'}, 'ok', 0),
    ('los-angeles', {'instant': instant, 'timeZone': 'America/Los_Angeles'}, 'error', 2),
    ('missing-context', None, 'error', 2),
    ('invalid-zone', {'instant': instant, 'timeZone': 'Not/AZone'}, 'error', 2),
]
for name, evaluation, status, exit_code in cases:
    value = {'document': candidate}
    if evaluation is not None:
        value['evaluation'] = evaluation
    request = {'format': 'metriccanvas-mc-request/1', 'requestId': name, 'input': value}
    result = subprocess.run(
        [sys.executable, '-B', str(Path(os.environ['MC_RELEASE_ROOT']) / 'mc-tool/cli.py'), 'invoke', 'page.validate'],
        input=json.dumps(request), capture_output=True, text=True, check=False)
    receipt = json.loads(result.stdout)
    assert result.returncode == exit_code, (name, result.stderr, receipt)
    assert receipt['status'] == status, (name, receipt)
    print(json.dumps({'case': name, 'status': receipt['status'], 'diagnostics': receipt['diagnostics']}, ensure_ascii=False))
assert page['filters'][0]['default'] == '2020-01-01'
PY
```

预期结果：

| 输入 | 可观察结果 |
|---|---|
| 同一 instant，`Asia/Shanghai` | 当地为 2027-01-01；候选通过，诊断为空 |
| 同一 instant，`America/Los_Angeles` | 当地为 2026-12-31；`SCHEMA_ERROR`，路径 `/filters/0/default`，消息“时间点不得晚于当前日期” |
| 缺少 evaluation | `EVALUATION_CONTEXT_REQUIRED`，路径 `/evaluation` |
| `timeZone:"Not/AZone"` | `INVALID_EVALUATION_CONTEXT`，路径 `/evaluation` |

可另将非法区替换为 `instant:"2026-12-31T16:30:00"`（无偏移）或非法日期，仍须返回 `INVALID_EVALUATION_CONTEXT`，不得用机器默认值补齐。将执行进程的 `TZ` 分别设为 UTC、Pacific/Honolulu 或 Asia/Tokyo，固定上述 instant＋业务 timeZone，输出诊断应保持完整同序；不得通过全局修改 Date/TZ 实现产品上下文。

## 证据边界

本页没有真实业务数据、查询、授权、保存或发布。产品静态校验、Node 仓外/跨时区检查与浏览器交互分开记录；这些结果不证明真实 Relay、Java、DQE、真实模型或部署完成。页面原文件始终保留 2020 初值。浏览器后的统一协议知识、local-authoring 和发行资源由主控从同一真源生成。

---

# 受控多槽与创作呈现

入口 `/pages/authoring-capabilities`，显式 Dashboard，全部为内联合成数据，不需要 URL 参数、DQE 或 Relay。按仓库 Playground 正常启动方式访问。

表格主槽为 a、b；辅助槽为 b、c。辅助槽按稳定 `region` 行键横向关联：a 的辅助度量为空，b 显示对应值，c 不生成新主行。列的字段所属槽各自明确，数据源行未预先合并。空辅槽、重复/非法行键、unknown/失败槽与查询分页窗口的正反例由同一受控装配测试覆盖，不用伪造页面错误混入日常演示。

下面的柱图、折线图复用 Tokens 字段 `compact-million-1`，原值为百万级 Tokens。检查数值轴、标签与 Tooltip 使用相同百万格式；表格继承同一字段默认格式。没有把原值改为“百万数”，页面使用既有通用格式枚举。

运行 `page.presentation` 的 `inspect` 可做无 DOM 的最终绑定适用检查；显式覆盖冲突由工具报告并保留。合法金额百万格式仍通过产品页面校验，此处“百万仅用于 Tokens”仅约束 AI 创作选择/纠错。

这是合成页面与纯产品行为证据，不证明真实查询、授权、保存、Relay 接收或部署成功。浏览器验收需由集成批记录真实入口/操作/结果；本文件的存在不代表已经浏览器验收。
