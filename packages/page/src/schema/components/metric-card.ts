import { z } from 'zod';
import { visibilityShape } from '../condition';
import {
  componentIdZ,
  componentLayoutZ,
  fieldBindingZ,
  metricCodeZ,
  metricDataZ,
  nonEmptyTextValueZ,
  textValueZ,
} from '../primitives';
import { actionsZ, metricRowActionZ } from '../actions';
import { componentCatalogRegistry } from '../registry';
import { colorRuleZ } from '../presentation';

const metricCardChangeZ = z
  .object({
    label: nonEmptyTextValueZ,
    field: fieldBindingZ,
    unit: textValueZ.optional(),
    tone: z.enum(['auto', 'neutral', 'positive', 'danger']).optional(),
    colorRule: colorRuleZ.optional(),
    action: metricRowActionZ
      .optional()
      .describe(
        '该子指标变化项独立执行的点击动作（切换 Tab、联动表格表头筛选或页内锚点滚动定位）。',
      ),
    ...visibilityShape,
  })
  .strict();

const metricCardRowZ = z
  .object({
    label: nonEmptyTextValueZ,
    /** 与主值同排的短上下文，例如统计窗口“近60天”。 */
    context: textValueZ.optional(),
    valueField: fieldBindingZ,
    showDefinition: z
      .boolean()
      .optional()
      .describe('开启后沿 valueField 读取 metricCode，并在该指标名称右侧显示问号。'),
    definition: nonEmptyTextValueZ
      .optional()
      .describe('该指标行的静态指标说明文案，悬停或点击问号后在气泡内直接展示，不依赖外部指标定义服务。'),
    /** 显式将该行的非空主值声明为组件 actions 的触发入口。 */
    link: z.boolean().optional(),
    action: metricRowActionZ
      .optional()
      .describe(
        '该指标值独立执行的点击动作（切换 Tab、联动表格表头筛选或页内锚点滚动定位）；与同一行的 link: true 互斥。',
      ),
    unit: textValueZ.optional(),
    changes: z.array(metricCardChangeZ).optional(),
  })
  .strict();

const metricCardPrimaryRowZ = metricCardRowZ.extend({
  colorRule: colorRuleZ.optional().describe('主指标数值的着色规则'),
});

const metricCardProgressZ = z
  .object({
    valueField: fieldBindingZ,
    label: textValueZ.optional(),
    ringPercent: z.number().min(0).max(100).optional(),
  })
  .strict();

const metricCardLayoutZ = componentLayoutZ
  .extend({
    before: z
      .object({
        text: nonEmptyTextValueZ,
        gap: z.literal([4, 8, 12, 16, 24]).optional(),
      })
      .strict()
      .optional(),
  })
  .meta({ id: 'metricCardLayout' });

export const metricCardComponentZ = z
  .object({
    id: componentIdZ,
    ...visibilityShape,
    type: z.literal('metricCard'),
    layout: metricCardLayoutZ,
    data: metricDataZ,
    props: z
      .object({
        title: textValueZ.optional(),
        tipCode: metricCodeZ
          .optional()
          .describe('指标定义气泡使用的静态指标编码，展示于主标题或无主标题单行卡片的指标名称旁。'),
        definition: nonEmptyTextValueZ
          .optional()
          .describe('指标定义气泡使用的静态说明文案，展示于主标题或无主标题单行卡片的指标名称旁，不依赖外部指标定义服务。'),
        variant: z
          .enum([
            'summary',
            'activityProgress',
            'compactSummary',
            'dualSummary',
            'compactStrip',
            'compactStack',
            'primaryDetail',
          ])
          .optional(),
        secondaryTitle: nonEmptyTextValueZ.optional(),
        rows: z.array(metricCardPrimaryRowZ).min(1),
        secondaryRows: z.array(metricCardRowZ).min(1).optional(),
        panelLayout: z.enum(['stacked', 'twoColumn']).optional(),
        showTrendArrows: z.boolean().optional(),
        progress: metricCardProgressZ.optional(),
        actions: actionsZ.optional(),
      })
      .strict(),
  })
  .strict()
  .meta({ id: 'metricCardComponent' });

componentCatalogRegistry.add(metricCardComponentZ, {
  label: '指标卡',
  aliases: ['KPI卡', '数字卡'],
  purpose: '突出一个或少量核心指标的当前值、变化值与可选完成率',
  chooseWhen: ['总额、数量、完成率、KPI、核心指标、年度活动进展'],
  dataShape: '单行或少量行；至少一个 metric 字段，可选变化值和完成率 metric',
  authoringShape: {
    bindsData: true,
    dimensions: { min: 0, max: 0 },
    measures: { min: 1 },
    maxRows: 3,
  },
  title: 'optional',
  defaultSpan: 3,
});
