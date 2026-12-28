# 机制：报告格式、单位与条件显隐（报告裁剪集 2/2）

> 绑定 Schema 真源：`packages/page/src/schema/{presentation,condition}.ts` 与 `packages/page/src/filters/filter-condition-sample.ts`

## 1. 数值格式与单位

- 指标卡、表格与柱/线图对未声明格式的普通数字默认采用 `number-2`（最多两位小数、去尾零、千分位）；需原样小数时显式声明 `number`。
- 基础货币单位的金额类度量应声明 `type: "money"` 与 `currency`（跟随页面币种，未传默认 `"CNY"`），运行时自动按中英文切换 `元/万/亿` 与 `¥/$/K/M/B`；已预缩放（`万元`/`亿元`）保留 `type: "number"` + `unit`，禁止二次缩放。
- 常用规范格式：`number-2`、`number-grouped`、`number-ungrouped`、`number-1`、`count-adaptive`、`cny-adaptive`、`usd-adaptive`、`percent-1`、`percent-adaptive-signed`、`points-1-signed`、`yoy-p-signed`。
- 禁止编造 `percent-1-signed`、`yoy-p`、`currency` 等不存在格式；双轴图表系列的结果字段必须声明 `unit`。

## 2. 条件显隐（`visibleWhen`）真值表

| 筛选类型 `filter.type` | 合法 `part` | 合法 `op` 与要点 |
| :--- | :--- | :--- |
| `dimension` | `values` | `containsAny` / `containsAll` / `isEmpty` / `isNotEmpty`（值必须是数组，**禁止 `part:"value"` 与 `eq`**） |
| `dimension` | `level` | 声明 `hierarchy` 时可用 `eq` / `ne` / `in` / `notIn` |
| `boolean` / `timePoint` / `search` | `value` | `eq` / `ne` / `in` / `notIn` |
| `timeRange` | `from` / `to` / `mode` | `mode` 仅限 `display:"period"` |
| `numberRange` | `from` / `to` | `eq` / `ne` / `gt` / `gte` / `lt` / `lte` |

```json mc-valid:condition
{ "filter": "biz-caliber", "part": "values", "op": "containsAny", "values": ["合同"] }
```

```json mc-invalid:condition expect=CONDITION_INVALID_FILTER_PART
{ "filter": "biz-caliber", "part": "value", "op": "eq", "value": "合同" }
```
