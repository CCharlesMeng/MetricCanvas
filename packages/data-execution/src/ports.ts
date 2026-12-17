import type {
  EffectiveQuery,
  Row,
  QueryRowNormalizationWarning,
} from '@metriccanvas/page/internal';

export interface DataGatewayResult {
  rows: Row[];
  totalCount?: number;
  warnings?: QueryRowNormalizationWarning[];
  cellFallbacks?: import('@metriccanvas/page/internal').CellFallbacks;
}

/**
 * 查询诊断上下文:一次生效查询执行的定位标识,随查询穿过数据网关端口。
 * 只承载标识(页面、页面修订、页面数据源),不承载业务数据;
 * 缺失时诊断记录仍按请求标识定位(issue #47)。
 */
export interface QueryDiagnosticContext {
  pageId?: string;
  pageRevisionId?: string;
  /** 可选实例级语种，供后端数据网关透传 lang 请求头。 */
  locale?: string;
  /** 本次执行服务的页面数据源 id;生效查询去重后可能对应多个。 */
  dataSourceIds?: string[];
  sourceCandidates?:
    | {
        filterId: string;
        reason: 'declared-query-window';
        kind: 'page' | 'selection';
        offset: number;
        limit: number;
      }
    | {
        filterId: string;
        reason: import('./candidates/source-candidate-window').CompleteCandidateReason;
        kind: 'complete';
      };
}

/**
 * 数据网关 (Data Gateway):运行时的取数端口——生效查询进、标准化行与可选总条数出。
 * 按意图命名,不按实现方命名;适配器在 @metriccanvas/data-execution/dqe，由集成应用注入；engine/dqe保留兼容导出。
 * 当前 query 场景由 DQE 适配器实现；inline 静态场景不访问该端口。
 *
 * 主查询执行不假定数据源支持筛选候选值:候选值查询是独立端口
 * DimensionValuesGateway,数据网关可以选择性实现(issue #54)。
 */
export interface DataGateway {
  /** Optional verified projection of the original query result; never a dimension dictionary. */
  fetchColumnCandidates?: (
    request: ColumnCandidatesQuery,
    diagnosticContext?: QueryDiagnosticContext,
    signal?: AbortSignal,
    onProgress?: ColumnCandidateProgress,
  ) => Promise<ColumnCandidatesPage>;
  /**
   * 执行失败时,拒绝原因应携带稳定查询错误分类:错误对象的 `code`
   * 属性取 @metriccanvas/page 的 QueryErrorCode 封闭集(issue #51)。
   * 编排器按结构判别该属性并原样保留进数据快照错误态;未携带分类
   * 的异常兜底为 UNKNOWN。错误消息不得包含查询结果、筛选值、Secret
   * 或上游响应正文(issue #47)。
   *
   * signal 是标准取消信号(issue #53):筛选状态产生新的生效查询或
   * 运行时会话结束时,编排器中止过期执行。适配器必须把信号传递到
   * 底层网络请求,并把中止后的拒绝归类为 DQE_CANCELLED(复用查询
   * 错误分类封闭集,不新造取消分类)。
   */
  fetchData: (
    query: EffectiveQuery,
    diagnosticContext?: QueryDiagnosticContext,
    signal?: AbortSignal,
  ) => Promise<DataGatewayResult>;
}

/** 维度候选项:稳定筛选值参与查询与 URL 序列化,显示名只用于界面呈现。 */
export interface DimensionValueCandidate {
  value: string;
  label: string;
  /** Optional explicit parent code in this complete candidate batch; never a display path. */
  parentValue?: string;
}

/**
 * 维度候选值查询的成功结果:真实去重候选项,或该维度的候选值能力不可用。
 * 不可用是显式结果而不是空数组——空数组只表示查询成功且候选为空(issue #54)。
 */
export type DimensionValuesResult =
  | { kind: 'values'; candidates: DimensionValueCandidate[] }
  | { kind: 'unavailable' };

