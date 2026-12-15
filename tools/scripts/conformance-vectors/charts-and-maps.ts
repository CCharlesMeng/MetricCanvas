import { firstComponent, type InvariantDefinition } from './shared.ts';

export const chartAndMapInvariants: InvariantDefinition[] = [
  {
    id: 'chart-tooltip-color-rule',
    description: '6.134 柱图和折线图字段系列的悬浮提示数值着色',
    valid: ['chart-tooltip-color-rule'],
    cases: [
      {
        case: 'chart-tooltip-color-before-version',
        base: 'chart-tooltip-color-rule',
        expect: /由 6.134 引入/,
        mutate: (document) => {
          document.schemaVersion = '6.133';
        },
      },
      {
        case: 'chart-tooltip-color-nonnumeric',
        base: 'chart-tooltip-color-rule',
        expect: /colorRule 只支持 number 或 money/,
        mutate: (document) => {
          document.dataSources.changes.fields.note = {
            type: 'string',
            role: 'measure',
            nullable: true,
          };
          firstComponent(document, 0, 1).props.series[0].field = 'note';
        },
      },
      {
        case: 'chart-tooltip-color-invalid-color',
        base: 'chart-tooltip-color-rule',
        expect: /取值不在允许范围/,
        mutate: (document) => {
          firstComponent(document).props.series[0].tooltip.colorRule.positive = 'blue';
        },
      },
      {
        case: 'chart-tooltip-color-constant',
        base: 'chart-tooltip-color-rule',
        expect: /存在未定义字段 tooltip/,
        mutate: (document) => {
          const series = firstComponent(document).props.series[0];
          delete series.field;
          series.value = 0;
        },
      },
    ],
  },
  {
    id: 'pie-legend-color-rule',
    description: '6.133 饼图表格式图例字段列复用数字颜色规则',
    valid: ['pie-legend-color-rule'],
    cases: [
      {
        case: 'pie-legend-color-before-version',
        base: 'pie-legend-color-rule',
        expect: /由 6.133 引入/,
        mutate: (document) => {
          document.schemaVersion = '6.132';
        },
      },
      {
        case: 'pie-legend-color-nonnumeric',
        base: 'pie-legend-color-rule',
        expect: /colorRule 只支持 number 或 money/,
        mutate: (document) => {
          document.dataSources['customers-by-region'].fields.note = {
            type: 'string',
            role: 'measure',
            nullable: true,
          };
          firstComponent(document).props.legend.columns[0].field = 'note';
        },
      },
      {
        case: 'pie-legend-color-invalid-color',
        base: 'pie-legend-color-rule',
        expect: /取值不在允许范围/,
        mutate: (document) => {
          firstComponent(document).props.legend.columns[0].colorRule.positive = 'blue';
        },
      },
      {
        case: 'pie-legend-color-on-percentage',
        base: 'pie-legend-color-rule',
        expect: /不允许属性|不允许额外属性|额外字段|colorRule/,
        mutate: (document) => {
          firstComponent(document).props.legend.columns[4].colorRule = {
            mode: 'fixed',
            color: 'red',
          };
        },
      },
    ],
  },
  {
    id: 'map-tooltip-rows',
    description: '6.141 地图按指标行呈现同排对比值',
    valid: ['ioc-region-map-demo'],
    cases: [
      {
        case: 'map-tooltip-rows-version',
        base: 'ioc-region-map-demo',
        expect: /由 6.141 引入/,
        mutate: (document) => {
          document.schemaVersion = '6.140';
          delete firstComponent(document, 1).props.pointLabel;
        },
      },
      {
        case: 'map-tooltip-rows-conflict',
        base: 'ioc-region-map-demo',
        expect: /tooltipRows 与 tooltipFields 不能同时声明/,
        mutate: (document) => {
          firstComponent(document, 1).props.tooltipFields = [
            { label: '净商务折扣', field: 'discount' },
          ];
        },
      },
      {
        case: 'map-tooltip-comparison-field',
        base: 'ioc-region-map-demo',
        expect: /missing-comparison/,
        mutate: (document) => {
          firstComponent(document, 1).props.tooltipRows[0].comparison = {
            label: '同比',
            field: 'missing-comparison',
          };
        },
      },
    ],
  },
  {
    id: 'map-point-label-value',
    description: '6.141 地图散点同时显示名称与指标值',
    valid: ['ioc-region-map-demo'],
    cases: [
      {
        case: 'map-point-label-version',
        base: 'ioc-region-map-demo',
        expect: /由 6.141 引入/,
        mutate: (document) => {
          document.schemaVersion = '6.140';
          delete firstComponent(document, 1).props.tooltipRows;
        },
      },
      {
        case: 'map-point-label-unknown',
        base: 'ioc-region-map-demo',
        expect: /pointLabel/,
        mutate: (document) => {
          firstComponent(document, 1).props.pointLabel = 'valueOnly';
        },
      },
    ],
  },
  {
    id: 'map-geography-overrides',
    description: '组织地图资料支持页面覆盖',
    valid: ['ioc-region-map-demo'],
    cases: [
      {
        case: 'map-overrides-version',
        base: 'ioc-region-map-demo',
        expect: /由 6.139 引入/,
        mutate: (document) => {
          document.schemaVersion = '6.138';
        },
      },
      {
        case: 'map-overrides-invalid-zoom',
        base: 'ioc-region-map-demo',
        expect: /zoom|大于|greater|>/i,
        mutate: (document) => {
          document.mapOverrides.world['region-dept']['欧洲地区部'].viewport.zoom = -1;
        },
      },
    ],
  },
  {
    id: 'bar-category-order',
    description: '普通柱图按结果字段和方向排序类别，兼容省略 order 的页面',
    valid: ['bar-category-order'],
    cases: [
      {
        case: 'bar-category-order-old-version',
        base: 'bar-category-order',
        expect: /由 6.132 引入/,
        mutate: (document) => {
          document.schemaVersion = '6.131';
        },
      },
      {
        case: 'bar-category-order-unknown-field',
        base: 'bar-category-order',
        expect: /missing-total/,
        mutate: (document) => {
          firstComponent(document).props.order.field = 'missing-total';
        },
      },
      {
        case: 'bar-category-order-invalid-direction',
        base: 'bar-category-order',
        expect: /asc.*desc/,
        mutate: (document) => {
          firstComponent(document).props.order.direction = 'descending';
        },
      },
      {
        case: 'bar-category-order-on-forecast',
        base: 'bar-category-order',
        expect: /类别排序仅支持普通柱图/,
        mutate: (document) => {
          firstComponent(document).props.variant = 'reportForecast';
        },
      },
    ],
  },
  {
    id: 'bar-line-marker-color',
    description: '柱线组合的字段折线圆点按原始数值正负着色',
    valid: ['bar-line-marker-color'],
    cases: [
      {
        case: 'bar-line-marker-color-old-version',
        base: 'bar-line-marker-color',
        expect: /由 6.128 引入/,
        mutate: (document) => {
          document.schemaVersion = '6.127';
        },
      },
      {
        case: 'bar-line-marker-color-on-bar-series',
        base: 'bar-line-marker-color',
        expect: /圆点颜色规则仅支持/,
        mutate: (document) => {
          firstComponent(document).props.series[1].kind = 'bar';
        },
      },
      {
        case: 'bar-line-marker-color-unknown-color',
        base: 'bar-line-marker-color',
        expect: /取值不在允许范围.*red.*green/,
        mutate: (document) => {
          firstComponent(document).props.series[1].markerColorRule.nonNegative = 'blue';
        },
      },
    ],
  },
  {
    id: 'chart-series-visibility',
    description: '系列展示条件与类型引用校验、版本下限共用现有展示规则',
    valid: ['chart-series-visibility'],
    cases: [
      {
        case: 'chart-series-version',
        base: 'chart-series-visibility',
        expect: /6.89/,
        mutate: (d) => {
          d.schemaVersion = '6.88';
        },
      },
      {
        case: 'chart-series-unknown-filter',
        base: 'chart-series-visibility',
        expect: /条件引用了不存在/,
        mutate: (d) => {
          d.sections[1].components[0].props.series[2].visibleWhen = {
            filter: 'unknown',
            part: 'value',
            op: 'eq',
            value: true,
          };
        },
      },
      {
        case: 'chart-series-row-context',
        base: 'chart-series-visibility',
        expect: /缺少行上下文/,
        mutate: (d) => {
          d.sections[1].components[0].props.series[2].visibleWhen = {
            row: 'sales',
            op: 'gt',
            value: 1,
          };
        },
      },
    ],
  },
  {
    id: 'pie-table-legend',
    description: '6.64表格式图例、固定类别与显式数值排序',
    valid: ['pie-table-legend'],
    cases: [
      {
        case: 'pie-table-invalid-align',
        base: 'pie-table-legend',
        expect: /取值不在允许范围/,
        mutate: (d) => {
          firstComponent(d).props.legend.columns[0].align = 'justify';
        },
      },
      {
        case: 'pie-table-before-version',
        base: 'pie-table-legend',
        expect: /由 6.64 引入/,
        mutate: (d) => {
          d.schemaVersion = '6.63';
        },
      },
      {
        case: 'pie-table-order-conflict',
        base: 'pie-table-legend',
        expect: /categoryOrder 与 sort/,
        mutate: (d) => {
          firstComponent(d).props.sort = 'desc';
          firstComponent(d).props.categoryOrder = ['0–25%'];
        },
      },
      {
        case: 'pie-table-order-duplicate',
        base: 'pie-table-legend',
        expect: /类别顺序不得重复/,
        mutate: (d) => {
          firstComponent(d).props.categoryOrder = ['0–25%', '0–25%'];
        },
      },
      {
        case: 'pie-table-compact-ring',
        base: 'pie-table-legend',
        expect: /compactRing/,
        mutate: (d) => {
          firstComponent(d).props.variant = 'compactRing';
        },
      },
      {
        case: 'pie-table-native-legend',
        base: 'pie-table-legend',
        expect: /ECharts legend/,
        mutate: (d) => {
          firstComponent(d).props.echartsOption = { legend: { show: true } };
        },
      },
    ],
  },
  {
    id: 'chart-constant-values',
    description: '图表取值来源互斥、常量类型、单位与能力下限',
    valid: ['chart-constant-values-page'],
    cases: [
      {
        case: 'chart-value-conflict',
        base: 'chart-constant-values-page',
        expect: /不允许|未定义|必须|required|additional|match|匹配|常量|存在/,
        mutate: (d) => {
          d.sections[0].components[0].props.series[1].field = 'actual';
        },
      },
      {
        case: 'chart-value-string',
        base: 'chart-constant-values-page',
        expect: /number|类型|匹配|必须/,
        mutate: (d) => {
          d.sections[0].components[0].props.series[1].value = '2';
        },
      },
      {
        case: 'chart-value-unit',
        base: 'chart-constant-values-page',
        expect: /同一坐标轴/,
        mutate: (d) => {
          d.sections[0].components[1].props.series[1].unit = '元';
        },
      },
      {
        case: 'chart-value-version',
        base: 'chart-constant-values-page',
        expect: /6.59/,
        mutate: (d) => {
          d.schemaVersion = '6.58';
        },
      },
    ],
  },
  {
    id: 'chart-echarts-option',
    description: '6.32 三图高级呈现 JSON、保护数据结构、系列和轴补丁边界',
    valid: ['chart-echarts-option-page'],
    cases: [
      {
        case: 'chart-option-before-6.32',
        base: 'chart-echarts-option-page',
        expect: /由 6.32 引入/,
        mutate: (d) => {
          d.schemaVersion = '6.31';
        },
      },
      {
        case: 'chart-option-legacy-version',
        base: 'chart-echarts-option-page',
        expect: /5.x 只读文档不能声明/,
        mutate: (d) => {
          d.schemaVersion = '5.4';
        },
      },
      {
        case: 'chart-option-html-template',
        base: 'chart-echarts-option-page',
        expect: /不接受 HTML 标记/,
        mutate: (d) => {
          d.sections[0].components[1].props.echartsOption.tooltip = { formatter: '<b>{c}</b>' };
        },
      },
      {
        case: 'chart-option-css-fragment',
        base: 'chart-echarts-option-page',
        expect: /CSS 声明片段/,
        mutate: (d) => {
          d.sections[0].components[1].props.echartsOption.textStyle = {
            fontFamily: 'Arial;position:fixed',
          };
        },
      },
      {
        case: 'chart-option-data-protected',
        base: 'chart-echarts-option-page',
        expect: /禁止覆盖/,
        mutate: (d) => {
          d.sections[0].components[1].props.echartsOption.series[0].data = [99];
        },
      },
      {
        case: 'chart-option-series-overflow',
        base: 'chart-echarts-option-page',
        expect: /补丁越界/,
        mutate: (d) => {
          d.sections[0].components[1].props.echartsOption.series.push({});
        },
      },
      {
        case: 'chart-option-wrapper-forbidden',
        base: 'chart-echarts-option-page',
        expect: /不支持的 ECharts 根入口/,
        mutate: (d) => {
          d.sections[0].components[1].props.echartsOption.media = [];
        },
      },
      {
        case: 'chart-option-other-component',
        base: 'chart-echarts-option-page',
        expect: /只支持/,
        mutate: (d) => {
          d.sections[0].components[0].props.echartsOption = {};
        },
      },
    ],
  },
  {
    id: 'chart-value-label-exclusive',
    description: '常驻数值标签不与旧标签重复启用',
    valid: ['explicit-presentation-page'],
    cases: [
      {
        case: 'value-label-bar-conflict',
        base: 'explicit-presentation-page',
        expect: /showValueLabels 不得/,
        mutate: (d) => {
          firstComponent(d, 0, 2).props.showSegmentLabels = true;
        },
      },
      {
        case: 'value-label-line-conflict',
        base: 'explicit-presentation-page',
        expect: /showValueLabels 不得/,
        mutate: (d) => {
          firstComponent(d, 0, 3).props.showPointLabels = true;
        },
      },
    ],
  },
  {
    id: 'bar-forecast-boundary',
    description: '实际 / 预测系列不得跨越采集时间所在月',
    valid: ['forecast-page'],
    cases: [
      {
        case: 'forecast-before-captured-month',
        base: 'forecast-page',
        expect: /6月为统计月及之前不得提供预测系列 forecast/,
        mutate: (document) => {
          document.dataSources.monthly.source.initial.rows[1].forecast = 13;
        },
      },
      {
        case: 'actual-after-captured-month',
        base: 'forecast-page',
        expect: /7月为统计月之后不得提供实际系列 actual/,
        mutate: (document) => {
          document.dataSources.monthly.source.initial.rows[2].actual = 14;
        },
      },
    ],
  },
  {
    id: 'category-swatches-need-pie',
    description: '分类明细开启色点要求同页有饼图绑定同一类别字段',
    valid: ['composite-page'],
    cases: [
      {
        case: 'category-swatches-without-pie',
        base: 'composite-page',
        expect: /没有配对的饼图/,
        mutate: (document) => {
          firstComponent(document, 0, 1).props.components.splice(1, 1);
        },
      },
    ],
  },
  {
    id: 'map-legend-bands-increasing',
    description: '地图图例档位下界严格递增',
    valid: ['map-page'],
    cases: [
      {
        case: 'map-legend-bands-not-increasing',
        base: 'map-page',
        expect: /图例档位下界必须严格递增:第 2 档 0 不大于第 1 档 0/,
        mutate: (document) => {
          firstComponent(document).props.legend.bands[1].from = 0;
        },
      },
    ],
  },
  {
    id: 'map-pinned-summary',
    description: '固定地域摘要只用于 regionalOverview，匹配值符合类型，标签不重复',
    valid: ['map-page'],
    cases: [
      {
        case: 'map-pinned-summary-wrong-variant',
        base: 'map-page',
        expect: /pinnedSummary 只能用于 variant: regionalOverview 的地图/,
        mutate: (document) => {
          delete firstComponent(document).props.variant;
        },
      },
      {
        case: 'map-pinned-summary-match-value-type',
        base: 'map-page',
        expect: /匹配值不符合字段 code 的类型 string/,
        mutate: (document) => {
          firstComponent(document).props.pinnedSummary.matchValue = 310000;
        },
      },
      {
        case: 'map-pinned-summary-duplicate-label',
        base: 'map-page',
        expect: /地域摘要字段标签重复:GMV/,
        mutate: (document) => {
          firstComponent(document).props.pinnedSummary.fields[1].label = 'GMV';
        },
      },
    ],
  },
  {
    id: 'map-hierarchy',
    description: '地图下钻字段只与 hierarchyFilter 一起使用，目标是声明了 hierarchy 的维度筛选器',
    valid: ['map-page'],
    cases: [
      {
        case: 'map-level-fields-without-hierarchy-filter',
        base: 'map-page',
        expect: /levelField 只能与 hierarchyFilter 一起使用/,
        mutate: (document) => {
          delete firstComponent(document).props.hierarchyFilter;
        },
      },
      {
        case: 'map-hierarchy-filter-undeclared',
        base: 'map-page',
        expect: /地图下钻引用了未声明的筛选器:nope/,
        mutate: (document) => {
          firstComponent(document).props.hierarchyFilter = 'nope';
        },
      },
      {
        case: 'map-hierarchy-filter-not-hierarchical',
        base: 'map-page',
        expect: /地图下钻目标必须是声明了 hierarchy 的维度筛选器:keyword/,
        mutate: (document) => {
          firstComponent(document).props.hierarchyFilter = 'keyword';
        },
      },
      {
        case: 'map-level-maps-unknown-level',
        base: 'map-page',
        expect: /levelMaps 引用了筛选器 area 未声明的层级:country/,
        mutate: (document) => {
          firstComponent(document).props.levelMaps.country = 'world';
        },
      },
    ],
  },
];
