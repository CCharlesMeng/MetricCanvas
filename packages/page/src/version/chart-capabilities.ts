import { walkDocumentComponents } from '../components/component-walk';
import { columnPropertyPaths } from '../table/columns';
import {
  arrayValue,
  componentPaths,
  has,
  props,
  record,
  type PageCapabilityDefinition,
} from './helpers';

function barSeriesPropertyPaths(document: unknown, property: string): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'barChart') {
      return;
    }
    const series = props(component)?.series;
    if (!Array.isArray(series)) {
      return;
    }
    series.forEach((item: unknown, index): void => {
      if (has(record(item), property)) {
        paths.push(`${path}/props/series/${index}/${property}`);
      }
    });
  });
  return paths;
}

function chartSeriesConditionPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'barChart' && component.type !== 'lineChart') {
      return;
    }
    const series = record(component.props)?.series;
    if (!Array.isArray(series)) {
      return;
    }
    series.forEach((item: unknown, index): void => {
      if (has(record(item), 'visibleWhen')) {
        paths.push(`${path}/props/series/${index}/visibleWhen`);
      }
    });
  });
  return paths;
}

function pieLegendColorRulePaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'pieChart') {
      return;
    }
    const columns = record(props(component)?.legend)?.columns;
    if (!Array.isArray(columns)) {
      return;
    }
    columns.forEach((column: unknown, index): void => {
      if (has(record(column), 'colorRule')) {
        paths.push(`${path}/props/legend/columns/${index}/colorRule`);
      }
    });
  });
  return paths;
}

function chartTooltipColorRulePaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'barChart' && component.type !== 'lineChart') {
      return;
    }
    const series = props(component)?.series;
    if (!Array.isArray(series)) {
      return;
    }
    series.forEach((item: unknown, index): void => {
      if (has(record(record(item)?.tooltip), 'colorRule')) {
        paths.push(`${path}/props/series/${index}/tooltip/colorRule`);
      }
    });
  });
  return paths;
}

function chartFieldUnitUsed(series: unknown): boolean {
  return (
    Array.isArray(series) &&
    series.some((value: unknown): boolean => {
      const source = record(value);
      return has(source, 'field') && has(source, 'unit');
    })
  );
}

function chartConstantCapability(component: unknown): boolean {
  const c = record(component);
  if (!c || !['barChart', 'lineChart', 'pieChart', 'mapChart', 'gauge'].includes(String(c.type))) {
    return false;
  }
  const p = record(c.props);
  if (!p) {
    return false;
  }
  if (has(p, 'value') || has(p, 'emptyBehavior')) {
    return true;
  }
  return (
    ['series', 'tooltipFields'].some(
      (key): boolean =>
        Array.isArray(p[key]) && (p[key] as unknown[]).some((item): boolean => has(record(item), 'value')),
    ) ||
    (arrayValue(record(p.pinnedSummary)?.fields) ?? []).some((item): boolean => has(record(item), 'value'))
  );
}

