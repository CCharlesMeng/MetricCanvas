import { z } from 'zod';
import {
  MAX_QUERY_RESULT_WHERE_LEAVES,
  MAX_QUERY_RESULT_WHERE_VALUES,
  QUERY_PERIODS,
  type QueryResultWhere,
} from '../query/query-primitives';
import { MAX_QUERY_RESULT_VALUES } from '../query/query-result-limits';
import { computeZ } from './compute';
import { conditionZ } from './condition';
import { pagedJoinDataSourceZ } from './paged-join';
import { pagedUnionDataSourceZ } from './paged-union';
import { periodAggregationZ } from './period-aggregation';
import {
  defaultFieldValueFormatZ,
  fieldNameZ,
  fieldsZ,
  fieldValueZ,
  idZ,
  metricCodeZ,
  queryFieldsZ,
  standardFieldTypeZ,
  valueFormatPresetZ,
} from './primitives';

/**
 * 页面数据源的文档态形状（校验前，原始不可信文档）。
 *
 * 只服务于 `schema.ts` 的 JSON Schema 生成：query 页面数据源在文档中可以使用
 * 按角色分组的局部显式字段（`GroupedQueryFields`，定义见 `page-document.ts`），
 * `materializePageDocument` 会在解析接缝把它展开为扁平字段后才成为 `Page`。
 * 领域态类型（`Page`/`DataSources`）继续以 `data-source.ts` 的手写类型为准，
 * 不从这里推导——两者形状本就不同，保持文档态/领域态的分层。
 */

const dataRowZ = z.record(z.string(), fieldValueZ);

export const inlineSourceZ = z
  .object({
    type: z.literal('inline'),
    rows: z.array(dataRowZ),
  })
  .meta({ id: 'inlineSource' });

const dslItemZ = z.record(z.string(), z.unknown());

export const timeWindowZ = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('period'),
        unit: z.enum(['day', 'month', 'year']),
        offset: z.int().optional(),
      })
      .strict(),
    z
      .object({ kind: z.literal('lastN'), unit: z.enum(['day', 'month']), n: z.int().min(1) })
      .strict(),
    z.object({ kind: z.literal('yearToDate') }).strict(),
    z.object({ kind: z.literal('monthToDate') }).strict(),
    z
      .object({ kind: z.literal('toDate'), unit: z.enum(['month', 'year']) })
      .strict()
      .meta({
        deprecated: true,
        description: '兼容 6.3 的旧写法；新页面使用 yearToDate 或 monthToDate',
      }),
  ])
  .meta({ id: 'timeWindow' });

const resultLiteralZ = z.union([z.string(), z.number(), z.boolean()]);
export const queryResultWhereZ: z.ZodType<QueryResultWhere> = z
  .lazy((): z.ZodType<QueryResultWhere> =>
    z.union([
      z
        .object({ all: z.array(queryResultWhereZ).min(1).max(MAX_QUERY_RESULT_WHERE_LEAVES) })
        .strict(),
      z
        .object({ any: z.array(queryResultWhereZ).min(1).max(MAX_QUERY_RESULT_WHERE_LEAVES) })
        .strict(),
      z.object({ field: fieldNameZ, op: z.enum(['eq', 'ne']), value: resultLiteralZ }).strict(),
      z
        .object({
          field: fieldNameZ,
          op: z.enum(['in', 'notIn']),
          values: z.array(resultLiteralZ).min(1).max(MAX_QUERY_RESULT_WHERE_VALUES),
        })
        .strict(),
      z
        .object({ field: fieldNameZ, op: z.enum(['gt', 'gte', 'lt', 'lte']), value: z.number() })
        .strict(),
      z.object({ field: fieldNameZ, op: z.enum(['isNull', 'isNotNull']) }).strict(),
    ]),
  )
  .meta({ id: 'queryResultWhere' });

const bindingWhenZ = conditionZ
  .optional()
  .describe(
    '只读取同页筛选条件；允许时应用该维度谓词，拒绝时暂停谓词并保留筛选状态；错误或等待拒绝查询，省略沿用原行为',
  );
const dimensionOperatorZ = z
  .enum(['=', '!='])
  .optional()
  .describe('维度绑定包含或排除所选值；省略保持现有包含行为，多值 != 排除整个集合，清空不生成条件');
