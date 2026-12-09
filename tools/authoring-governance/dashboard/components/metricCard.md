# 组件：指标卡（`metricCard`）

- **形态收敛（显式声明 `variant`）**：
  - **主力推荐**：`primaryDetail`（默认首选：单主指标 `rows` 恰好 1 行 + 纵排 `changes` + 可选多行 `secondaryRows` + 可选右侧 `progress`，同排等高）；`compactStack`（紧凑单值、多主指标纵排，或配合 `layout.before: { text, gap }` 做顶层等式拆解）；`compactStrip`（双主指标中轴虚线横排 + 胶囊变化项，支持 `rows[].context` 短上下文如「近60天」）。
  - **场景专用 / 兼容**：`compactSummary`、`dualSummary`（配 `panelLayout: "stacked"|"twoColumn"`，单源 `match` 限 `2~4` 个已知对象；`> 4` 改 `barChart`/`table`）、`activityProgress`（左指标 + 右进度环）；`summary` 与省略 `variant` 仅保留存量兼容，新页面不作默认。
- **`changes` vs `secondaryRows` 与拆卡红线**：同比/环比/较目标等变化项统一放 `rows[].changes[]`（自带正负着色与显隐能力）；同卡附属独立业务指标（如回款额、闭环件数、目标值）放 `secondaryRows[]`（不用时省略，禁空数组）。同级多个核心 KPI 各自成卡，**禁止把纯同比/环比拆成独立裸数字卡**。
- **着色、箭头与条件显隐**：主值着色用 `rows[].colorRule`；变化项自定义红绿方向（如折扣/成本上升显红）用 `changes[].colorRule` 或 `tone`；按筛选条件切换同比/环比显隐用 `rows[].changes[].visibleWhen`（`secondaryRows[].changes[].visibleWhen` 同理）。`showTrendArrows: true` 仅对绝对变化显示箭头，比率变化保持正负号。
- **指标定义气泡**：行级优先在顶层度量结果字段声明 `metricCode`，并在指标行设 `showDefinition: true`；旧卡级 `props.tipCode` 需非空 `title` 或单行主指标，且与同卡 `showDefinition: true` **互斥**（不是 `definitionTip`）。
- **多槽、进度环与点击联动**：支持 `data.compare` / `data.target` 多数据槽与 `props.progress: { valueField, label? }`（环图裁至 0–100%，文字保留真实超百比率）。支持卡级 `props.actions` + `rows[].link: true`（与同行 `action` 互斥），以及主行 `rows[].action` / 子指标 `changes[].action` 的 `selectTab`、`filterTable: { componentId, field, values }`、`scrollTo: "<id>"`（可组合，避免组件 ID 与分区 ID 同名）。
- **数值格式**：统一在结果字段 `defaultFormat` 或 `valueField: { field, format }` 声明，参考 `specs/formats-and-conditions.md`。
