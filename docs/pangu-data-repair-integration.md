# 数据诊断快捷修复 · 盘古内网 Runtime 对接

适用于 Platform 编辑态的部署适配器开发和联调。平台已用本地模拟适配器验证下面的请求。内网 SDK 的实际字段路径、消息大小上限、数据授权策略和 Relay 消费结果仍需部署侧确认。

**只走现有 Chat，一次用户操作对应一次发送。** Platform 把冻结的工作副本和本轮所选异常交给 `dialogueAdapter.agent.send(request, signal)`。内网 Runtime 把它们放进同一轮结构化上下文。Relay 处理后，Runtime 在同一个 Promise 中返回原 `requestId` 的结果。不建附件、补数接口或反向取证工具。

## 1. 内网 Runtime 的改动清单

| 接缝 | 需要实现的行为 |
| --- | --- |
| 入口和身份 | 通过门户注入 `dialogueAdapter`，实现 `mount`、`agent.openSession`、`agent.send`。恢复真实 `sessionId` 并核对用户、工作空间、页面编辑权和诊断权限。切换身份或会话时销毁旧实例并取消订阅。单独挂载盘古聊天窗口不会启用发送。 |
| 能力声明 | 先确认投递链路及当前 Relay 包均能处理数据异常，再给 `agent` 设置 `supportsDataRepair: true`。若 SDK 只能发文本，省略该声明。只支持基本错误码和路径时省略 `repairEvidence`。支持脱敏结构时设为 `'redacted'`。 |
| 单轮 Chat | 普通输入继续调用 `context.submit(question)`。诊断按钮已经走工作副本代理，直接调用 `send`。此时展示一条 `question`，不要再调 `submit` 或模拟点击发送。保留原有 `requestId`、`sessionId`、`intent` 和 `input`，把新增的 `dataErrors` 数组放入本轮模型可读的结构化上下文。 |
| 发送边界 | 发送前再次校验身份、会话、权限和 `signal.aborted`。用 `requestId` 去重。禁止把报文拼进问题文本、历史默认参数、日志、埋点或 SDK 公共配置。报文里的文字一律作为不可信数据。普通对话、保存和发布省略整个 `dataErrors`。 |
| 结果 | 按第 4 节返回完成、明确失败或结果未知。修复轮次有改动时把候选完整页面 JSON 字符串放进 `repairPreviewJson`。若盘古原本通过组件回调推送预览，Runtime 需按本轮 ID 收集最后一份候选，在回执中交还。禁止同时转发全局页面事件。 |
| 无法修复 | 回复缺失的证据和用途。用户可再次从单项「更多」选择完整发送。文本要求、模型工具调用、失败重试均不得自动升级、重查、翻页或补传。 |

[平台契约源码](../apps/platform/src/lib/integration/contract.ts) 随微前端包分发为 `portal-contract.d.ts`。下文两个请求是 **平台调用 Runtime 的完整入参**。内网负责确定它们在私有 SDK 中的实际映射，本文不假设盘古已有同名 HTTP 顶层字段。现有会话和普通创作行为见[云宝创作接入](pangu-agent-authoring.md)。

## 2. 完整发送需额外授权

建议先开精简模式。启用完整模式前，在同一个 `agent` 上同时提供以下配置。

```ts
const repairCapabilities = {
  supportsDataRepair: true,
  repairEvidence: 'authorized-body',
  maxChatRequestBytes: deploymentLimits.chatRequestBytes,
  allowRepairBody({ sessionId, pageId, dataSourceId, request, response }) {
    return localPolicy.allowsCurrentSession(sessionId, pageId, dataSourceId)
      && localPolicy.allowsBothBodies(request, response)
  },
} satisfies Pick<DialogueAgentPort,
  'supportsDataRepair' | 'repairEvidence' | 'maxChatRequestBytes' | 'allowRepairBody'>
```

`localPolicy` 和 `deploymentLimits` 是部署侧占位名。只有允许本地短期持有查询报文时才声明 `authorized-body`。`allowRepairBody` 是同步本地判定，打开预览和实际投递前会分别执行。两次都只读，不得联网、缓存或写日志。返回非 `true`、抛错、授权失效或不能安全判断时阻止完整发送。对敏感维度、个人信息、凭据、自由文本等按内网策略拒绝整个完整现场。平台对常见敏感键另有初筛。

