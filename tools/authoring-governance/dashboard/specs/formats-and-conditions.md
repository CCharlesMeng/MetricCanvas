# 机制：格式、条件显隐与多语言（封闭集 3/4）

> 绑定 Schema 真源：`packages/page/src/schema/{presentation,condition,i18n}.ts` 与 `packages/page/src/filters/filter-condition-sample.ts`

## 1. 条件显隐（`visibleWhen` / `enabledWhen` / `rowVisibleWhen`）

- **全位置统一结构**：`section`、`sectionGroup`、组件、表格列、图表 `series`、按钮/动作均共用同一套 `Condition` 结构，**不存在“组件级与分区级格式不同”**。
- **筛选器类型 × `part` × `op` 唯一真值表（严禁把 `dimension` 写成 `part:"value"`）**：

| 筛选类型 `filter.type` | 合法 `part` | 前置条件 | 值类型 | 合法 `op` |
| :--- | :--- | :--- | :--- | :--- |
| `dimension` | `values` | 无 | `string[]` | `containsAny` / `containsAll` / `isEmpty` / `isNotEmpty`（**禁止 `eq`/`ne` 与标量 `value`**） |
| `dimension` | `level` | 声明了 `hierarchy` | `string` | `eq` / `ne` / `in` / `notIn` / `isNull` / `isNotNull` / `isEmpty` / `isNotEmpty` |
| `boolean` | `value` | 无 | `boolean` | `eq` / `ne` / `in` / `notIn` / `isNull` / `isNotNull` |
| `timePoint` | `value` | 无 | `string` | `eq` / `ne` / `in` / `notIn` / `isNull` / `isNotNull` / `isEmpty` / `isNotEmpty` |
| `search` | `value` | 无 | `string` | `eq` / `ne` / `in` / `notIn` / `isNull` / `isNotNull` / `isEmpty` / `isNotEmpty` |
| `timeRange` | `from` / `to` | 无 | `string` | `eq` / `ne` / `in` / `notIn` / `isNull` / `isNotNull` / `isEmpty` / `isNotEmpty` |
| `timeRange` | `mode` | `display:"period"` | `string` | `eq` / `ne` / `in` / `notIn`（取值 `year`/`quarter`/`month`/`last12Months`） |
| `numberRange` | `from` / `to` | 无 | `number` | `eq` / `ne` / `in` / `notIn` / `gt` / `gte` / `lt` / `lte` / `isNull` / `isNotNull` |

- **正例 1（维度筛选器按口径切显隐 + 组合条件 `all`）**：

```json mc-valid:condition
{"all":[{"filter":"biz-caliber","part":"values","op":"containsAny","values":["合同"]},{"filter":"region-hierarchy","part":"level","op":"eq","value":"geo"}]}
```

- **正例 2（布尔开关筛选器显隐）**：

```json mc-valid:condition
{"filter":"key-only","part":"value","op":"eq","value":true}
```

- **正例 3（表格行上下文条件 `rowVisibleWhen`，仅限完整本地源 + 声明 `rowKey`）**：

```json mc-valid:rowCondition
{"row":"amount","op":"gte","value":100}
```

- **反例 1（维度筛选器误写 `part:"value"` + `op:"eq"`）**：

```json mc-invalid:condition expect=CONDITION_INVALID_FILTER_PART
{"filter":"biz-caliber","part":"value","op":"eq","value":"合同"}
```

- **反例 2（`containsAny` 误传标量 `value` 而非数组 `values`）**：

```json mc-invalid:condition expect=/values
{"filter":"biz-caliber","part":"values","op":"containsAny","value":"合同"}
```

## 2. 数值格式与单位

- **默认精度与规范闭集**：指标卡、表格与柱/线图对未声明格式的普通数字默认采用 `number-2`（最多保留两位小数、去尾零、千分位）；需要保留完整原始小数时显式声明 `number`（或 `number-ungrouped`）。常用规范格式：`number-2`、`number-grouped`、`number-ungrouped`、`number-1`、`count-adaptive`、`cny-adaptive`、`usd-adaptive`、`percent-1`、`percent-adaptive-signed`、`points-1-signed`、`yoy-p-signed`。
- **金额类默认单位（万/亿与多语言自适应）**：基础货币单位（元/美元）的金额度量字段应声明 `type: "money"` 与 `currency`（按页面币种取值，未传币种默认 `"CNY"`），运行时自动启用 `cny-adaptive` / `usd-adaptive`，中文按量级展示 `元/万/亿`（或美元 `美元/K/M`），英文自动切换 `¥/$/K/M/B`；若字段已预缩放（如 `万元`/`亿元`），保留 `type: "number"` + `unit`，严禁二次缩放。
- **高频反例**：禁止编造不存在的格式名（如 `percent-1-signed`、`yoy-p`、`currency`、`integer`）；双轴图表系列绑定的度量字段必须在结果字段契约声明 `unit`。
- 币种切换依赖真实 CNY/USD 字段选择，不做前端汇率换算。
- **动态列标题拼币种（`textValueComposition`）**：`title` 等 `TextValue` 支持 `{"parts":[...,{"filter":"<filterId>"},...]}` 动态拼入筛选器当前显示值（切币种自动刷新表头）：

```json mc-valid:column
{"field":"amount","title":{"parts":["预签金额（",{"filter":"currency"},"）"]}}
```

## 3. 页面多语言（`i18n`）

- 顶层声明 `i18n: { defaultLocale: "zh-CN", locales: { "en-US": { messages: { "中文原文": "English" } } } }`。
- 英文环境由运行时自动处理非金额 K/M/B 换算、中文量词隐藏及动态标题语序重排，不改动查询与编码。