/**
 * 维度候选值端口 (Dimension Values Gateway):维度筛选器候选项的唯一来源。
 * 候选项是业务数据(随数据演化),不进入 Schema Metadata。
 *
 * 独立于主查询执行端口:不支持候选值的数据网关不实现本接口(能力缺席即
 * 不可用),实现方也可以按维度返回 `unavailable`。执行失败的拒绝原因与
 * fetchData 同纪律:错误对象 `code` 取 QueryErrorCode 封闭集(issue #51),
 * 错误消息与 detail 不携带候选值、筛选值、Secret 或上游响应正文(issue #47)。
 */
export interface DimensionValuesRequest {
  signal?: AbortSignal;
  locale?: string;
  /**
   * 级联约束:上游筛选器当前选中值。键是上游维度 code,值是选中取值。
   * 候选值端口按上游当前值收窄下游候选;缺席表示不约束。
   */
  constraints?: Readonly<Record<string, readonly string[]>>;
}

export interface DimensionValuesGateway {
  fetchDimensionValues: (
    dimension: string,
    options?: DimensionValuesRequest,
  ) => Promise<DimensionValuesResult>;
}

/**
 * 应用壳注入统一运行时的数据网关形状:主查询执行必备，候选值和指标定义能力可选。
 */
export type RuntimeDataGateway = DataGateway &
  Partial<DimensionValuesGateway & FilterCandidatesGateway & MetricDefinitionsGateway> & {
    finalizationSource?: import('./finalization/finalization').FinalizationSourceDefinition;
  };

/** 集成应用归一化后的指标定义。code 与请求编码一致。 */
export interface MetricDefinition {
  code: string;
  name: string;
  definition: string;
  formula: string;
  manager: string;
  latestUpdateTime: string | null;
  url: string | null;
}

export interface MetricDefinitionsGateway {
  fetchMetricDefinitions: (
    metricCodes: string[],
    options?: { signal?: AbortSignal; locale?: string },
  ) => Promise<MetricDefinition[]>;
}

/** Optional complete filter candidates, owned by the injected Adapter. No HTTP or identity secrets. */
export interface FilterCandidate extends DimensionValueCandidate {
  disabled?: boolean;
  level?: string;
  parent?: { level: string; value: string };
}
export interface FilterCandidatesRequest {
  /** Internal reads of a page-owned candidate source, independent of the complete dictionary port. */
  sourceRead?:
    | { kind: 'page'; offset: number; search: string }
    | { kind: 'selection'; values: readonly string[] };
  /** Page-source candidates retain declared dependency selections, including period mode and hierarchy level. */
  sourceValues?: Readonly<Record<string, import('./query/filter-values').FilterValue>>;
  filterId: string;
  dimension: string;
  locale?: string;
  level?: string;
  calendarWindow?: { granularity: 'month'; from: string; to: string };
  factRevision?: string;
  permissionRevision?: string;
  filterRevision?: number;
  constraints: {
    dimensions: Readonly<Record<string, readonly string[]>>;
    times: Readonly<
      Record<string, { from: string; to: string; mode?: 'day' | 'month' | 'isoWeek' }>
    >;
    /** Only declared boolean dependencies; keys are filter IDs, false is explicit. */
    booleans?: Readonly<Record<string, boolean>>;
  };
}
export type FilterCandidatesResult =
  | { kind: 'values'; candidates: FilterCandidate[]; totalCount?: number }
  | { kind: 'unavailable' | 'denied' | 'unconfigured' };
export interface FilterCandidatesGateway {
  fetchFilterCandidates: (
    request: FilterCandidatesRequest,
    options: { signal: AbortSignal },
  ) => Promise<FilterCandidatesResult>;
}

/** Table result candidates preserve stable scalar types; page dimension dictionaries stay separate. */
export interface ColumnCandidate {
  value: string | number;
  label: string;
}
/** Cumulative, deduplicated prefix in discovery order for an offset-zero read.
 * A progressive read delivers every matching value before its successful final page.
 * The final page alone proves completeness and retains the canonical candidate sort.
 */
export type ColumnCandidateProgress = (candidates: readonly ColumnCandidate[]) => void;
export type ColumnCandidatesPage =
  | { kind: 'values'; candidates: ColumnCandidate[]; totalCount: number }
  | { kind: 'unavailable' };
export interface ColumnCandidatesQuery {
  query: EffectiveQuery;
  field: string;
  queryField: string;
  search: string;
  offset: number;
  limit: number;
}
