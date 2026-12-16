import { z } from 'zod';
import {
  fieldSeriesSourceZ,
  constantSeriesSourceZ,
  fieldValueSourceZ,
  constantValueSourceZ,
  chartEmptyBehaviorZ,
} from '../chart-value';
import { visibilityShape } from '../condition';
import type { JsonValue } from '../../query/query-primitives';
import {
  componentIdZ,
  componentLayoutZ,
  fieldBindingZ,
  nonEmptyTextValueZ,
  scalarZ,
  valueFormatPresetZ,
  mainDataZ,
  textValueZ,
} from '../primitives';
import { actionsZ } from '../actions';
import { componentCatalogRegistry } from '../registry';
import { tableSortZ } from '../../table/query-view';
import { categoryLabelsZ, colorRuleZ, markerColorRuleZ } from '../presentation';

const chartOptionValueZ: z.ZodType<JsonValue> = z
  .lazy((): z.ZodType<JsonValue> =>
    z.union([
      z.string(),
      z.number(),
      z.boolean(),
      z.null(),
      z.array(chartOptionValueZ),
      z.record(z.string(), chartOptionValueZ),
    ]),
  )
  .meta({ id: 'chartOptionValue' });
export const chartOptionZ = z.record(z.string(), chartOptionValueZ).meta({
  id: 'chartOption',
  description: '高级 ECharts 呈现 JSON；数据、结构和交互由引擎管理，不执行代码',
});

const seriesShape = {
  label: textValueZ.optional(),
  ...visibilityShape,
  unit: textValueZ
    .optional()
    .meta({ description: '系列展示单位：图例名称、数值标签及悬浮提示共用；不执行缩放' }),
};
const chartFieldSeriesSourceZ = fieldSeriesSourceZ.extend({
  tooltip: z
    .object({ colorRule: colorRuleZ })
    .strict()
    .optional()
    .describe('悬浮提示中该字段系列的数值呈现'),
});
export const chartSeriesZ = z
  .union([
    chartFieldSeriesSourceZ.extend(seriesShape).strict(),
    constantSeriesSourceZ.extend(seriesShape).strict(),
  ])
  .meta({ id: 'chartSeries' });

export const barSeriesRoleZ = z.enum(['actual', 'forecast']);

/** 柱状图独有的业务系列语义；折线图继续使用未扩展的 chartSeriesZ。 */
const barSeriesShape = {
  ...seriesShape,
  kind: z.enum(['bar', 'line']).optional(),
  axis: z.enum(['primary', 'secondary']).optional(),
  role: barSeriesRoleZ.optional(),
  stackOrder: z.number().int().optional(),
};
export const barChartSeriesZ = z
  .union([
    chartFieldSeriesSourceZ
      .extend({
        ...barSeriesShape,
        markerColorRule: markerColorRuleZ
          .optional()
          .describe('仅字段折线系列可声明，按原始值选择圆点颜色'),
        aggregate: z.literal('avg').optional().meta({
          description:
            '对当前图表全部有效字段值求算术平均，并在每个类别显示同一均值柱；0参与、空值跳过',
        }),
      })
      .strict(),
    constantSeriesSourceZ.extend(barSeriesShape).strict(),
  ])
  .meta({ id: 'barChartSeries' });

export const barChartComponentZ = z
  .object({
    id: componentIdZ,
    ...visibilityShape,
    type: z.literal('barChart'),
    layout: componentLayoutZ,
    data: mainDataZ,
    props: z
      .object({
        title: textValueZ.optional(),
        emptyBehavior: chartEmptyBehaviorZ.optional(),
        echartsOption: chartOptionZ.optional(),
        variant: z.literal('reportForecast').optional(),
        categoryField: fieldBindingZ,
        seriesField: fieldBindingZ
          .optional()
          .describe(
            '按维度取值将长表动态拆分为多个柱系列；声明时 series 仅允许 1 个字段度量且不支持双轴/混合/均值/预测/order',
          ),
        order: tableSortZ
          .optional()
          .describe('按 main 数据槽的结果字段排序类别，省略时沿用数据源行序'),
        series: z.array(barChartSeriesZ).min(1),
        stacked: z.boolean().optional(),
        rounded: z.boolean().optional(),
        showSegmentLabels: z.boolean().optional(),
        showStackTotalLabels: z.boolean().optional(),
        horizontal: z.boolean().optional(),
        dualAxis: z.boolean().optional(),
        categoryLabels: categoryLabelsZ.optional(),
        showValueLabels: z.boolean().optional(),
        actions: actionsZ.optional(),
      })
      .strict(),
  })
  .strict()
  .meta({ id: 'barChartComponent' });

componentCatalogRegistry.add(barChartComponentZ, {
  label: '柱状图',
  aliases: ['条形图', '柱图', '分组柱图', '堆叠柱图', '柱线混合图'],
  purpose: '比较离散类别之间的大小或展示分类分布',
  chooseWhen: ['区域/渠道/产品对比', '分类分布', '多指标类别比较', '同类别维度的长表分组/堆叠对比'],
  dataShape:
    '一个 dimension 类别字段 + 一个或多个 metric 字段；或类别 dimension + seriesField 分类 dimension + 一个 metric 字段',
  authoringShape: {
    bindsData: true,
    dimensions: { min: 1, max: 2 },
    measures: { min: 1 },
  },
  title: 'optional',
  defaultSpan: 6,
});

