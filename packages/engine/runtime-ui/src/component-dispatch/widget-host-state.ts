import {
  engineUiMessages,
  formatUiMessage,
  localizeEngineErrorMessage,
  type Component,
  type DataSnapshot,
  type QueryError,
  type QueryErrorDisposition,
  queryErrorDisposition,
  tablePinnedSlots,
} from '@metriccanvas/page/internal';

type ReadyDataSnapshot = Extract<DataSnapshot, { status: 'ready' }>;

export type ComponentOfType<T extends Component['type']> = Extract<Component, { type: T }>;

/**
 * Compile-time exhaustive host policy per `Component['type']`.
 * Adding a new component variant to `@metriccanvas/page` without registering its
 * host policy here fails `pnpm check` at compile time.
 */
export interface ComponentHostPolicy<T extends Component['type'] = Component['type']> {
  /** Renders directly without WidgetHost chrome (no data slots / host loading-error shell). */
  readonly bypassWidgetHost: boolean;
  /** Empty `main` slot projects the host state to `{ status: 'empty' }`. */
  readonly emptyMainProjectsEmptyHost: boolean;
  /** Keeps per-slot loading data instead of replacing with placeholder slots during refresh. */
  readonly preservesLoadingSlotData: boolean;
  /** Suppresses host-level error notices when `snapshot.status === 'error'`. */
  readonly suppressesHostErrorNotices: boolean;
  /** Data slots excluded from host-state convergence (e.g., table pinned rows). */
  readonly ignoredHostSlots?: (component: ComponentOfType<T>) => readonly string[];
  /** Suppresses partial-data notices (e.g., query-paginated tables). */
  readonly suppressesPartialNotices?: (
    component: ComponentOfType<T>,
    queryPaginated: boolean,
  ) => boolean;
}

export type ComponentHostPolicyMap = {
  readonly [K in Component['type']]: ComponentHostPolicy<K>;
};

const CHROME_HOST_POLICY = {
  bypassWidgetHost: true,
  emptyMainProjectsEmptyHost: true,
  preservesLoadingSlotData: false,
  suppressesHostErrorNotices: false,
} as const satisfies ComponentHostPolicy;

const DATA_WIDGET_HOST_POLICY = {
  bypassWidgetHost: false,
  emptyMainProjectsEmptyHost: true,
  preservesLoadingSlotData: false,
  suppressesHostErrorNotices: false,
} as const satisfies ComponentHostPolicy;

const METRIC_CARD_HOST_POLICY = {
  bypassWidgetHost: false,
  emptyMainProjectsEmptyHost: true,
  preservesLoadingSlotData: true,
  suppressesHostErrorNotices: false,
} as const satisfies ComponentHostPolicy;

const TABLE_HOST_POLICY: ComponentHostPolicy<'table'> = {
  bypassWidgetHost: false,
  emptyMainProjectsEmptyHost: false,
  preservesLoadingSlotData: false,
  suppressesHostErrorNotices: true,
  ignoredHostSlots: (component): string[] => tablePinnedSlots(component.props),
  suppressesPartialNotices: (component, queryPaginated): boolean =>
    queryPaginated || component.props.pagination?.mode === 'query',
};

/**
 * Exhaustive component-type -> host policy mapping.
 *
 * Non-WidgetHost components declare no data slots (chrome, AI summary, and pure
 * containers `tabContainer` / `compositeCard` whose children own their own host state).
 */
export const COMPONENT_HOST_POLICIES = {
  iocHeader: CHROME_HOST_POLICY,
  filterGroup: CHROME_HOST_POLICY,
  button: CHROME_HOST_POLICY,
  reportHeader: CHROME_HOST_POLICY,
  text: CHROME_HOST_POLICY,
  aiSummary: CHROME_HOST_POLICY,
  tabContainer: CHROME_HOST_POLICY,
  compositeCard: CHROME_HOST_POLICY,
  metricCard: METRIC_CARD_HOST_POLICY,
  barChart: DATA_WIDGET_HOST_POLICY,
  lineChart: DATA_WIDGET_HOST_POLICY,
  pieChart: DATA_WIDGET_HOST_POLICY,
  mapChart: DATA_WIDGET_HOST_POLICY,
  gauge: DATA_WIDGET_HOST_POLICY,
  rankingCard: DATA_WIDGET_HOST_POLICY,
  rankingDetailCard: DATA_WIDGET_HOST_POLICY,
  keyValuePanel: DATA_WIDGET_HOST_POLICY,
  categoryBreakdown: DATA_WIDGET_HOST_POLICY,
  fieldText: DATA_WIDGET_HOST_POLICY,
  table: TABLE_HOST_POLICY,
} satisfies ComponentHostPolicyMap;

function ignoredHostSlots(component: Component): ReadonlySet<string> {
  const policy = COMPONENT_HOST_POLICIES[component.type];
  if (!('ignoredHostSlots' in policy) || !policy.ignoredHostSlots) {
    return new Set();
  }
  const readIgnored = policy.ignoredHostSlots as (target: Component) => readonly string[];
  return new Set(readIgnored(component));
}

function suppressesPartialNotices(component: Component, queryPaginated: boolean): boolean {
  const policy = COMPONENT_HOST_POLICIES[component.type];
  if (!('suppressesPartialNotices' in policy) || !policy.suppressesPartialNotices) {
    return false;
  }
  const check = policy.suppressesPartialNotices as (target: Component, paged: boolean) => boolean;
  return check(component, queryPaginated);
}

