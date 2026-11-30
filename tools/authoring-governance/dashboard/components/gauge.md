# 组件：仪表盘（`gauge`）

- **必需配置**：`props.valueField`（需配套 `data.main`）或静态常量 `props.value`（二者互斥）。
- **刻度与标签**：`min` / `max` 定义表盘量程（默认 0–100）；`unit` 与 `label` 定义表盘单位和中心说明；`variant: "mini"` 用于紧凑指标格。
- **空态与交互**：常量模式可配 `emptyBehavior: "showConstants"`；支持 `actions` 点击交互。
