/**
 * Pure post-validation enrichment for semantic `TypedError`s.
 * Keeps raw `@metriccanvas/page` validator outputs backward-compatible while giving
 * authoring / Relay operators (`page.validate`, `page.dry-run`, `page.normalize`, `dataSource.build`)
 * machine-readable `code`, `relatedPaths`, `fixOptions`, and `invariantId`.
 */
import type { TypedError } from '../errors';

export interface EnrichedTypedError extends TypedError {
  invariantId?: string;
}

type RelatedMode =
  | 'none'
  | 'dslTime'
  | 'queryRoot'
  | 'mapping'
  | 'filters'
  | 'headerComps'
  | 'headerFilterIds'
  | 'sections'
  | 'variant'
  | 'tipCode';

type RuleTuple = readonly [
  code: string,
  invariantId: string | undefined,
  needles: readonly string[],
  related: RelatedMode,
  fixes: readonly string[],
];

const QUERY_BINDING_DS_RE =
  /^\/dataSources\/(?<ds>[^/]+)\/source\/query\/filterBindings(?:\/[^/]+)?$/;
const QUERY_ROOT_DS_RE = /^\/dataSources\/(?<ds>[^/]+)\/source\/query(?:\/.*)?$/;
const HEADER_COMPONENTS_RE = /^(?<prefix>.*)\/components$/;
const COMPONENT_ROWS_RE = /^(?<prefix>.*)\/props\/rows$/;
const COMPONENT_SHOW_DEF_RE = /^(?<prefix>.*)\/props\/(?:rows|secondaryRows)\/\d+\/showDefinition$/;
const FILTER_DEFAULT_RE = /^\/filters\/\d+\/default$/;