export const lineChartComponentZ = z
  .object({
    id: componentIdZ,
    ...visibilityShape,
    type: z.literal('lineChart'),
    layout: componentLayoutZ,
    data: mainDataZ,
    props: z
      .object({
        title: textValueZ.optional(),
        emptyBehavior: chartEmptyBehaviorZ.optional(),
        echartsOption: chartOptionZ.optional(),
        xField: fieldBindingZ,
        seriesField: fieldBindingZ
          .optional()
          .describe(
            '按维度取值将长表动态拆分为多条折线系列；声明时 series 仅允许 1 个字段度量且不支持双轴',
          ),
        series: z.array(chartSeriesZ).min(1),
        smooth: z.boolean().optional(),
        areaGradient: z.boolean().optional(),
        stacked: z.boolean().optional(),
        dualAxis: z.boolean().optional(),
        showPointLabels: z.boolean().optional(),
        categoryLabels: categoryLabelsZ.optional(),
        showValueLabels: z.boolean().optional(),
        hideYAxis: z.boolean().optional(),
        actions: actionsZ.optional(),
      })
      .strict(),
  })
  .strict()
  .meta({ id: 'lineChartComponent' });

componentCatalogRegistry.add(lineChartComponentZ, {
  label: '折线图',
  aliases: ['线图', '趋势图', '多线折线图', '多系列折线图'],
  purpose: '展示指标随时间或有序维度的变化趋势',
  chooseWhen: [
    '趋势、走势、按日/月变化、时间序列',
    '同时间轴、同单位、同量级的多指标或多对象合并趋势',
  ],
  dataShape:
    '一个 date/datetime/dimension 横轴字段 + 一个或多个 metric 字段；或横轴 dimension + seriesField 分类 dimension + 一个 metric 字段',
  authoringShape: {
    bindsData: true,
    dimensions: { min: 1, max: 2 },
    measures: { min: 1 },
  },
  title: 'optional',
  defaultSpan: 8,
});

const pieLegendColumnPresentation = {
  unit: textValueZ
    .optional()
    .meta({ description: '仅在非缺失值后以一个空格追加的单位；缺省不追加，不改变计算值' }),
  align: z
    .enum(['left', 'center', 'right'])
    .optional()
    .meta({ description: '本列列头与数据共同对齐；缺省保持数值列右对齐' }),
};

const pieLegendColumnZ = z
  .union([
    z
      .object({
        label: nonEmptyTextValueZ,
        field: fieldBindingZ,
        ...pieLegendColumnPresentation,
        colorRule: colorRuleZ.optional(),
      })
      .strict(),
    z
      .object({
        label: nonEmptyTextValueZ,
        value: z.literal('percentage'),
        format: valueFormatPresetZ.optional(),
        ...pieLegendColumnPresentation,
      })
      .strict(),
  ])
  .meta({ id: 'pieLegendColumn' });

const pieLegendZ = z
  .object({
    type: z.literal('table'),
    position: z.enum(['left', 'right']).optional(),
    categoryLabel: textValueZ.optional(),
    columns: z.array(pieLegendColumnZ).min(1),
  })
  .strict()
  .meta({ id: 'pieLegend' });

const piePropsShape = {
  sort: z.enum(['asc', 'desc']).optional(),
  categoryOrder: z.array(scalarZ).min(1).optional(),
  legend: pieLegendZ.optional(),
  title: textValueZ.optional(),
  emptyBehavior: chartEmptyBehaviorZ.optional(),
  echartsOption: chartOptionZ.optional(),
  variant: z.literal('compactRing').optional(),
  categoryField: fieldBindingZ,
  ring: z
    .string()
    .regex(/^\d{1,2}%$/)
    .optional(),
  labelLine: z.boolean().optional(),
  actions: actionsZ.optional(),
};
export const pieChartComponentZ = z
  .object({
    id: componentIdZ,
    ...visibilityShape,
    type: z.literal('pieChart'),
    layout: componentLayoutZ,
    data: mainDataZ,
    props: z.union([
      fieldValueSourceZ.extend(piePropsShape).strict(),
      constantValueSourceZ.extend(piePropsShape).strict(),
    ]),
  })
  .strict()
  .meta({ id: 'pieChartComponent' });

componentCatalogRegistry.add(pieChartComponentZ, {
  label: '饼图',
  aliases: ['圆饼图', '环形图'],
  purpose: '展示少量类别对整体的占比或构成',
  chooseWhen: ['占比、构成、份额，且类别数量较少'],
  dataShape: '一个 dimension 类别字段 + 一个 metric 数值字段',
  authoringShape: {
    bindsData: true,
    dimensions: { min: 1, max: 1 },
    measures: { min: 1, max: 1 },
  },
  title: 'optional',
  defaultSpan: 4,
});
