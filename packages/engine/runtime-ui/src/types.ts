import type { TypedError } from '@metriccanvas/page';
import type { DisplayInputs, NavigationInputContract, RuntimeDataGateway } from '../../runtime/src';
import type { DataErrorEvent } from './data-error-events';
import type { AuthRequiredEvent } from './auth-required';
export type { AuthRequiredEvent } from './auth-required';
export type { AiSummaryConfig, AiSummaryContextInfo, AiSummaryGenerate, AiSummaryDataSource } from './ai-summary';
export type { DataErrorEvent } from './data-error-events';

export interface RuntimeNavigationTarget {
  href: string;
  /** Initialization redirects replace the current entry and do not create a drill return. */
  replace?: true;
  /** 来源页面 id;宿主用它记录回跳,运行时不维护导航栈。 */
  sourcePageId?: string;
  /** 来源页当前查询串,含筛选与页面参数。 */
  sourceSearch?: string;
}

export interface RuntimeReplaceSearchContext {
  /** Query keys owned or explicitly opted out (`urlParams: false`) by the active page. */
  readonly managedKeys: readonly string[];
}

/** Canvas 等宿主在统一运行时导航接缝上的适配器。 */
export type {NavigationInputContract} from '../../runtime/src';
export interface RuntimeNavigation {
  /** Integrating application may translate a logical page URL into its deployed route. */
  resolveHref?(href:string):string;
  /** Trusted target declaration projection; never loads authorization candidates. */
  resolveTargetInputs?(href:string,options:{signal:AbortSignal}):NavigationInputContract|undefined|Promise<NavigationInputContract|undefined>;
  /** Optional source metadata/label; does not gate IOC return. */
  returnContext?: {
    entryId: string;
    label?: string;
    /** @deprecated Ignored by the header; use navigation.back to override browser return. */
    back?(): void;
  };
  /** Host-owned query keys retained alongside declared page inputs when `preserveUnknownSearchParams` is `false`. */
  preserveSearchParams?: readonly string[];
  /** Retain all undeclared host query keys (defaults to `true`; set `false` to strip unknown keys). Keys opted out via `urlParams: false` are always removed. */
  preserveUnknownSearchParams?: boolean;
  /** Replace the current entry without feeding the change back into mount/update. */
  replaceSearch?(search: string, context?: RuntimeReplaceSearchContext): void | Promise<void>;
  /** 返回 true 表示宿主已接管；否则保留浏览器导航。 */
  navigate?(target: RuntimeNavigationTarget): boolean | void;
  /** Overrides the IOC header's default browser history.back(); does not require returnContext. */
  back?(): void;
}

export type RuntimeConfigurationErrorCode =
  | 'DATA_GATEWAY_REQUIRED'
  | 'DATA_GATEWAY_INVALID'
  | 'DISPLAY_INPUTS_CONTEXT_CHANGED'
  | 'DISPLAY_INPUTS_INVALID'
  | 'DISPLAY_PERMISSION_CHANGED';

export interface RuntimeConfigurationError {
  code: RuntimeConfigurationErrorCode;
  message: string;
}

export type RuntimeViewEvent =
  | AuthRequiredEvent
  | {type:'navigation-error';href:string;code:'NAVIGATION_INPUT_INVALID'|'NAVIGATION_INPUT_UNAVAILABLE';message:string}
  | { type: 'ready'; pageId: string }
  | { type: 'invalid'; errors: TypedError[] }
  | {
      /** 引擎能力失败，与页面文档校验错误分开；版本均指页面协议版本。 */
      type: 'version-error';
      requiredSchemaVersion: string;
      currentSchemaVersion: string;
      supportedSchemaVersions: string[];
      message: string;
    }
  | {
      type: 'configuration-error';
      code: RuntimeConfigurationErrorCode;
      message: string;
    }
  | DataErrorEvent
  | { type: 'filter-change'; search: string;filterRevision?:number }
  | { type: 'tab-change'; search: string }
  | {
      type: 'navigate';
      href: string;
      replace?: true;
      sourcePageId?: string;
      sourceSearch?: string;
    };

export function configurationError(
  code: RuntimeConfigurationErrorCode,
  message: string
): RuntimeConfigurationError {
  return { code, message };
}

/**
 * 数据网关注入值的结构校验:主查询执行必备;候选值能力是独立端口,
 * 允许缺席(不支持候选值),但声明了就必须是函数(失败关闭)。
 */
export function isDataGateway(value: unknown): value is RuntimeDataGateway {
  return (
    isRecord(value) &&
    typeof value.fetchData === 'function' &&
    (value.fetchDimensionValues === undefined ||
      typeof value.fetchDimensionValues === 'function') &&
    (value.fetchFilterCandidates === undefined || typeof value.fetchFilterCandidates === 'function') &&
    (value.fetchMetricDefinitions === undefined || typeof value.fetchMetricDefinitions === 'function') &&
    (value.fetchColumnCandidates === undefined || typeof value.fetchColumnCandidates === 'function')
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type ReportDownloadFormat = 'png' | 'pdf';

export interface ReportDownloadOptions {
  /** 导出格式；省略时默认导出单张 PNG。 */
  format?: ReportDownloadFormat;
  /** 可选清晰度倍率：PNG/PDF 默认 2（支持 2 / 3 / 4）；无效值回退默认倍率。 */
  scale?: 2 | 3 | 4;
  /** 可选下载文件名（不含扩展名亦可）；省略时依次取顶层报告页头标题、页面 meta.title 或默认名称。 */
  filename?: string;
  /** 是否重新查询后端补全分页与未展开 Tab 数据；默认 false（直接复用当前页面已加载数据）。 */
  completeData?: boolean;
}

/** 正式渲染输入；创作行为不属于该 Interface。 */
export interface RuntimeViewProps {
  /** Opt in to terminating this page on DQE HTTP 401/403/419, then hand login to the application. */
  onAuthRequired?: (event: AuthRequiredEvent) => void;
  hostCanExport?: boolean;
  exportHandler?: import('./table/export/host').TableExportHandler;
  displayInputs?: DisplayInputs;
  /** Host-supplied named display dictionaries for `{ type: "dictionary", id }` formats. */
  displayDictionaries?: import('../../widgets/src/internal').DisplayDictionaries;
  /** Host-supplied named sort orders for table `defaultSort[].order` rules. */
  sortOrders?: import('@metriccanvas/data-execution').SortOrders;
  /** Host-supplied named allow-list sets for dataSource `rowFilter[].in` rules. */
  valueSets?: import('@metriccanvas/data-execution').ValueSets;
  document: unknown;

  execution?: import('../../runtime/src').ExecutionBootstrap;
  dataGateway?: RuntimeDataGateway;
  regionMap?: import('./region-map').RegionMapAdapter;
  aiSummary?: import('./ai-summary').AiSummaryConfig;
  filterEditing?: { readOnly: boolean; reason?: string };
  initialSearch?: string;
  navigation?: RuntimeNavigation;
  onevent?: (event: RuntimeViewEvent) => void;
  /** 精确修订预览标识，仅用于查询诊断定位。 */
  pageRevisionId?: string;
  /** 实例级语种（支持 zh-CN / en-US 及 zh_CN / en_US 归一化），支持运行中热更新。 */
  locale?: string;
  /** 可选外部跨页页头共享状态槽；省略时由当前挂载实例独占并在销毁时自动清理。 */
  headerSharedState?: import('./header-shared-state').HeaderSharedState;
}