const timeFilterBindingBaseShape = {
  target: z.literal('time'),
  periodComparison: z
    .object({ kind: z.enum(['current', 'previousPeriod', 'previousYear']), fact: idZ.optional() })
    .strict()
    .optional(),
  window: timeWindowZ.optional(),
  queryField: z
    .string()
    .min(1)
    .describe('显式日期范围字段；对象期间省略字段与格式时默认生成周期类型和账期')
    .optional(),
  valueFormat: z.enum(['iso', 'compact', 'datetime']).optional(),
};
const periodPolicyZ = z
  .union([
    z
      .object({
        kind: z.literal('fixed'),
        period: z
          .enum(QUERY_PERIODS)
          .describe('固定消费期间的查询粒度；季/年允许扩大到完整自然季/年'),
      })
      .strict(),
    z
      .object({
        kind: z.literal('selection'),
        supportedPeriods: z
          .array(z.enum(QUERY_PERIODS))
          .min(1)
          .meta({ uniqueItems: true })
          .describe('作者确认的数据源可用粒度；不支持所选周期时拒绝，不回退'),
      })
      .strict(),
  ])
  .describe(
    '独立消费已应用的期间选择，独占查询 period/start/end；普通 display=period 时间绑定省略时默认跟随选择；对象查询生成周期类型与账期，单期等值、多期闭区间，仅支持年季月；自定义字段与非期间绑定保留原行为',
  )
  .optional();

const nonTimeFilterBindingBranches = [
  z
    .object({
      target: z.literal('dimension'),
      queryField: z.string().min(1),
      operator: dimensionOperatorZ,
      when: bindingWhenZ,
    })
    .strict(),
  // 层级维度筛选器逐级声明谓词字段(ADR-0084);层级 id 为键。
  z
    .object({
      target: z.literal('dimension'),
      operator: dimensionOperatorZ,
      when: bindingWhenZ,
      levelQueryFields: z.record(idZ, z.string().min(1)).meta({ minProperties: 2 }),
    })
    .strict(),
  // 非维度筛选器的三支谓词(ADR-0085)。
  z
    .object({
      target: z.literal('timePoint'),
      queryField: z.string().min(1),
      valueFormat: z.enum(['iso', 'compact']).optional(),
    })
    .strict(),
  z
    .object({
      target: z.literal('boolean'),
      queryField: z.string().min(1),
      whenTrue: z.array(z.string().min(1)),
      whenFalse: z.array(z.string().min(1)).min(1).optional(),
    })
    .strict(),
  z
    .object({
      target: z.literal('numberRange'),
      metric: z.string().min(1).optional(),
      metricByFilter: z
        .object({ filterId: idZ, cases: z.record(z.string().min(1), z.string().min(1)) })
        .strict()
        .optional(),
    })
    .strict(),
] as const;

const filterBindingsZ = z.record(
  idZ,
  z.union([
    nonTimeFilterBindingBranches[0],
    nonTimeFilterBindingBranches[1],
    z.object({ ...timeFilterBindingBaseShape, periodPolicy: periodPolicyZ }).strict(),
    nonTimeFilterBindingBranches[2],
    nonTimeFilterBindingBranches[3],
    nonTimeFilterBindingBranches[4],
  ]),
);

const timeModeFilterBindingsZ = z.record(
  idZ,
  z.union([
    nonTimeFilterBindingBranches[0],
    nonTimeFilterBindingBranches[1],
    z.object(timeFilterBindingBaseShape).strict(),
    nonTimeFilterBindingBranches[2],
    nonTimeFilterBindingBranches[3],
    nonTimeFilterBindingBranches[4],
  ]),
);

const queryCasesZ = z
  .object({
    filterId: idZ,
    cases: z
      .record(
        z.string().min(1),
        z
          .object({
            body: z.object({ dsl_list: z.array(dslItemZ).length(1) }).strict(),
            filterBindings: timeModeFilterBindingsZ,
          })
          .strict(),
      )
      .meta({ minProperties: 1 }),
  })
  .strict();

export const dqeQueryZ = z
  .object({
    language: z.literal('dqe'),
    periodAggregation: periodAggregationZ
      .optional()
      .describe('按期间启用逐字段求和或月均值平均；仅支持完整普通指标查询，不改变其他期间的查询'),
    resultBindings: z
      .array(
        z
          .object({
            source: idZ,
            field: fieldNameZ,
            target: z.literal('dimension'),
            queryField: z.string().min(1),
            maxValues: z.int().min(1).max(MAX_QUERY_RESULT_VALUES),
            where: queryResultWhereZ.optional(),
          })
          .strict(),
      )
      .min(1)
      .optional(),
    body: z
      .object({
        dsl_list: z.array(dslItemZ).length(1),
      })
      .strict()
      .optional(),
    paramBindings: z
      .record(
        idZ,
        z.discriminatedUnion('target', [
          z.object({ target: z.literal('dimension'), queryField: z.string().min(1) }).strict(),
          z
            .object({
              target: z.literal('time'),
              window: timeWindowZ,
              queryField: z.string().min(1).optional(),
              valueFormat: z.enum(['iso', 'compact', 'datetime']).optional(),
            })
            .strict(),
        ]),
      )
      .optional(),
    filterBindings: filterBindingsZ.optional(),
    timeModes: queryCasesZ.optional(),
    queryModes: z
      .object({
        filterId: idZ,
        cases: z
          .record(
            z.string().min(1),
            z
              .object({
                body: z.object({ dsl_list: z.array(dslItemZ).length(1) }).strict(),
                filterBindings: filterBindingsZ,
                fieldMappings: z
                  .record(fieldNameZ, z.string().min(1))
                  .meta({ minProperties: 1 })
                  .optional(),
              })
              .strict(),
          )
          .meta({ minProperties: 1 }),
      })
      .strict()
      .optional(),
  })
  .meta({ id: 'dqeQuery' });