const RULE_TUPLES: readonly RuleTuple[] = [
  [
    'PERIOD_POLICY_TIME_CONFLICT',
    'mtime-binding-vs-dsl-time',
    ['期间策略独占 period/start/end'],
    'dslTime',
    [
      '删除 $T 中的 period/start/end/window/param，仅保留 {"is_aggregate": 0}（或 true）',
      '或通过 dataSource.build / page.normalize 自动剥离查询体中的固定时间来源',
    ],
  ],
  [
    'PERIOD_POLICY_TIME_REQUIRED',
    'mtime-binding-vs-dsl-time',
    ['期间策略需要保留显式 filter.time 配置'],
    'dslTime',
    [
      '在 $T 显式保留 {"is_aggregate": 0}',
      '或通过 dataSource.build / page.normalize 自动补齐查询体中的 filter.time 占位',
    ],
  ],
  [
    'PERIOD_TIME_FIXED_CONFLICT',
    'mtime-binding-vs-dsl-time',
    ['期间筛选不能另有固定时间来源'],
    'dslTime',
    [
      '删除 $T 中的 start/end/param，由期间筛选器统一提供时间范围',
      '或移除 filterBindings 中的时间绑定，保留查询体内的固定时间窗口',
    ],
  ],
  [
    'PERIOD_TIME_PRECISION_MISMATCH',
    'mtime-binding-vs-dsl-time',
    ['期间筛选需要精度匹配的查询时间配置', '月份范围需要查询 period=month'],
    'dslTime',
    [
      '将 $T 的 period 对齐到筛选器精度（month 或 day）',
      '或改用 periodPolicy: { kind: "fixed", period: "month" | "day" } 显式固定该查询粒度',
    ],
  ],
  [
    'QUERY_TIME_MULTIPLE_BINDINGS',
    'mtime-binding-vs-dsl-time',
    ['查询时间目标只能由一个筛选器控制'],
    'dslTime',
    [
      '每个数据源仅保留一个 target: "time" 绑定',
      '若需响应多个时间视角，拆分为独立页面数据源分别绑定',
    ],
  ],
  [
    'QUERY_MODES_MUTUAL_EXCLUSION',
    'query-modes-vs-body',
    [
      '查询必须互斥声明普通body、timeModes或queryModes',
      '查询必须互斥声明普通body或timeModes',
      '模式查询与普通body/filterBindings/paramBindings互斥',
    ],
    'queryRoot',
    [
      '使用 queryModes/timeModes 时删除顶层 body、filterBindings、paramBindings，迁入 cases.<k>',
      '普通查询则删除 queryModes/timeModes，仅保留顶层 body 与 filterBindings',
    ],
  ],
  [
    'QUERY_MODES_SELECTOR_INVALID',
    'query-modes-vs-body',
    ['queryModes必须引用固定单选filterGroup'],
    'filters',
    [
      '确保 queryModes.filterId 指向带固定 options 的单选 filterGroup 或 required single 筛选器',
      '若不需要动态切换查询分支，移除 queryModes 改用普通单查询 body',
    ],
  ],
  [
    'QUERY_MODES_CASES_INCOMPLETE',
    'query-modes-vs-body',
    ['查询case必须穷尽声明模式'],
    'filters',
    [
      '确保 cases 键集与目标筛选器的全部候选项一一对应',
      '或收敛目标筛选器 options 仅保留已有查询分支的候选项',
    ],
  ],
  [
    'QUERY_MODES_FIELD_MAPPING_MISMATCH',
    'query-modes-vs-body',
    [
      'queryModes的queryField映射只在各case.fieldMappings声明',
      '每个case须显式声明完整fieldMappings',
    ],
    'mapping',
    [
      '根 fields 只移除 queryField 属性，保留全部字段及类型。每个 case 的 fieldMappings 键是页面字段 ID，值是上游输出名。已确认的映射值逐字保留，按分支将缺少的维度、指标分别补入 dsl_list[0].output_dims、output_metrics，保留原输出及筛选排序。',
      '若各分支字段口径一致无需分叉，改回普通单查询 body 并在根 fields 声明 queryField',
    ],
  ],
  [
    'IOC_HEADER_COMPONENTS_FILTER_IDS_CONFLICT',
    'ioc-header-components-vs-filter-ids',
    ['components 与 filterIds 不能同时声明'],
    'headerFilterIds',
    [
      '二选一：保留 props.components 并删除 props.filterIds，或改回纯 filterIds',
      '或退回最小页头配置：仅保留 props.identity.title 与单轨 filterIds',
    ],
  ],
  [
    'IOC_HEADER_BUILTIN_FILTER_DUPLICATE',
    'ioc-header-builtin-no-duplicate',
    ['筛选，不能再声明 filters.'],
    'headerComps',
    [
      '从顶层 /filters 移除与 regionFilter(region) / periodFilter(mtime) / keyOfficeFilter(key-national-only) / currencyFilter(currency) 重名的声明',
      '或删除 props.components 中的对应内建控件，改由顶层 /filters + filterIds 统一声明',
    ],
  ],
  [
    'IOC_HEADER_FILTER_GROUP_DUPLICATE',
    'filter-group-vs-ioc-header',
    ['筛选按钮组不能被 IOC 页头重复认领'],
    'sections',
    [
      '将该 filterId 从 iocHeader.props.filterIds 移除，或删除对应局部 filterGroup',
      '若需局部切换不同维度，改用独立 filterId 避免与页头控件冲突',
    ],
  ],
  [
    'METRIC_CARD_PRIMARY_DETAIL_ROWS_COUNT',
    'metric-card-variant-rows',
    ['primaryDetail 指标卡必须且只能声明一个主指标'],
    'variant',
    [
      'primaryDetail 仅保留 1 项主指标于 props.rows[0]，其余移入 props.secondaryRows[]',
      '若需并列展示多主指标，将 variant 改为 "compactStrip" 或 "compactStack"',
    ],
  ],
  [
    'METRIC_CARD_TIP_CONFLICT',
    'metric-card-tip-exclusivity',
    ['tipCode 与 showDefinition: true 互斥'],
    'tipCode',
    [
      '二选一：删除 props.tipCode 保留 rows[].showDefinition: true + metricCode，或关闭 showDefinition',
      '或同时移除 tipCode 与 showDefinition，仅保留指标标题与数值展示',
    ],
  ],
  [
    'TABLE_COLUMN_ACTION_CONFLICT',
    'table-column-drilldown-link',
    ['列动作要求 link', '列详情要求 link'],
    'none',
    [
      '为下钻列补齐 link: true，并确保 navigate / openDetail / selection 互斥',
      '或移除该列上的交互动作配置，保留纯数据展示列',
    ],
  ],
  [
    'TABLE_MULTI_SLOT_MISSING_ROW_KEY',
    'table-multi-slot-row-key',
    ['多数据槽表格必须声明 rowKey'],
    'none',
    [
      '在 table.props.rowKey 声明各数据槽共有的唯一业务键字段名',
      '或将表格收口为单数据槽 data.main 展示，避免多槽行对齐依赖',
    ],
  ],
  [
    'NUMBER_RANGE_METRIC_BINDING_CONFLICT',
    'number-range-metric-binding',
    ['范围绑定需要互斥metric或metricByFilter'],
    'none',
    [
      '单币种仅声明 metric，多币种金额仅声明 metricByFilter，两者互斥',
      '或移除该数值区间筛选绑定，先按单币种维度完成筛选',
    ],
  ],
];

