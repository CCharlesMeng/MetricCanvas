import { z } from 'zod';
import { rowKinds } from '../compute';
import { idZ, fieldNameZ } from './primitives';

/**
 * 受控计算阶段的封闭具名算子(ADR-0046)。
 * 参数只有字段引用与封闭枚举——没有可求值的字符串,没有通用运算。
 */

const rowKindMarkZ = z
  .object({
    field: fieldNameZ,
    value: z.enum(rowKinds),
  })
  .strict()
  .meta({
    id: 'rowKindMark',
    description: '折叠行写入的行类别字段与取值；表格按同一闭集识别呈现档位',
  });

export const ratioOperatorZ = z
  .object({
    op: z.literal('ratio'),
    numerator: fieldNameZ,
    denominator: fieldNameZ,
    output: fieldNameZ,
    onZeroDenominator: z.enum(['null', 'zero']).meta({
      description: '分母为零或缺失时取空还是取零；必须显式声明，默认值会静默改数',
    }),
    scale: z
      .literal(100)
      .optional()
      .meta({
        description:
          '输出刻度；缺省产出 0–1 分数，100 产出 0–100。闭集只有 100，' +
          '开放数值等于在算子里引入乘法表达式',
      }),
  })
  .strict();

export const deltaOperatorZ = z
  .object({
    op: z.literal('delta'),
    minuend: fieldNameZ,
    subtrahend: fieldNameZ,
    output: fieldNameZ,
  })
  .strict();

const groupSubtotalOperatorZ = z
  .object({
    op: z.literal('groupSubtotal'),
    allMissing: z.enum(['null', 'zero']).optional(),
    groupBy: fieldNameZ,
    measures: z.array(fieldNameZ).min(1).meta({ uniqueItems: true }),
    rowKind: rowKindMarkZ,
    labelSuffix: z.string().min(1).optional(),
  })
  .strict();

const grandTotalOperatorZ = z
  .object({
    op: z.literal('grandTotal'),
    allMissing: z.enum(['null', 'zero']).optional(),
    measures: z.array(fieldNameZ).min(1).meta({ uniqueItems: true }),
    rowKind: rowKindMarkZ,
    label: z.object({ field: fieldNameZ, value: z.string().min(1) }).strict(),
  })
  .strict();

const pivotColumnZ = z
  .object({
    valueField: fieldNameZ.optional(),
    output: fieldNameZ,
    categories: z.array(z.string().min(1)).min(1).meta({
      uniqueItems: true,
      description: '有序类别取值，取第一个命中的',
    }),
  })
  .strict();

const pivotOperatorZ = z
  .object({
    op: z.literal('pivot'),
    categoryField: fieldNameZ,
    valueField: fieldNameZ,
    columns: z.array(pivotColumnZ).min(1),
    keyFields: z.array(fieldNameZ).meta({ uniqueItems: true }).optional(),
  })
  .strict();

const joinAggregateOperatorZ = z
  .object({
    op: z.literal('joinAggregate'),
    source: idZ,
    keys: z.array(z.object({ local: fieldNameZ, foreign: fieldNameZ }).strict()).meta({
      description: '关联维度键；6.83起显式空数组把独立单行结果复制到全部主行，仅允许unique',
    }),
    values: z
      .array(
        z
          .object({
            field: fieldNameZ,
            output: fieldNameZ,
            aggregate: z.enum(['unique', 'sum']),
            onMissing: z.enum(['null', 'zero']).optional(),
          })
          .strict(),
      )
      .min(1),
    onMissing: z.literal('null'),
  })
  .strict();

const unionKeysOperatorZ = z
  .object({
    op: z.literal('unionKeys'),
    sources: z
      .array(idZ)
      .min(1)
      .meta({ uniqueItems: true, description: '按声明顺序参与组织键并集的完整结果数据源 ID' }),
    keys: z.array(fieldNameZ).min(1).meta({
      uniqueItems: true,
      description: '各来源及产出字段契约中同名、类型与单位相容的标量维度键；只投影键',
    }),
  })
  .strict();

const sumFieldsOperatorZ = z
  .object({
    op: z.literal('sumFields'),
    fields: z.array(fieldNameZ).min(1).meta({ uniqueItems: true }),
    output: fieldNameZ,
    onMissing: z.enum(['null', 'ignore', 'zero']),
  })
  .strict();
const cagrOperatorZ = z
  .object({
    op: z.literal('cagr'),
    beginning: fieldNameZ,
    ending: fieldNameZ,
    periods: fieldNameZ,
    output: fieldNameZ,
    scale: z.literal(100).optional(),
  })
  .strict();

const timeFillOperatorZ = z
  .object({
    op: z.literal('timeFill'),
    timeField: fieldNameZ,
    granularity: z.enum(['day', 'month']),
    format: z.enum(['iso', 'compact']),
    range: z.union([
      z.object({ from: z.string().min(1), to: z.string().min(1) }).strict(),
      z.object({ currentYearOffset: z.int().min(-100).max(100) }).strict(),
      z.object({ filter: idZ }).strict(),
    ]),
    measures: z.array(fieldNameZ).min(1).meta({ uniqueItems: true }),
    groupBy: z.array(fieldNameZ).min(1).meta({ uniqueItems: true }).optional(),
  })
  .strict();
const selectFieldOperatorZ = z
  .object({
    op: z.literal('selectField'),
    filter: idZ,
    cases: z.record(z.string().min(1), fieldNameZ).meta({ minProperties: 1 }),
    defaultMode: z.string().min(1),
    output: fieldNameZ,
  })
  .strict();

const distinctOperatorZ = z
  .object({
    op: z.literal('distinct'),
    keys: z.array(fieldNameZ).min(1).meta({ uniqueItems: true, description: '严格去重标量键' }),
  })
  .strict();

export const computeOperatorZ = z
  .discriminatedUnion('op', [
    joinAggregateOperatorZ,
    sumFieldsOperatorZ,
    cagrOperatorZ,
    timeFillOperatorZ,
    selectFieldOperatorZ,
    ratioOperatorZ,
    deltaOperatorZ,
    groupSubtotalOperatorZ,
    grandTotalOperatorZ,
    pivotOperatorZ,
    unionKeysOperatorZ,
    distinctOperatorZ,
  ])
  .meta({ id: 'computeOperator' });

export const computeZ = z.array(computeOperatorZ).min(1).meta({
  id: 'compute',
  description: '页面数据源的受控计算阶段；算子按声明顺序作用于已归一化的行集',
});
