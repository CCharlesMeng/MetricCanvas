import type { RuntimeDataGateway } from '@metriccanvas/engine';
import type {
  AiSummaryConfig,
  ReportDownloadFormat,
  ReportDownloadOptions,
  RuntimeNavigation,
  RuntimeViewEvent,
} from '@metriccanvas/engine/ui';

export interface RuntimeInput {
  dataInspector?: import('@metriccanvas/engine').DataInspector;
  onAuthRequired?: (event: import('@metriccanvas/engine/ui').AuthRequiredEvent) => void;
  exportHandler?: import('@metriccanvas/engine/ui').TableExportHandler;
  displayInputs?: import('@metriccanvas/engine').DisplayInputs;
  /** Host-supplied named display dictionaries for `{ type: "dictionary", id }` formats. */
  displayDictionaries?: import('@metriccanvas/engine/ui').DisplayDictionaries;
  /** Host-supplied named sort orders for table `defaultSort[].order` rules. */
  sortOrders?: import('@metriccanvas/engine/ui').SortOrders;
  /** Host-supplied named allow-list sets for dataSource `rowFilter[].in` rules. */
  valueSets?: import('@metriccanvas/engine/ui').ValueSets;
  /** Host-owned Excel permission for the current route. Only literal true grants export. */
  permissions?: { canExport?: boolean; funcAuthority?: readonly unknown[] };
  document: unknown;
  execution?: import('@metriccanvas/engine').ExecutionBootstrap;
  /** 主查询执行必备;维度候选值端口可选,缺席即筛选候选值不可用。 */
  dataGateway?: RuntimeDataGateway;
  regionMap?: import('@metriccanvas/engine/ui').RegionMapAdapter;
  aiSummary?: AiSummaryConfig;
  filterEditing?: { readOnly: boolean; reason?: string };
  /** 查询串；省略时读取当前 window 的 search 和 hash 路由 query。空串禁用自动读取。 */
  initialSearch?: string;
  /** 可选应用能力；省略时按普通浏览器链接跳转。 */
  navigation?: RuntimeNavigation;
  /** 实例级语种（支持 zh-CN / en-US 及 zh_CN / en_US 归一化），支持 update 热切换且不重置会话。 */
  locale?: string;
  /** 可选跨页页头共享状态槽；省略时由当前挂载句柄独占并在 destroy() 时自动清理。 */
  headerSharedState?: import('@metriccanvas/engine/ui').HeaderSharedState;
}

/**
 * 嵌入 API 的事件面就是统一运行时视图的事件面。
 * 真源在 `@metriccanvas/engine/ui` 的 `RuntimeViewEvent`(ADR-0025),
 * 这里只保留 embed 的历史公开名,不再逐字段复制。
 */
export type RuntimeEvent = RuntimeViewEvent;

export interface MountOptions extends RuntimeInput {
  onEvent?: (event: RuntimeEvent) => void;
}

export interface RuntimeHandle {
  update: (input: MountOptions) => void;
  /** Generates and starts a browser download for the current Report after its ready event (defaults to PNG). */
  downloadReport: (options?: ReportDownloadOptions) => Promise<void>;
  /** Generates and starts a browser PDF download for the current Report after its ready event. */
  downloadReportPdf: () => Promise<void>;
  destroy: () => void;
}

export type { ReportDownloadFormat, ReportDownloadOptions };

export type {
  DataPeriodFact,
  DisplayInputsSnapshot,
  DisplayInputsSource,
} from '@metriccanvas/page';