function resolveRelatedPaths(mode: RelatedMode, path: string): readonly string[] {
  if (mode === 'dslTime') {
    const ds = QUERY_BINDING_DS_RE.exec(path)?.groups?.ds;
    return ds ? [`/dataSources/${ds}/source/query/body/dsl_list/0/filter/time`] : [];
  }
  if (mode === 'queryRoot' || mode === 'mapping') {
    const ds = QUERY_ROOT_DS_RE.exec(path)?.groups?.ds;
    if (!ds) {
      return [];
    }
    const base = `/dataSources/${ds}/source/query`;
    if (mode === 'mapping') {
      return [`/dataSources/${ds}/fields`, `${base}/queryModes/cases`];
    }
    return [`${base}/body`, `${base}/filterBindings`, `${base}/paramBindings`];
  }
  if (mode === 'filters') {
    return ['/filters'];
  }
  if (mode === 'headerComps') {
    return ['/sections/0/components/0/props/components'];
  }
  if (mode === 'sections') {
    return ['/sections'];
  }
  const siblingMap: Partial<Record<RelatedMode, readonly [RegExp, string]>> = {
    headerFilterIds: [HEADER_COMPONENTS_RE, '/filterIds'],
    variant: [COMPONENT_ROWS_RE, '/props/variant'],
    tipCode: [COMPONENT_SHOW_DEF_RE, '/props/tipCode'],
  };
  const sibling = siblingMap[mode];
  const prefix = sibling ? sibling[0].exec(path)?.groups?.prefix : undefined;
  return prefix !== undefined && sibling ? [`${prefix}${sibling[1]}`] : [];
}

export const SEMANTIC_DIAGNOSTIC_CODES: readonly string[] = [
  ...RULE_TUPLES.map((rule): string => rule[0]),
  'FILTER_DEFAULT_MUST_BE_ARRAY',
];

function effectiveCode(error: TypedError, fallback: string): string {
  return error.code && error.code !== 'TYPE_MISMATCH' ? error.code : fallback;
}

function matchFilterDefaultArray(error: TypedError): EnrichedTypedError | undefined {
  const explicit = error.code === 'FILTER_DEFAULT_MUST_BE_ARRAY';
  const expectsArray = error.expected === 'array' || error.message.includes('array');
  if (!explicit && !(FILTER_DEFAULT_RE.test(error.path) && expectsArray)) {
    return undefined;
  }
  return {
    ...error,
    code: effectiveCode(error, 'FILTER_DEFAULT_MUST_BE_ARRAY'),
    invariantId: 'dimension-filter-default-array',
    ...(error.fixOptions
      ? {}
      : {
          fixOptions: [
            '维度筛选器 default 单选也须为字符串数组（如 ["CNY"]），或用 page.normalize 自动包装',
            '若无需预设默认值，直接删除该筛选器的 default 属性',
          ],
        }),
  };
}

function branchMappingFixes(message: string): readonly [string, string] {
  if (message.endsWith('不在 DQE 输出字段中')) {
    return [
      '映射值已确认时，原样追加到本分支的对应输出列表，勿替换成字段 ID 或删字段。若输出固定，按实际输出名或公式别名纠正映射值。',
      '若该字段不再被本分支消费，确认无组件引用后移除对应分支映射或收口回单查询',
    ];
  }
  if (message.endsWith('缺少显式 queryField 映射')) {
    return [
      '保留该输出。输出固定时，将对应页面字段的映射值改为这个输出名或公式别名。',
      '若该上游输出无需在页面呈现，可从本分支 dsl_list[0] 输出列表中移除该多余字段',
    ];
  }
  return [
    '核对当前 case 的 fieldMappings 与该分支的 DQE 输出名称、公式别名，补齐缺失映射并消除重复映射',
    '或通过 dataSource.build 重新校验分支字段契约后再绑定组件',
  ];
}