/**
 * 不经 WidgetHost 的组件:它们不声明数据槽,没有加载态与错误态可呈现。
 * 判定由穷尽映射 `COMPONENT_HOST_POLICIES` 单源驱动,新增组件类型未登记时编译期即失败。
 */
export function rendersWithoutWidgetHost(component: Component): boolean {
  return COMPONENT_HOST_POLICIES[component.type].bypassWidgetHost;
}

/**
 * 把数据快照投影为纯渲染组件可消费的就绪快照。
 * 空态与错误态投影为空行；错误分类保留在内部快照和嵌入事件中。
 */
export function renderableDataSnapshot(snapshot: DataSnapshot): ReadyDataSnapshot | undefined {
  if (snapshot.status === 'loading') {
    return undefined;
  }
  if (snapshot.status === 'error') {
    return { status: 'ready', rows: [] };
  }
  if (snapshot.status === 'ready') {
    return snapshot;
  }
  return {
    status: 'ready',
    rows: [],
    ...(snapshot.totalCount !== undefined ? { totalCount: snapshot.totalCount } : {}),
  };
}

/** Screen rendering keeps native component structure while execution is pending. */
export function displayDataSnapshot(snapshot: DataSnapshot): ReadyDataSnapshot {
  return renderableDataSnapshot(snapshot) ?? { status: 'ready', rows: [] };
}

/**
 * 组件宿主态:把组件全部数据槽的快照收敛为 WidgetHost 呈现的单一状态。
 * 任一槽错误即错误、任一槽加载中即加载中;表格空结果仍要渲染表头,
 * 因此只有配置 `emptyMainProjectsEmptyHost` 的组件才把 main 空结果投影为空态。
 */
export function hostRenderSnapshot(
  component: Component,
  slots: ReadonlyMap<string, DataSnapshot>,
): DataSnapshot {
  const ignored = ignoredHostSlots(component);
  const values = Object.keys(component.data ?? {})
    .filter((slot): boolean => !ignored.has(slot))
    .map((slot): DataSnapshot => slots.get(slot) ?? ({ status: 'loading' } as const));
  const error = values.find(
    (snapshot): snapshot is Extract<DataSnapshot, { status: 'error' }> =>
      snapshot.status === 'error',
  );
  if (error) {
    return error;
  }
  if (values.some((snapshot): snapshot is Extract<DataSnapshot, { status: 'loading' }> => snapshot.status === 'loading')) {
    return { status: 'loading' };
  }
  // 实际/预测边界规则只在创作期执行(validate.ts 对内嵌初始行校验)。
  // 这里不再对实时快照复检:筛选/分页后的行属新数据时点,用冻结的
  // initial.capturedAt 判定会误报;报告场景(ADR-0020)数据本就冻结在采集时点。
  if (
    COMPONENT_HOST_POLICIES[component.type].emptyMainProjectsEmptyHost &&
    slots.get('main')?.status === 'empty'
  ) {
    return { status: 'empty' };
  }
  return { status: 'ready', rows: [] };
}

export interface QueryErrorView {
  /** 按处理语义(重试/重登/失败)选择的可读标题。 */
  headline: string;
  /** 稳定错误分类,原样透出供定位与断言,消费方不解析错误字符串。 */
  code: QueryError['code'];
  /** 脱值消息:只含结构化事实,不含业务值(issue #47)。 */
  message: string;
}

function queryErrorHeadline(disposition: QueryErrorDisposition, locale?: string): string {
  const ui = engineUiMessages(locale);
  switch (disposition) {
    case 'retry':
      return ui.queryUnavailableRetry;
    case 'reauth':
      return ui.sessionExpiredRetry;
    case 'fail':
      return ui.queryFailed;
    default: {
      const unreachable: never = disposition;
      throw new Error(`Unsupported query error disposition: ${String(unreachable)}`);
    }
  }
}

/**
 * 错误态统一呈现的唯一投影(issue #51):标题由错误分类经处理语义
 * 决定,不按错误字符串分支;分类与脱值消息原样透出。
 */
export function queryErrorView(error: QueryError, locale?: string): QueryErrorView {
  return {
    headline: queryErrorHeadline(queryErrorDisposition(error.code), locale),
    code: error.code,
    message: localizeEngineErrorMessage(error.message, locale),
  };
}

/** Read source snapshots, never the locally paginated table projection. */
export function partialDataNotices(
  component: Component,
  snapshots: ReadonlyMap<string, DataSnapshot>,
  queryPaginated = false,
  locale?: string,
): string[] {
  if (suppressesPartialNotices(component, queryPaginated)) {
    return [];
  }
  const ui = engineUiMessages(locale);
  const notices: string[] = [];
  for (const id of new Set(Object.values(component.data ?? {}))) {
    const snapshot = snapshots.get(id);
    if (!snapshot || (snapshot.status !== 'ready' && snapshot.status !== 'empty')) {
      continue;
    }
    const count = snapshot.status === 'ready' ? snapshot.rows.length : 0;
    if (snapshot.totalCount === undefined || count >= snapshot.totalCount) {
      continue;
    }
    notices.push(formatUiMessage(ui.partialDataNotice, count, snapshot.totalCount));
  }
  return notices;
}
