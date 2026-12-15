import { walkDocumentComponents } from '../components/component-walk';
import { dqeRecord, isObjectDqeItem } from '../query/dqe-object';
import { periodCapabilityPaths, quarterQueryCapabilityPaths } from '../period/period-capability';
import {
  comparisonCapabilityPaths,
  comparisonJoinCapabilityPaths,
} from '../validate/period-comparison-validation';
import { hasNumericDimensionMeasure } from '../query/query-output-measures';
import {
  dataSourcePaths,
  escapePointer,
  filterPaths,
  has,
  nonEmptyArray,
  props,
  record,
  resultFieldPropertyPaths,
  type Json,
  type PageCapabilityDefinition,
} from './helpers';
import { numberRangeTablePaths } from './table-capabilities';

function bindingWhenUsed(query: Record<string, unknown> | undefined): boolean {
  if (!query) {
    return false;
  }
  const cases = record(query.queryModes) ?? record(query.timeModes);
  const leaves = cases ? Object.values(record(cases.cases) ?? {}) : [query];
  return leaves.some((leaf) =>
    Object.values(record(record(leaf)?.filterBindings) ?? {}).some((binding) =>
      has(record(binding), 'when'),
    ),
  );
}

function bindingOperatorUsed(query: Record<string, unknown> | undefined): boolean {
  if (!query) {
    return false;
  }
  const cases = record(query.queryModes) ?? record(query.timeModes);
  const leaves = cases ? Object.values(record(cases.cases) ?? {}) : [query];
  return leaves.some((leaf) =>
    Object.values(record(record(leaf)?.filterBindings) ?? {}).some((binding) =>
      has(record(binding), 'operator'),
    ),
  );
}

/** 6.6 起时间引用连同窗口写在查询体里；未用引用形状时为 undefined。 */
function queryTimeReference(dataSource: Json): Json | undefined {
  const body = record(record(record(dataSource.source)?.query)?.body);
  const first = Array.isArray(body?.dsl_list) ? record(body.dsl_list[0]) : undefined;
  const time = record(record(first?.filter)?.time);
  return typeof time?.param === 'string' ? time : undefined;
}

function ratioScalePaths(document: unknown): string[] {
  const dataSources = record(record(document)?.dataSources) ?? {};
  return Object.entries(dataSources).flatMap(([sourceId, candidate]) => {
    const compute = record(candidate)?.compute;
    if (!Array.isArray(compute)) {
      return [];
    }
    return compute.flatMap((operatorCandidate, index) => {
      const operator = record(operatorCandidate);
      return operator?.op === 'ratio' && has(operator, 'scale')
        ? [`/dataSources/${escapePointer(sourceId)}/compute/${index}/scale`]
        : [];
    });
  });
}

function queryLeaves(query: Json | undefined): unknown[] {
  if (!query) {
    return [];
  }
  return [
    query,
    ...Object.values(record(record(query.queryModes)?.cases) ?? {}),
    ...Object.values(record(record(query.timeModes)?.cases) ?? {}),
  ];
}

function usesObjectQuery(source: unknown): boolean {
  const query = record(record(source)?.query);
  if (!query) {
    return false;
  }
  return queryLeaves(query).some((leaf) => {
    const items = record(record(leaf)?.body)?.dsl_list;
    return Array.isArray(items) && items.some(isObjectDqeItem);
  });
}

function usesObjectPeriodBinding(value: unknown): boolean {
  const query = dqeRecord(value);
  const selection = dqeRecord(query.queryModes);
  if (selection.cases) {
    return Object.values(dqeRecord(selection.cases)).some(usesObjectPeriodBinding);
  }
  const items = dqeRecord(query.body).dsl_list;
  if (!Array.isArray(items) || !isObjectDqeItem(items[0])) {
    return false;
  }
  return Object.values(dqeRecord(query.filterBindings)).some((entry) => {
    const binding = dqeRecord(entry);
    return binding.target === 'time' && !binding.queryField && !binding.valueFormat;
  });
}

function usesObjectPeriodRangeBinding(value: unknown): boolean {
  const query = dqeRecord(value);
  const selection = dqeRecord(query.queryModes);
  if (selection.cases) {
    return Object.values(dqeRecord(selection.cases)).some(usesObjectPeriodRangeBinding);
  }
  const items = dqeRecord(query.body).dsl_list;
  if (!Array.isArray(items) || !isObjectDqeItem(items[0])) {
    return false;
  }
  return Object.values(dqeRecord(query.filterBindings)).some((entry) => {
    const binding = dqeRecord(entry);
    return (
      binding.target === 'time' &&
      !!binding.queryField &&
      !!binding.valueFormat &&
      !!binding.periodPolicy
    );
  });
}