function matchQueryMappingFix(error: TypedError): EnrichedTypedError | undefined {
  if (error.type !== 'QUERY_MAPPING_ERROR' || (error.fixOptions && error.fixOptions.length > 0)) {
    return undefined;
  }
  if (error.path.includes('/queryModes/cases/') && error.path.includes('/fieldMappings')) {
    const branch = error.path.slice(0, error.path.lastIndexOf('/fieldMappings'));
    return {
      ...error,
      relatedPaths: [`${branch}/body/dsl_list/0`],
      fixOptions: branchMappingFixes(error.message),
    };
  }
  return {
    ...error,
    fixOptions: [
      '核对 fields.<id>.queryField 与 dsl_list[0].output_dims / output_metrics 一一对应且 role（dimension/measure）匹配；若使用 queryModes，请改在各 cases.<k>.fieldMappings 声明映射',
      '若该字段为多余或未输出字段，先确认无组件绑定后移除，或通过 dataSource.build 重建字段契约',
    ],
  };
}

function matchChartOptionFallback(error: TypedError): EnrichedTypedError | undefined {
  if (error.type !== 'CHART_OPTION_ERROR' || (error.fixOptions && error.fixOptions.length > 0)) {
    return undefined;
  }
  return {
    ...error,
    code: effectiveCode(error, 'CHART_OPTION_ERROR'),
    fixOptions: [
      '按错误路径修正或删除不合规的 echartsOption 键，优先改用组件顶层 props 或 chart.patch 声明样式',
      '或移除 props.echartsOption 沿用图表默认呈现',
    ],
  };
}

function matchRuleTuple(error: TypedError, explicit?: string): EnrichedTypedError | undefined {
  for (const [code, invariantId, needles, relatedMode, fixes] of RULE_TUPLES) {
    const matched = explicit
      ? explicit === code
      : needles.some((needle): boolean => error.message.includes(needle));
    if (!matched) {
      continue;
    }
    const related = resolveRelatedPaths(relatedMode, error.path);
    const target = related[0] ?? 'body/dsl_list/0/filter/time';
    return {
      ...error,
      code: effectiveCode(error, code),
      ...(invariantId ? { invariantId } : {}),
      ...(related.length > 0 && !error.relatedPaths ? { relatedPaths: related } : {}),
      ...(error.fixOptions
        ? {}
        : { fixOptions: fixes.map((f): string => f.replaceAll('$T', target)) }),
    };
  }
  return undefined;
}

export function enrichSemanticDiagnostic(error: TypedError): EnrichedTypedError {
  if (error.message.startsWith('fieldMappings缺少页面字段:') && !error.fixOptions) {
    return {
      ...error,
      fixOptions: [
        '保留根字段，按该 case 的业务口径补齐缺失的 fieldMappings 键值对。保留其他映射，不要用字段 ID 猜测上游指标名。',
        '若该分支确实不产出此字段且无组件消费，核对下游引用后再调整分支字段',
      ],
    };
  }
  const explicit = error.code !== 'TYPE_MISMATCH' ? error.code : undefined;
  if (!explicit || explicit === 'FILTER_DEFAULT_MUST_BE_ARRAY') {
    const defaultArrayHit = matchFilterDefaultArray(error);
    if (defaultArrayHit) {
      return defaultArrayHit;
    }
  }
  const tupleHit = matchRuleTuple(error, explicit);
  if (tupleHit) {
    return tupleHit;
  }
  const chartFallback = matchChartOptionFallback(error);
  if (chartFallback) {
    return chartFallback;
  }
  return explicit ? error : (matchQueryMappingFix(error) ?? error);
}

export function enrichSemanticDiagnostics(errors: readonly TypedError[]): EnrichedTypedError[] {
  return errors.map(enrichSemanticDiagnostic);
}