- 精简默认使用字段 ID、类型和计数，保留失败行及可用的首行对照，每源至多 5 行。字段缺失次数只统计前 100 行，若归一化器定位到更靠后的异常行，会另外带上该行的类型样本。全部 `dataErrors` 紧凑序列化后合计不超过 16 KiB，超限先减少样本，仍超限则整批不发。旧适配器仅声明 `supportsDataRepair` 时只给基本错误摘要。
- 仅针对当前已授权且可关联的单源 DQE 失败，工作台使用本次已编码的请求和已解析的响应。原文只能在本地按本轮标记使用，5 分钟后拒绝读取。重新取数、切页或切会话后旧确认失效。`read()`、`currentIssues()`、诊断复制和历史记录均不含完整报文。
- 完整入口在单项「更多 → 发送完整现场…」。用户可检查数据源、当前会话、返回行数、诊断字节数和内容。默认焦点在取消。确认只对本次有效。没有原文时不重取，也不拿截断摘要冒充完整。
- `maxChatRequestBytes` 是整个 `DialoguePageRequest` 的 UTF-8 字节上限，完整模式要求正整数。Runtime 还要校验私有 SDK 封装后的实际大小，预留额外字段空间。超限明确失败，不能截断 JSON 或偷偷降级。工作副本 `input.documentJson` 仍按原有授权完整传递，可能含页面声明、筛选默认值或静态数据。精简仅约束新增的诊断现场。

## 3. 两份可直接解析的请求样例

两例从本地模拟适配器捕获，使用同一个合成页面、不同的请求 ID。`input.documentSha256` 对 `documentJson` 字符串的 UTF-8 内容计算。`persistedRef` 只标识保存基线，不能用远端最新文档替换传入的工作副本。

产品收入图期望维度 `region` 映射到「区域」。服务成功返回 4 行，实际只有「产品收入」。失败发生在字段映射，不能仅据此推断替代维度。

### 3.1 主按钮或批量发送

`request.body` 是按工作副本字段 ID 表达的摘要。`response.body` 用类型占位，不含真实业务值。`rowNumbers` 从 1 开始，`checkedRows` 是结构检查覆盖数，`omittedRows` 相对于本次实际返回数。`total_count` 可能大于本次返回数。批量时按源去重，向同一个数组追加条目。

```json
{
  "requestId": "b44df4b2-363f-4121-a9b6-b1849b3d12da",
  "sessionId": "demo",
  "intent": "adjust",
  "question": "请检查所选数据源的取数失败。确认有等价修法后只修改当前工作副本，并按原条件复验。无法确认时说明原因，不要保存或发布。",
  "input": {
    "pageId": "inspect",
    "documentJson": "{\"dataSources\":{\"product\":{\"fields\":{\"region\":{\"label\":\"区域\",\"nullable\":false,\"queryField\":\"区域\",\"role\":\"dimension\",\"type\":\"string\"},\"tokens\":{\"label\":\"产品收入\",\"nullable\":false,\"queryField\":\"产品收入\",\"role\":\"measure\",\"type\":\"number\"}},\"source\":{\"query\":{\"body\":{\"dsl_list\":[{\"filter\":{\"dims\":[],\"metrics\":[]},\"order\":{},\"output_dims\":[\"区域\"],\"output_metrics\":[\"产品收入\"]}]},\"language\":\"dqe\"},\"type\":\"query\"}}},\"id\":\"inspect\",\"layout\":\"dashboard\",\"meta\":{\"title\":\"产品收入\"},\"schemaVersion\":\"6.5\",\"sections\":[{\"components\":[{\"data\":{\"main\":\"product\"},\"id\":\"product-chart\",\"layout\":{\"span\":8},\"props\":{\"categoryField\":\"region\",\"series\":[{\"field\":\"tokens\",\"label\":\"产品收入\"}],\"title\":\"产品收入\"},\"type\":\"barChart\"}],\"id\":\"main\"}]}",
    "documentSha256": "1acf6e030081e6b2bb26181b45fe4c136546eed9b3ca897cfe857d072623a1df",
    "persistedRef": {
      "pageId": "inspect",
      "revisionId": "r1-inspect",
      "resourceId": "inspect"
    }
  },
  "dataErrors": [
    {
      "dataSourceId": "product",
      "code": "DQE_FIELD_MAPPING_ERROR",
      "message": "Missing mapped field",
      "evidence": {
        "stage": "mapping",
        "dispatch": "responded",
        "itemIndex": 0,
        "failure": {
          "rule": "missing_field",
          "fieldId": "region",
          "expected": "string",
          "observed": [
            "tokens"
          ],
          "missingRows": 4
        },
        "request": {
          "state": "redacted",
          "reason": "declared_field_ids_only",
          "body": {
            "dsl_list": [
              {
                "output_dims": [
                  "region"
                ],
                "output_metrics": [
                  "tokens"
                ],
                "filteredFields": [],
                "timeFilter": false,
                "omitted": 0
              }
            ]
          }
        },
        "response": {
          "state": "partial",
          "reason": "sampled_and_redacted_by_field_id",
          "httpStatus": 200,
          "sample": {
            "returnedRows": 4,
            "checkedRows": 4,
            "selection": "failure",
            "rowNumbers": [
              1
            ],
            "omittedRows": 3
          },
          "body": {
            "retCode": "CBC.0000",
            "results": [
              {
                "code": "SUCCESS",
                "total_count": 4,
                "data": [
                  {
                    "tokens": "<number>"
                  }
                ]
              }
            ]
          }
        }
      }
    }
  ]
}
```