function usesMetricFieldTime(source: unknown): boolean {
  const query = record(record(source)?.query);
  if (!query) {
    return false;
  }
  return queryLeaves(query).some((value) => {
    const leaf = record(value);
    const items = record(leaf?.body)?.dsl_list;
    if (!Array.isArray(items) || !items.length || items.some(isObjectDqeItem)) {
      return false;
    }
    return Object.values(record(leaf?.filterBindings) ?? {}).some((entry) => {
      const binding = record(entry);
      return binding?.target === 'time' && has(binding, 'queryField');
    });
  });
}

function unboundedRecordRows(source: unknown): boolean {
  const config = record(source);
  const limits = record(config?.records);
  return config?.type === 'pagedJoin' && !!limits && limits.maxRows === undefined;
}

function hasEmptyBooleanMembership(query: Json | undefined): boolean {
  return queryLeaves(query).some((leaf) =>
    Object.values(record(record(leaf)?.filterBindings) ?? {}).some((value) => {
      const binding = record(value);
      return (
        binding?.target === 'boolean' &&
        Array.isArray(binding.whenTrue) &&
        binding.whenTrue.length === 0
      );
    }),
  );
}

export const queryAndComputeCapabilities = {
  'object-period-range-binding': {
    minor: 152,
    legacyReadable: false,
    description: '对象日期范围绑定组合 periodPolicy 同步覆写周期类型并下推闭区间',
    usedAt: (document) =>
      dataSourcePaths(document, (data) =>
        usesObjectPeriodRangeBinding(record(data.source)?.query),
      ).map((path) => `${path}/source/query`),
  },
  'data-source-distinct': {
    minor: 152,
    legacyReadable: false,
    description: '完整数据源 compute 支持按声明键严格去重（distinct）',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          Array.isArray(data.compute) && data.compute.some((op) => record(op)?.op === 'distinct'),
      ).map((path) => `${path}/compute`),
  },
  'data-source-row-filter': {
    minor: 151,
    legacyReadable: false,
    description:
      '完整本地结果数据源支持按命名集合（rowFilter）过滤行，支持集成应用 valueSets 与 IOC region 候选树桥接',
    usedAt: (document) =>
      dataSourcePaths(document, (data) => nonEmptyArray(data.rowFilter)).map(
        (path) => `${path}/rowFilter`,
      ),
  },
  'paged-join-auto-pagination': {
    minor: 118,
    legacyReadable: false,
    description: '记录组合源自动选择主查询分页或完整关联，保留全部来源条件',
    usedAt: (document) =>
      dataSourcePaths(document, (data) => {
        const source = record(data.source);
        return source?.type === 'pagedJoin' && record(source.pagination)?.mode === 'auto';
      }).map((path) => `${path}/source/pagination/mode`),
  },
  'paged-join-record-timeout-180': {
    minor: 117,
    legacyReadable: false,
    description: '记录关联单批超时允许超过120秒，最多180秒',
    usedAt: (document) =>
      dataSourcePaths(document, (data) => {
        const source = record(data.source);
        const timeoutMs = record(source?.records)?.timeoutMs;
        return source?.type === 'pagedJoin' && typeof timeoutMs === 'number' && timeoutMs > 120000;
      }).map((path) => `${path}/source/records/timeoutMs`),
  },
  'dimension-binding-operator': {
    minor: 114,
    legacyReadable: false,
    description: '普通与层级维度绑定显式包含或排除所选值',
    usedAt: (document) =>
      dataSourcePaths(document, (data) =>
        bindingOperatorUsed(record(record(data.source)?.query)),
      ).map((path) => `${path}/source/query`),
  },
  'object-period-binding': {
    minor: 101,
    legacyReadable: false,
    description: '对象查询默认按周期类型和账期消费期间，保留显式字段自定义',
    usedAt: (document) =>
      dataSourcePaths(document, (data) => usesObjectPeriodBinding(record(data.source)?.query)).map(
        (path) => `${path}/source/query`,
      ),
  },
  'query-binding-when': {
    minor: 100,
    legacyReadable: false,
    description: '维度查询绑定通过筛选条件暂停谓词，保留原筛选状态',
    usedAt: (document) =>
      dataSourcePaths(document, (data) => bindingWhenUsed(record(record(data.source)?.query))).map(
        (path) => `${path}/source/query`,
      ),
  },
  'period-aggregation': {
    minor: 97,
    legacyReadable: false,
    description: '近一年按业务维度分组并逐字段求和或取月均值平均',
    usedAt: (document) =>
      dataSourcePaths(document, (data) =>
        has(record(record(data.source)?.query), 'periodAggregation'),
      ).map((path) => `${path}/source/query/periodAggregation`),
  },
  'selection-period-comparison': {
    minor: 92,
    legacyReadable: false,
    description: '直接按已应用完整期间查询同比环比，无需宿主截止事实',
    usedAt: (document) => comparisonCapabilityPaths(document, true),
  },
  'quarter-query-period': {
    minor: 86,
    legacyReadable: false,
    description: '季度查询使用 quarter 与 YYYY-Qn 编码',
    usedAt: quarterQueryCapabilityPaths,
  },
  'compute-scalar-join': {
    minor: 83,
    legacyReadable: false,
    description: '独立单行度量无键关联到全部主行',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          Array.isArray(data.compute) &&
          data.compute.some(
            (op) =>
              record(op)?.op === 'joinAggregate' &&
              Array.isArray(record(op)?.keys) &&
              (record(op)!.keys as unknown[]).length === 0,
          ),
      ),
  },
  'boolean-empty-membership': {
    minor: 84,
    legacyReadable: false,
    description: '布尔勾选的完整授权名单为空时查询空结果',
    usedAt: (document) =>
      dataSourcePaths(document, (data) =>
        hasEmptyBooleanMembership(record(record(data.source)?.query)),
      ),
  },
  'paged-join-row-compute': {
    minor: 78,
    legacyReadable: false,
    description: '查询分页组合逐行计算与按投影声明缺记录策略',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          record(data.source)?.type === 'pagedJoin' &&
          (Array.isArray(data.compute) ||
            Object.values(record(record(data.source)?.projection) ?? {}).some(
              (value) => record(value)?.onMissing !== undefined,
            )),
      ),
  },
  'paged-period-comparison': {
    minor: 78,
    legacyReadable: false,
    description: '期间比较按当前页业务键补查',
    usedAt: comparisonJoinCapabilityPaths,
  },
  'paged-join-query-pagination': {
    minor: 76,
    legacyReadable: false,
    description: '组合查询源按需分页与最后操作成员生效',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          record(data.source)?.type === 'pagedJoin' &&
          record(record(data.source)?.pagination)?.mode === 'query',
      ),
  },
  'period-comparison': {
    minor: 77,
    legacyReadable: false,
    description: '可信截止时间驱动的期间比较与按度量声明缺记录策略',
    usedAt: comparisonCapabilityPaths,
  },
  'compute-union-keys': {
    minor: 74,
    legacyReadable: false,
    description: '完整依赖结果按稳定维度键取并集，统一组织行集合',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          Array.isArray(data.compute) && data.compute.some((op) => record(op)?.op === 'unionKeys'),
      ),
  },
  'paged-union-generated-key': {
    minor: 73,
    legacyReadable: false,
    description: '分页合并成员显式由前端生成UUID行身份，信任上游记录与分页正确性',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          record(data.source)?.type === 'pagedUnion' &&
          Object.values(record(record(data.source)?.members) ?? {}).some((member) =>
            has(record(member), 'rowKeyGeneration'),
          ),
      ),
  },
  'paged-union-composite-key': {
    minor: 72,
    legacyReadable: false,
    description: '分页合并成员以多个非空原始维度组成唯一行键',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          record(data.source)?.type === 'pagedUnion' &&
          Object.values(record(record(data.source)?.members) ?? {}).some((member) =>
            has(record(member), 'rowKeyFields'),
          ),
      ),
  },
  'sum-fields-zero': {
    minor: 71,
    legacyReadable: false,
    description: '字段求和可按零处理全部缺项，并支持单字段归零',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          Array.isArray(data.compute) &&
          data.compute.some(
            (op) =>
              record(op)?.op === 'sumFields' &&
              (record(op)?.onMissing === 'zero' ||
                (Array.isArray(record(op)?.fields) &&
                  (record(op)!.fields as unknown[]).length === 1)),
          ),
      ),
  },
  'paged-join-unbounded-rows': {
    minor: 69,
    legacyReadable: false,
    description: '记录关联可省略行数预算，保留字节和超时限制',
    usedAt: (document) => dataSourcePaths(document, (data) => unboundedRecordRows(data.source)),
  },
  'period-query-policy': {
    minor: 67,
    legacyReadable: false,
    description: '查询独立期间策略与期间模式展示条件',
    usedAt: periodCapabilityPaths,
  },
  'metric-field-time-binding': {
    minor: 68,
    legacyReadable: false,
    description: '普通 DQE 显式时间字段绑定下推维度范围条件',
    usedAt: (document) => dataSourcePaths(document, (data) => usesMetricFieldTime(data.source)),
  },
  'paged-join-records': {
    minor: 66,
    legacyReadable: false,
    description: '审批记录逐行保留、成员筛选适用性和有界分批补列',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (data) =>
          record(data.source)?.type === 'pagedJoin' &&
          (has(record(data.source), 'records') ||
            Object.values(record(record(data.source)?.members) ?? {}).some((member) =>
              has(record(member), 'notApplicableFilters'),
            )),
      ),
  },
  'query-cell-display-evidence': {
    minor: 60,
    legacyReadable: false,
    description: '查询快照原文展示证据',
    usedAt: (document) =>
      dataSourcePaths(document, (source) =>
        has(record(record(source.source)?.initial), 'cellFallbacks'),
      ),
  },
  'paged-union': {
    minor: 61,
    legacyReadable: false,
    description: '多来源字段投影、逐行合并与整体排序分页',
    usedAt: (document) =>
      dataSourcePaths(document, (data) => record(data.source)?.type === 'pagedUnion'),
  },
  'query-dimension-measures': {
    minor: 56,
    legacyReadable: false,
    description: 'DQE output_dims 数值输出显式声明页面度量',
    usedAt: (document) => dataSourcePaths(document, hasNumericDimensionMeasure),
  },
  'query-mode-field-mappings': {
    minor: 57,
    legacyReadable: false,
    description: '查询分支原始响应字段到稳定页面字段的显式映射',
    usedAt: (document) =>
      dataSourcePaths(document, (source) =>
        Object.values(
          record(record(record(record(source.source)?.query)?.queryModes)?.cases) ?? {},
        ).some((leaf) => has(record(leaf), 'fieldMappings')),
      ),
  },
  'dqe-object-query': {
    minor: 55,
    legacyReadable: false,
    description: 'DQE 对象查询、字段条件与显式时间绑定',
    usedAt: (document) => dataSourcePaths(document, (source) => usesObjectQuery(source.source)),
  },
  'query-modes': {
    minor: 50,
    legacyReadable: false,
    description: '固定单选选择不同静态DQE查询分支，共享结果字段契约',
    usedAt: (document) =>
      dataSourcePaths(document, (d) => !!record(record(d.source)?.query)?.queryModes),
  },
  'time-modes': {
    minor: 39,
    description: '日月ISO周模式及完整静态查询case',
    usedAt: (document) => [
      ...filterPaths(document, (f) => f.display === 'modes'),
      ...dataSourcePaths(document, (d) => !!record(record(d.source)?.query)?.timeModes),
    ],
  },
  'paged-join': {
    minor: 22,
    description: '多查询组合表格与数值表头范围',
    usedAt: (document) => [
      ...dataSourcePaths(document, (source) => record(source.source)?.type === 'pagedJoin'),
      ...numberRangeTablePaths(document),
    ],
  },
  'query-result-page-window': {
    minor: 20,
    description: '查询分页窗口作为结果绑定输入，支持任意列查询排序驱动依赖更新',
    usedAt: (document) => {
      const paged = new Set<string>();
      walkDocumentComponents(document, (component) => {
        if (component.type === 'table' && record(props(component)?.pagination)?.mode === 'query') {
          const id = record(component.data)?.main;
          if (typeof id === 'string') {
            paged.add(id);
          }
        }
      });
      return dataSourcePaths(document, (source) => {
        const bindings = record(record(source.source)?.query)?.resultBindings;
        return (
          Array.isArray(bindings) &&
          bindings.some((binding) => paged.has(String(record(binding)?.source)))
        );
      });
    },
  },
  'query-result-row-filter': {
    minor: 19,
    description: '下游查询结果绑定按原始字段条件筛选输入行',
    usedAt: (document) =>
      dataSourcePaths(document, (source) => {
        const bindings = record(record(source.source)?.query)?.resultBindings;
        return Array.isArray(bindings) && bindings.some((binding) => has(record(binding), 'where'));
      }),
  },
  'query-result-bindings': {
    minor: 14,
    description: '上游原始查询维度集合作为下游查询输入',
    usedAt: (document) =>
      dataSourcePaths(document, (source) =>
        Array.isArray(record(record(source.source)?.query)?.resultBindings),
      ),
  },
  'multi-value-pivot': {
    minor: 14,
    description: '透视列独立声明度量字段',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (source) =>
          Array.isArray(source.compute) &&
          source.compute.some(
            (op) =>
              record(op)?.op === 'pivot' &&
              Array.isArray(record(op)?.columns) &&
              (record(op)!.columns as unknown[]).some((column) =>
                has(record(column), 'valueField'),
              ),
          ),
      ),
  },
  'folding-all-missing': {
    minor: 12,
    description: '小计与总计显式声明全空结果，缺省仍为null',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (source) =>
          Array.isArray(source.compute) &&
          source.compute.some(
            (op) =>
              ['groupSubtotal', 'grandTotal'].includes(String(record(op)?.op)) &&
              has(record(op), 'allMissing'),
          ),
      ),
  },
  'cross-source-computation': {
    minor: 12,
    description: '跨源关联、字段合计和复合增长率具名算子',
    usedAt: (document) =>
      dataSourcePaths(
        document,
        (source) =>
          record(source.source)?.resultScope !== undefined ||
          (Array.isArray(source.compute) &&
            source.compute.some((op) =>
              ['joinAggregate', 'sumFields', 'cagr', 'timeFill', 'selectField'].includes(
                String(record(op)?.op),
              ),
            )),
      ),
  },
  'filter-binding-non-dimension-targets': {
    minor: 9,
    description: 'timePoint / boolean / numberRange 筛选器的查询绑定目标',
    usedAt: (document) =>
      dataSourcePaths(document, (d) =>
        Object.values(record(record(record(d.source)?.query)?.filterBindings) ?? {}).some((b) =>
          ['timePoint', 'boolean', 'numberRange'].includes(String(record(b)?.target)),
        ),
      ).map((p) => `${p}/source/query/filterBindings`),
  },
  'filter-binding-level-query-fields': {
    minor: 7,
    description: '层级维度筛选绑定逐级声明谓词字段',
    usedAt: (document) =>
      dataSourcePaths(document, (d) =>
        Object.values(record(record(record(d.source)?.query)?.filterBindings) ?? {}).some((b) =>
          has(record(b), 'levelQueryFields'),
        ),
      ).map((p) => `${p}/source/query/filterBindings`),
  },
  'named-to-date-windows': {
    minor: 4,
    description: '具名年初/月初至报告基准期窗口',
    // 窗口有两个落点:旧参数绑定,和 6.6 的查询时间引用。只探一处会让
    // 后者按 minor 推算出偏低的版本下限。
    usedAt: (document) => [
      ...dataSourcePaths(document, (d) =>
        Object.values(record(record(record(d.source)?.query)?.paramBindings) ?? {}).some((b) =>
          ['yearToDate', 'monthToDate'].includes(String(record(record(b)?.window)?.kind)),
        ),
      ).map((p) => `${p}/source/query/paramBindings`),
      ...dataSourcePaths(document, (d) =>
        ['yearToDate', 'monthToDate'].includes(String(record(queryTimeReference(d)?.window)?.kind)),
      ).map((p) => `${p}/source/query/body/dsl_list/0/filter/time/window`),
    ],
  },
  'data-source-computation': {
    minor: 0,
    description: '页面数据源的受控计算阶段与具名算子(ADR-0046)',
    usedAt: (document) =>
      dataSourcePaths(document, (dataSource) => nonEmptyArray(dataSource.compute)).map(
        (path) => `${path}/compute`,
      ),
  },
  'collapsible-measure': {
    minor: 0,
    description: '结果字段契约上的可折叠度量声明(ADR-0046)',
    usedAt: (document) => resultFieldPropertyPaths(document, 'collapsible'),
  },
  'ratio-scale': {
    minor: 0,
    description: 'ratio 算子的输出刻度 scale(ADR-0046)',
    usedAt: (document) => ratioScalePaths(document),
  },
} satisfies Record<string, PageCapabilityDefinition>;
