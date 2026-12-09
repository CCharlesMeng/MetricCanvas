# pages/capabilities/metric-card

## 指标卡全景能力示范（`metric-card-panorama`）

入口 `/pages/metric-card-panorama`（全部内联合成数据，无需 DQE 或 URL 参数）。运行 `pnpm dev:playground` 后直接打开即可逐节验收 `metricCard` 的三级形态收敛与核心能力：

1. **场景 1（`core-primary-detail`）**：默认首选 `primaryDetail`，对比同环比放入 `rows[0].changes[]`、附属独立指标放入 `secondaryRows[]`、行级 `showDefinition: true` + `metricCode` 指标定义气泡，以及 3 卡同排拉伸等高与底部自然留白。
2. **场景 2（`period-color-and-slots`）**：`data: { main, compare }` 多数据槽、`changes[].visibleWhen` 随顶部 `period` 模式切换月环比/年季同比、负向指标红绿反转 `changes[].colorRule`、主值 `rows[].colorRule` 正负着色，以及绝对金额 `showTrendArrows: true`（比率变化保持正负号不画箭头）。
3. **场景 3（`equation-before`）**：`compactStack` + `layout.before`（`=` / `+` / `+`）在 `container: "card"` 分区中的 12 列等式拆解排布。
4. **场景 4（`strip-context-and-actions`）**：`compactStrip` 双指标中轴虚线横排 + `rows[].context` 短上下文 + 胶囊底色变化项，演示 `rows[].action` / `changes[].action` 组合触发 `selectTab` + `filterTable` + `scrollTo`，以及 `rows[].link: true` 配合卡级 `props.actions` 跨页导航。
5. **场景 5（`progress-variants`）**：`primaryDetail + progress`（112.5% 超百真实文字 + 100% 满环）与 `activityProgress + progress` 报告大字风对照。
6. **场景 6（`report-match-variants`）**：报告专用 `compactSummary` 三列横排与 `dualSummary`（`panelLayout: "twoColumn"`）双子面板，演示单源 `2~4` 个已知对象的 `fieldBinding.match` 定位。
7. **历史兼容对照（`legacy-compat`）**：`summary` 渐变浅蓝块、旧卡级 `tipCode` 与省略 `variant` 兼容态（新页面不作默认推荐）。
