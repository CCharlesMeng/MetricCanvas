# 机制：报告格式与单位（报告裁剪集 2/2）

> 绑定 Schema 真源：`packages/page/src/schema/presentation.ts`

- 常用规范格式：`number-grouped`、`number-1`、`cny-adaptive`、`usd-adaptive`、`percent-1`、`percent-adaptive-signed`、`points-1-signed`、`yoy-p-signed`。
- 禁止编造 `percent-1-signed` 或 `yoy-p`；双轴图表系列的结果字段必须声明 `unit`。