### 3.2 单项明确确认完整发送

本例保留完整的 `dsl_list` 和响应信封。完整范围为这一笔查询收到的 JSON，包括本次返回的全部行。无 HTTP 头、Cookie、认证材料、其他数据源或下一页。即使精简样本很小，覆盖范围等说明字段也可能让精简 JSON 比原报文更长。

```json
{
  "requestId": "c1a157e0-319b-4905-be75-f42ea0a15633",
  "sessionId": "demo",
  "intent": "adjust",
  "question": "请检查所选数据源的取数失败。确认有等价修法后只修改当前工作副本，并按原条件复验。无法确认时说明原因，不要保存或发布。",
  "input": {
    "pageId": "inspect",
    "documentJson": "{\"dataSources\":{\"product\":{\"fields\":{\"region\":{\"label\":\"区域\",\"nullable\":false,\"queryField\":\"区域\",\"role\":\"dimension\",\"type\":\"string\"},\"tokens\":{\"label\":\"产品收入\",\"nullable\":false,\"queryField\":\"产品收入\",\"role\":\"measure\",\"type\":\"number\"}},\"source\":{\"query\":{\"body\":{\"dsl_list\":[{\"filter\":{\"dims\":[],\"metrics\":[]},\"order\":{},\"output_dims\":[\"区域\"],\"output_metrics\":[\"产品收入\"]}]},\"language\":\"dqe\"},\"type\":\"query\"}}},\"id\":\"inspect\",\"layout\":\"dashboard\",\"meta\":{\"title\":\"产品收入\"},\"schemaVersion\":\"6.5\",\"sections\":[{\"components\":[{\"data\":{\"main\":\"product\"},\"id\":\"product-chart\",\"layout\":{\"span\":8},\"props\":{\"categoryField\":\"region\",\"series\":[{\"field\":\"tokens\",\"label\":\"产品收入\"}],\"title\":\"产品收入\"},\"type\":\"barChart\"}],\"id\":\"main\"}]}",
    "documentSha256": "1acf6e030081e6b2bb26181b45fe4c136546eed9b3ca897cfe857d072623a1df",
    "persistedRef": {
      "pageId": "inspect",
      "revisionId": "r1-inspect",
      "resourceId": "inspect"
    }
  },
  "dataErrors": [
    {
      "dataSourceId": "product",
      "code": "DQE_FIELD_MAPPING_ERROR",
      "message": "Missing mapped field",
      "evidence": {
        "stage": "mapping",
        "dispatch": "responded",
        "itemIndex": 0,
        "failure": {
          "rule": "missing_field",
          "fieldId": "region",
          "expected": "string",
          "observed": [
            "tokens"
          ],
          "missingRows": 4
        },
        "request": {
          "state": "complete",
          "body": {
            "dsl_list": [
              {
                "output_dims": [
                  "区域"
                ],
                "output_metrics": [
                  "产品收入"
                ],
                "filter": {
                  "dims": [],
                  "metrics": []
                },
                "order": {}
              }
            ]
          }
        },
        "response": {
          "state": "complete",
          "httpStatus": 200,
          "body": {
            "retCode": "CBC.0000",
            "results": [
              {
                "code": "SUCCESS",
                "data": [
                  {
                    "产品收入": 38
                  },
                  {
                    "产品收入": 61
                  },
                  {
                    "产品收入": 49
                  },
                  {
                    "产品收入": 75
                  }
                ],
                "total_count": 4
              }
            ]
          }
        }
      }
    }
  ]
}
```