/**
 * 页面查询定义:以 language 为判别符的判别联合(ADR-0034),dqeQueryZ 是
 * 其中一支。协议闭集的真源是 `../query`(QUERY_LANGUAGES),新增协议分支
 * 时两处同步扩展,编译期守护见领域态类型旁的闭集覆盖断言。
 */
export const pageQueryZ = z.discriminatedUnion('language', [dqeQueryZ]).meta({ id: 'pageQuery' });

export const embeddedInitialRowsZ = z
  .object({
    capturedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/),
    // 原始查询单元格先由 queryField 归一化；数值异常对象也须能到达容错接缝。
    // 明细结构、维度类型和映射字段仍由 normalizeQueryRows 严格验证。
    rows: z.array(z.record(z.string(), z.unknown())),
    totalCount: z.int().min(0).optional(),
  })
  .meta({ id: 'embeddedInitialRows' });

export const querySourceZ = z
  .object({
    type: z.literal('query'),
    resultScope: z.literal('complete').optional(),
    initial: embeddedInitialRowsZ.optional(),
    query: pageQueryZ,
  })
  .meta({ id: 'querySource' });

export const dataSourceRowFilterRuleZ = z
  .object({
    field: fieldNameZ,
    in: idZ.meta({
      description:
        '命名白名单集合标识（如内建 region-dept / rep-office，或集成应用注入的 valueSets 键）',
    }),
  })
  .strict()
  .meta({ id: 'dataSourceRowFilterRule' });

const dataSourceRowFilterZ = z
  .array(dataSourceRowFilterRuleZ)
  .min(1)
  .meta({
    description:
      '完整本地结果数据源的命名集合行过滤；集成应用注入 valueSets 优先，未传入时对 region-dept / rep-office 自动桥接 IOC 页头候选树，候选不可用时降级保留源数据',
  });

export const inlineDataSourceZ = z
  .object({
    fields: fieldsZ,
    compute: computeZ.optional(),
    rowFilter: dataSourceRowFilterZ.optional(),
    source: inlineSourceZ,
  })
  .meta({ id: 'inlineDataSource' });

const groupedStandardQueryFieldZ = z.object({
  queryField: z.string().min(1),
  type: standardFieldTypeZ,
  label: z.string().min(1).optional(),
  unit: z.string().min(1).optional(),
  nullable: z.boolean().optional(),
  collapsible: z.boolean().optional(),
  defaultFormat: defaultFieldValueFormatZ.optional(),
});

const groupedMoneyQueryFieldZ = z.object({
  queryField: z.string().min(1),
  type: z.literal('money'),
  currency: z.enum(['CNY', 'USD']),
  label: z.string().min(1).optional(),
  unit: z.string().min(1).optional(),
  nullable: z.boolean().optional(),
  collapsible: z.boolean().optional(),
  defaultFormat: valueFormatPresetZ.optional(),
});

const groupedDimensionQueryFieldGroupZ = z
  .record(fieldNameZ, groupedStandardQueryFieldZ)
  .meta({ id: 'groupedDimensionQueryFieldGroup', minProperties: 1 });

const groupedMeasureQueryFieldGroupZ = z
  .record(
    fieldNameZ,
    z.discriminatedUnion('type', [
      groupedStandardQueryFieldZ.extend({ metricCode: metricCodeZ.optional() }),
      groupedMoneyQueryFieldZ.extend({ metricCode: metricCodeZ.optional() }),
    ]),
  )
  .meta({ id: 'groupedMeasureQueryFieldGroup', minProperties: 1 });

const groupedQueryFieldsZ = z
  .object({
    dimensions: groupedDimensionQueryFieldGroupZ.optional(),
    measures: groupedMeasureQueryFieldGroupZ.optional(),
  })
  .meta({
    id: 'groupedQueryFields',
    anyOf: [{ required: ['dimensions'] }, { required: ['measures'] }],
  });

export const queryDataSourceDocumentZ = z
  .object({
    fields: z.union([queryFieldsZ, groupedQueryFieldsZ]),
    compute: computeZ.optional(),
    rowFilter: dataSourceRowFilterZ.optional(),
    source: querySourceZ,
  })
  .meta({ id: 'queryDataSource' });

export const dataSourceDocumentZ = z
  .union([inlineDataSourceZ, queryDataSourceDocumentZ, pagedJoinDataSourceZ, pagedUnionDataSourceZ])
  .meta({ id: 'dataSource' });
