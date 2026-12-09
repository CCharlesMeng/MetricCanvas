# 机制：交互、下钻、详情弹窗与导出（封闭集 4/4）

> 绑定 Schema 真源：`packages/page/src/schema/{actions,navigation,page}.ts` · 完整字典查 `schemas/shared-actions-and-charts` 与 `schemas/page-root`

## 1. 下钻导航与参数透传

- **结构规范**：`navigate: { href, validateTargetInputs?: true, query?: { <目标参数>: 来源声明 } }`。
  - 表格行/卡片行下钻：`{ "source": "row", "field": "<当前数据源fieldId>" }`
  - 透传当前筛选器：`{ "source": "filter", "id": "<filterId>", "part": "value" | "from" | "to" | "level" | "mode" }`（注意：导航传参用单数 `part:"value"`，而 `visibleWhen` 维度条件用复数 `part:"values"`）
  - 透传页面参数：`{ "source": "param", "id": "<paramId>" }`
- **禁止反例**：不要把动态参数拼接进 `href` 字符串，也不要把 `query` 错写成 `params`。
- **正例 1（独立按钮下钻并透传筛选器）**：

```json mc-valid:navigate
{
  "href": "/pages/detail-board",
  "query": {
    "caliber": { "source": "filter", "id": "biz-caliber", "part": "value" }
  }
}
```

- **正例 2（表格列行下钻，携带行字段 + 目标页 `iocHeader.props.back:"auto"`）**：

```json mc-valid:column
{
  "field": "region",
  "title": "地区部",
  "link": true,
  "navigate": {
    "href": "/pages/rep-office-drilldown",
    "query": {
      "region": { "source": "row", "field": "region" }
    }
  }
}
```

- **多来源合并表（`pagedUnion`）分流下钻**：合并源声明 `sourceField` 并在投影保留原始行键；列配置 `link: true` + `navigateBySource: { field, cases }` 按来源跳不同目标页。

## 2. 页内详情弹窗/抽屉与组件联动动作

- **详情视图（`openDetail`）**：根级声明复用 `detailViews[]`；行上下文可用 `{ surface: "drawer"|"modal", fields: [...] }` 或 `{ view: "<detailViewId>" }`；**独立 `button` 没有行上下文，严禁配 `openDetail.fields`**（只能开 `view`）。
- **页内联动动作**：`selectTab`（切换 `tabContainer`）、`filterTable`（同步表格列头筛选）、`writeFilter`（写入维度筛选器）、`scrollToSection` / `selectSectionGroup`。
- **反例（独立按钮误用行字段详情 `openDetail.fields`）**：

```json mc-invalid:component expect=独立按钮没有行上下文
{
  "id": "bad-detail-btn",
  "type": "button",
  "layout": { "span": 3 },
  "props": {
    "label": "看行详情",
    "action": {
      "on": "click",
      "openDetail": { "surface": "drawer", "fields": [{ "label": "地区部", "field": "region" }] }
    }
  }
}
```

## 3. 表格导出与互斥边界

- `toolbar.export: { format: "xlsx", filename }` 冻结当前已提交筛选、搜索与排序视图导出；后端分页表由数据网关按完整匹配范围执行导出。
- **硬互斥**：`toolbar.export` 与行内展开 `rowExpansion` 不可同时开启（二选一）。
