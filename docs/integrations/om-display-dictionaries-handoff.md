# OM 接入 Handoff：全局注册通用展示字典（`displayDictionaries`）

> 适用范围：Operation Map（OM）挂载 MetricCanvas（MC）Embed 的公共封装入口
> 首个业务落地页：`pages/business/dashboard/ioc/commercial/contract-business-overview.json`（Schema `6.145`）
> 关联手册：[Operation Map 合同商务总览地图接入手册](../operation-map-geography.md)

## 1. 目标与职责边界

为了让总览页的**地图与明细表（含 Excel / PDF / PNG 导出）**同步显示组织简称，同时**绝对不误伤其他无需简称的 IOC 明细页**，OM 与 MC 按「**一次全局注入、页面显式声明**」分工：

- **OM 侧（集成应用）**：在公共挂载封装里**全局传一次 `displayDictionaries`**，不做任何按 `pageId` / 路由的 `if/else` 单页定制。
- **MC 页面侧**：只有显式声明 `format: { "type": "dictionary", "id": "..." }`（或字段 `defaultFormat`）的页面与列才会消费对应字典；**未声明的其他所有页面 100% 保持全称，零影响**。

本次合同商务总览使用的两个字典 ID 与口径：

| 字典 ID | 业务语义 | 展示规则 | 示例 |
| --- | --- | --- | --- |
| `region-dept-short` | 地区部简称 | 特例优先（`中国地区部` -> `中国区`），其余去掉末尾「地区部」 | `中国地区部` -> `中国区`、`欧洲地区部` -> `欧洲` |
| `rep-office-short` | 代表处简称 | 去掉末尾「代表处」，只保留前面字符；非「代表处」结尾保持原样 | `德国代表处` -> `德国`、`上海代表处` -> `上海`、`深圳办事处` -> `深圳办事处` |

---

## 2. OM 侧接缝改造（全局写一次）

在 OM 统一调用 `@metriccanvas/embed` 的 `mount`（以及有需要时的 `handle.update`）入口，新增可选挂载参数 `displayDictionaries`：

```ts
import {
  mount,
  type DisplayDictionaries,
  type DisplayDictionary,
} from '@metriccanvas/embed';

/**
 * 地区部特例简称（精确匹配优先于去后缀规则）。
 */
const REGION_DEPT_OVERRIDES: Readonly<Record<string, string>> = {
  中国地区部: '中国区',
};

/**
 * 全局展示字典：支持「纯函数」与「静态对象映射」两种形态，按字典 ID 注册。
 * 未声明 dictionary 格式的页面完全不受影响，因此可在公共封装中全局透传。
 */
export const omDisplayDictionaries: DisplayDictionaries = {
  'region-dept-short': (value) => {
    const raw = String(value);
    return REGION_DEPT_OVERRIDES[raw] ?? raw.replace(/地区部$/, '');
  },
  'rep-office-short': (value) => String(value).replace(/代表处$/, ''),

  // 后续如有其他通用业务字典（例如状态码、客户等级等），可直接在此追加静态对象或函数：
  // 'contract-status': { '0': '草稿', '1': '生效' },
};

const handle = mount('#dashboard', {
  document: pageDocument,
  initialSearch,
  dataGateway,
  regionMap: { geography, resolveViewport },
  displayInputs,
  displayDictionaries: omDisplayDictionaries,
  onEvent,
});
```

### 为什么推荐这里传纯函数而不是从 `nodes` 拼静态对象？

1. **零异步闪烁**：不依赖授权组织树 `nodes` 异步拉取完成，首帧即可直接显示简称。
2. **不漏历史代表处**：即使 DQE 返回了不在当前授权树里的历史组织，也能一致去掉末尾「代表处」。
3. **代码极简**：公共封装只多 10 行无状态代码，无需监听 `nodes` 重建字典。
4. **类型同样兼容静态字典**：未来需要接入固定码表时，直接挂 `Record<string, string>` 即可，与纯函数共用同一份 `displayDictionaries` 入口。

---

## 3. 契约边界与防踩坑清单

1. **必须升级到包含 Schema `6.145` 与 `displayDictionaries` 的同一批 MC Embed 构建**（入口与全部 `chunks/` 一起替换，避免混用旧 chunk）。
2. **仅作用于展示层，严禁改写上游原始数据**：
   - `fetchRegionCandidates` 页头候选的 `value` 与 `label` 继续传完整组织名称（页头下拉框保持全称）；
   - `dataGateway.fetchData` 返回的业务行 `org-key` / `region-key` 保持原值；
   - `regionMap.geography` 的键与 `displayInputs` 的 `regionDepartment` 事实保持原值（如 `"中国地区部"`）。
3. **与既有 `regionMap.displayNames` 的兼容关系**：
   - 若 OM 此前已经给地图传过 `regionMap.displayNames`，升级过渡期可以并存；当页面声明了 `{ "type": "dictionary", "id": "..." }` 时，**页面显式声明的 `displayDictionaries` 优先**。确认全量切换完成后，OM 侧可移除旧的 `regionMap.displayNames`。
4. **安全回退规则（MC 引擎统一兜底）**：
   - 函数抛异常、返回 `undefined` / 非字符串 / 空白字符串（例如原值本身就是 `"代表处"`，去掉后缀后为空），或集成应用未注册对应 `id` 时，MC 均自动回退展示原值，不会出现空白单元格或渲染报错。
5. **导出一致性（PDF / PNG / Excel）**：
   - 触发页面导出或表格导出时，MC 引擎会在导出前对本次数据行中的取值完成字典求值并冻结，不依赖导出期回调状态，保证屏幕与导出文件完全一致。
6. **热更新行为**：
   - 如通过 `handle.update` 更新 `displayDictionaries`，复用同一份 `document` / `dataGateway` / `initialSearch` / `execution` 引用即可即时刷新展示文本，不会重置会话或重发 DQE 查询。

---

## 4. 联调验收清单

- [ ] **合同商务总览 · 全球视图**：世界地图散点标签、悬浮标题与右侧「全球总览表」同步显示地区部简称（`中国地区部` -> `中国区`，`欧洲地区部` -> `欧洲` 等）；点击散点后页头 Region 与 DQE 谓词仍为完整组织名。
- [ ] **合同商务总览 · 地区部视图（中国 / 海外）**：下钻后地图散点标签、悬浮标题与右侧「代表处明细表」同步去掉末尾「代表处」（如 `德国代表处` -> `德国`、`北京代表处` -> `北京`）；`深圳办事处` 等非「代表处」结尾保持原名。
- [ ] **合同商务总览 · 代表处叶子视图**：选中单个代表处后，地图散点、悬浮标题与表格均显示简称，且地图不消失。
- [ ] **导出一致性**：合同商务总览的表格 Excel 导出与页面 PDF/PNG 导出均与屏幕一致显示简称。
- [ ] **其他 IOC 页面回归（零误伤）**：打开「业务结果指标」「行权规范」「商务决策明细」等未声明 `dictionary` 格式的页面，确认其表格中的地区部与代表处列**仍完整显示全称**。