export const chartCapabilities = {
  'chart-series-field': {
    minor: 149,
    legacyReadable: false,
    description: '折线图与柱状图按 seriesField 维度字段将长表动态拆分为多系列',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          (component.type === 'barChart' || component.type === 'lineChart') &&
          has(props(component), 'seriesField'),
      ).map((path): string => `${path}/props/seriesField`),
  },
  'map-tooltip-rows': {
    minor: 141,
    legacyReadable: false,
    description: '地图提示框可声明指标与同排对比值',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'mapChart' && has(props(component), 'tooltipRows'),
      ).map((path): string => `${path}/props/tooltipRows`),
  },
  'map-point-label-value': {
    minor: 141,
    legacyReadable: false,
    description: '地图点位标签可同时显示名称和指标值',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'mapChart' && has(props(component), 'pointLabel'),
      ).map((path): string => `${path}/props/pointLabel`),
  },
  'map-geography-overrides': {
    minor: 139,
    legacyReadable: false,
    description: '页面可覆盖组织地图地理资料',
    usedAt: (document): string[] => (has(record(document), 'mapOverrides') ? ['/mapOverrides'] : []),
  },
  'bar-line-marker-color': {
    minor: 128,
    legacyReadable: false,
    description: '柱线组合的字段折线圆点按原始数值正负着色',
    usedAt: (document): string[] => barSeriesPropertyPaths(document, 'markerColorRule'),
  },
  'bar-series-average': {
    minor: 103,
    legacyReadable: false,
    description: '柱状图字段系列前端求均值，并在每个原类别显示均值柱',
    usedAt: (document): string[] => barSeriesPropertyPaths(document, 'aggregate'),
  },
  'chart-series-visibility': {
    minor: 89,
    legacyReadable: false,
    description: '图表系列按展示条件同步显隐折线、柱、图例与空闲数值轴',
    usedAt: chartSeriesConditionPaths,
  },
  'bar-category-order': {
    minor: 132,
    legacyReadable: false,
    description: '柱状图按 main 数据槽的结果字段和方向在前端排序类别',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'barChart' && has(props(component), 'order'),
      ).map((path): string => `${path}/props/order`),
  },
  'pie-legend-color-rule': {
    minor: 133,
    legacyReadable: false,
    description: '饼图表格式图例字段列可声明数字颜色规则',
    usedAt: pieLegendColorRulePaths,
  },
  'chart-tooltip-color-rule': {
    minor: 134,
    legacyReadable: false,
    description: '柱状图与折线图字段系列的悬浮提示支持数字颜色规则',
    usedAt: chartTooltipColorRulePaths,
  },
  'chart-table-display-unit': {
    minor: 94,
    legacyReadable: false,
    description: '柱线系列与表格列显式展示单位',
    usedAt: (document): string[] => [
      ...columnPropertyPaths(document, 'unit'),
      ...componentPaths(
        document,
        (c): boolean =>
          ['barChart', 'lineChart'].includes(String(c.type)) &&
          chartFieldUnitUsed(props(c)?.series),
      ),
    ],
  },
  'pie-legend-table': {
    minor: 64,
    legacyReadable: false,
    description: '饼图表格式图例、显式数值排序与类别顺序',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean =>
          c.type === 'pieChart' &&
          ['legend', 'sort', 'categoryOrder'].some((key): boolean => has(props(c), key)),
      ),
  },
  'chart-constant-values': {
    minor: 59,
    legacyReadable: false,
    description: '图表配置项常量取值及图表级空数据策略',
    usedAt: (document): string[] => componentPaths(document, (c): boolean => chartConstantCapability(c)),
  },
  'chart-echarts-option': {
    minor: 32,
    description: '柱状图、折线图、饼图高级 ECharts 呈现扩展',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          ['barChart', 'lineChart', 'pieChart'].includes(String(component.type)) &&
          has(props(component), 'echartsOption'),
      ).map((path): string => `${path}/props/echartsOption`),
  },
  'chart-local-filter': {
    minor: 29,
    description: 'Dashboard 图表左上角独立筛选与自定义选项',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          ['barChart', 'lineChart', 'pieChart', 'mapChart'].includes(String(component.type)) &&
          has(props(component), 'filter'),
      ),
  },
  'chart-label-presentation': {
    minor: 16,
    description: '类别标签全量展示与旋转、常驻节点数值标签',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          (component.type === 'barChart' || component.type === 'lineChart') &&
          (has(props(component), 'categoryLabels') || has(props(component), 'showValueLabels')),
      ),
  },
  'mixed-chart-series': {
    minor: 12,
    description: '柱线混合系列与显式坐标轴',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          component.type === 'barChart' &&
          (arrayValue(props(component)?.series) ?? []).some(
            (series): boolean => has(record(series), 'kind') || has(record(series), 'axis'),
          ),
      ),
  },
  'gauge-component': {
    minor: 0,
    description: 'gauge 仪表组件',
    usedAt: (document): string[] => componentPaths(document, (component): boolean => component.type === 'gauge'),
  },
  'map-hierarchy-filter': {
    minor: 0,
    description: '地图按层级维度筛选器下钻',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'mapChart' && has(props(component), 'hierarchyFilter'),
      ).map((path): string => `${path}/props/hierarchyFilter`),
  },
  'map-legend-bands': {
    minor: 0,
    description: '地图分档图例',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'mapChart' && has(props(component), 'legend'),
      ).map((path): string => `${path}/props/legend`),
  },
  'map-tooltip-fields': {
    minor: 0,
    description: '地图 tooltip 扩展字段',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'mapChart' && has(props(component), 'tooltipFields'),
      ).map((path): string => `${path}/props/tooltipFields`),
  },
  'map-regional-overview': {
    minor: 0,
    description: '地域概览地图与稳定字段匹配的固定摘要',
    usedAt: (document): string[] => [
      ...componentPaths(
        document,
        (component): boolean =>
          component.type === 'mapChart' && props(component)?.variant === 'regionalOverview',
      ).map((path): string => `${path}/props/variant`),
      ...componentPaths(
        document,
        (component): boolean => component.type === 'mapChart' && has(props(component), 'pinnedSummary'),
      ).map((path): string => `${path}/props/pinnedSummary`),
    ],
  },
} satisfies Record<string, PageCapabilityDefinition>;
