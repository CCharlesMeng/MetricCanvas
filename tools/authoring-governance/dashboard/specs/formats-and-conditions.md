# 机制：格式、条件显隐与多语言（封闭集 3/4）

> 绑定 Schema 真源：`packages/page/src/schema/{presentation,condition,i18n}.ts`

## 1. 数值格式与单位

- 常用规范格式：`number-grouped`、`number-ungrouped`、`number-1`、`count-adaptive`、`cny-adaptive`、`usd-adaptive`、`percent-1`、`percent-adaptive-signed`、`points-1-signed`、`yoy-p-signed`。
- 禁止编造不存在的格式名（如 `percent-1-signed`、`yoy-p`）；带双轴的图表系列必须在对应结果字段契约声明 `unit`。
- 币种切换依赖真实 CNY/USD 字段选择，不做前端汇率换算。

## 2. 条件显隐（`visibleWhen`）

- 统一使用 `visibleWhen`（不是 `visibility`）；筛选条件分支必须带 `part:"value"`，例如 `{"filter":"key-only","part":"value","op":"eq","value":true}`。

## 3. 页面多语言（`i18n`）

- 顶层声明 `i18n: { defaultLocale: "zh-CN", locales: { "en-US": { messages: {...} } } }`，按中文原文映射译文。
- 页面文档只保留一套结构与字段引用，英文环境由统一运行时自动处理非金额 K/M/B 换算、中文量词隐藏及动态标题语序重排，不改动查询与编码。