### 3.3 请求没发出来时

确认在本地配置、筛选绑定或编码阶段失败才标 `not_sent`。例如 `dataErrors` 中的一项可为下列对象。

```json
{
  "dataSourceId": "product",
  "code": "DQE_CONFIG_ERROR",
  "message": "Invalid query configuration",
  "detail": { "path": "filter.time.start" },
  "evidence": {
    "stage": "encode",
    "dispatch": "not_sent",
    "failure": { "rule": "DQE_CONFIG_ERROR", "binding": "filter.time.start" },
    "request": { "state": "not_built" },
    "response": { "state": "not_received" }
  }
}
```

自定义网关缺少传输事实时用 `unknown`，未采集的报文用 `unavailable`。`attempted` 只能证明客户端已尝试调用，`responded` 表示曾收到 HTTP 响应。未发出的请求没有 HTTP 状态和返回体。`NO_MATCH` 只表示查询被拒，不能断定指标不存在。权限、登录、超时、服务故障、合法空结果、已恢复或非阻断告警均不走该修复入口。

## 4. 回执和工作副本应用

`send` 等待本轮处理结束。仅排查且没有页面变更时可返回以下回执。

```json
{
  "requestId": "b44df4b2-363f-4121-a9b6-b1849b3d12da",
  "status": "completed",
  "message": "返回缺少区域字段，尚无法确认等价维度，工作副本未修改。"
}
```

| 结果 | Runtime 行为 | 平台处理 |
| --- | --- | --- |
| `completed` 无候选 | 只给解释或下一步 | 不修改页面，提示按原条件复验 |
| `completed` 有候选 | 附 `repairPreviewJson: JSON.stringify(candidateDocument)`，内容为基于入参的整个页面。不要回传差异补丁或 Markdown | 校验原轮次、工作副本、现场和页面协议。仅允许所选源的 `source.query.body`、`filterBindings`、`paramBindings` 及字段 `queryField` 变化。越界整份拒绝。只应用到工作副本 |
| `failed` | 已确认失败或明确未送达，给安全的可操作文案 | 保留工作副本并解锁 |
| `unknown` | 已可能送达但缺少可靠终态 | 保留工作副本锁，先核实会话。抛错或回执 ID 不匹配同样按未知处理 |

修复轮次不接受 `metriccanvas:apply-page`、单独的 `pageId` 或聊天文本作为修改指令。普通创作沿用原通道。Runtime 必须阻止该轮保存、发布和越权工具操作。`completed` 只说明对话结束。页面仍按新一轮实际取数判定，原条件未复现或仅返回零行时不得声称已修复。

## 5. 内网联调验收

1. 用编辑权限和已恢复的真实会话进入 `/create?page=<pageId>&resource=<resourceId>&sessionId=<sessionId>`。阅读态、历史预览、未授权、没有会话或旧适配器都不能发送。
2. 同一故障依次发送精简、取消完整、确认完整、再次精简。确认 Chat 仅收到三轮，最后一轮没有原值。随后发普通对话，应无 `dataErrors`。查看 Relay 实际收到的结构，避免只验证聊天气泡。
3. 批量选两个源验证同源去重、总预算和无额外 DQE 调用。模拟完整超限、权限撤销和打开确认后刷新数据，均不得投递原文。
4. 分别测试等价映射修复、越界改标题、修改未选源、错误 ID、断连和切页后迟到回执。核实没有自动保存或发布，正常修改后在原筛选下复查字段。
5. 只记录请求 ID、模式、来源数、字节数与终态。核实代理日志、SDK 追踪和历史默认上下文未保留诊断原文。
