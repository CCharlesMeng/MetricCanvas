import {
  cloneSortOrders,
  cloneValueSets,
  debugWarn,
  type SortOrders,
  supportsMembershipCandidates,
  type ValueSets,
} from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import {
  type Component,
  conditionSourceIds,
  type DimensionFilterDeclaration,
  engineUiMessages,
  type FilterDeclaration,
  flattenPageComponents,
  formatUiMessage,
  localizeEngineErrorMessage,
  localizePageDocument,
  nativeSourceFilterIds,
  type PolicyNode,
  projectFieldSelections,
  type ReportHeaderComponent,
  type ReportHeaderProps,
  type Row,
  reportExportScale,
  type TableComponent,
  type TableHeaderFilters,
} from '@metriccanvas/page/internal';
import {
  type DisplaySnapshot,
  ExportViewError,
  type FilterValues,
  type PageDataSnapshots,
  type PageParamValues,
  type PageSnapshotStream,
  type RuntimeDataGateway,
} from '../../../runtime/src';
import {
  cloneDisplayDictionaries,
  type DisplayDictionaries,
  type TableViewState,
} from '../../../widgets/src/internal';
import { createExportController } from '../export/task-lifecycle';
import type { AiSummarySnapshot } from '../ai-summary';
import type { SummaryCapture } from '../export/export-render-state';
import type { MapViewport, RegionMapAdapter } from '../region-map';
import {
  downloadReportBlob,
  type ReportExportButton,
  type ReportExportContext,
  reportExportFilename,
} from '../report-export/report-export-context';
import { downloadReportPdf } from '../report-export/report-pdf-client';
import { generateReportPng } from '../report-export/report-png-client';
import type { withReportView } from '../report-export/report-view';
import type { createTableController } from '../table/controller';
import type { TableExportHandler } from '../table/export/host';
import { exportVisibleTable } from '../table/export/task';
import type { ReportDownloadOptions } from '../types';
import type { sourceFilterCandidates } from './filter-candidates';
import type { PageState, SurfaceExportSnapshot, SurfaceRegionMapSelection } from './types';

// ':' cannot occur in a component id; page tasks cannot collide with table exports.
export const PAGE_EXPORT_TASK = 'page:export';

interface ReportFileRequest {
  format: ReportExportButton['format'];
  filename: string;
  scale: ReturnType<typeof reportExportScale>;
  generation: number;
  locale?: string;
}

export interface SurfaceExportAdapters {
  withReportView?: typeof withReportView;
  downloadReportPdf?: typeof downloadReportPdf;
  generateReportPng?: typeof generateReportPng;
  downloadReportBlob?: typeof downloadReportBlob;
  exportVisibleTable?: typeof exportVisibleTable;
}

export interface SurfaceExportDeps {
  getPageState: () => PageState;
  getDeclarationPage: () => Page | undefined;
  getDeclarations: () => readonly FilterDeclaration[];
  getInitializing: () => boolean;
  getHostCanExport: () => boolean | undefined;
  getExportHandler: () => TableExportHandler | undefined;
  getStream: () => PageSnapshotStream | null;
  getSurfaceRoot: () => HTMLElement | undefined;
  getActiveGateway: () => RuntimeDataGateway;
  getDisplaySnapshot: () => DisplaySnapshot | undefined;
  getFilterRevision: () => number;
  getFilterValues: () => FilterValues;
  getPageParams: () => PageParamValues;
  getSnapshots: () => PageDataSnapshots;
  getBlockedFilters: () => readonly string[];
  getTableViews: () => Record<string, TableViewState>;
  getAppliedTableHeaderFilters: () => Record<string, TableHeaderFilters>;
  getTableController: () => ReturnType<typeof createTableController> | undefined;
  getRegionMap: () => RegionMapAdapter | undefined;
  getDisplayDictionaries?: () => DisplayDictionaries | undefined;
  getSortOrders?: () => SortOrders | undefined;
  getValueSets?: () => ValueSets | undefined;
  getLiveViewports: () => ReadonlyMap<string, () => MapViewport | undefined>;
  getSummaryCapture: () => SummaryCapture;
  getLocale?: () => string;
  getLocalizedPage?: () => Page | null;
  sourceFilterCandidates: (
    declaration: DimensionFilterDeclaration,
  ) => ReturnType<typeof sourceFilterCandidates>;
  currentRegionMapSelection: () => SurfaceRegionMapSelection;
  actionAllowed: (component: TableComponent, action: PolicyNode, row?: Row) => boolean;
  onChange: (snapshot: SurfaceExportSnapshot) => void;
  adapters?: SurfaceExportAdapters;
}

type CapturedSummary = Extract<AiSummarySnapshot, { status: 'ready' | 'empty' }>;

function captureSummaryEntries(summaryCapture: SummaryCapture): Record<string, CapturedSummary> {
  return Object.fromEntries(
    [...summaryCapture].map(([id, read]): [string, CapturedSummary] => {
      const value = read();
      return [id, value.status === 'ready' ? { ...value } : { status: 'empty' as const }];
    }),
  );
}

type CandidateEntry = readonly [string, ReturnType<typeof sourceFilterCandidates>];

function captureSourceCandidates(
  declarations: readonly FilterDeclaration[],
  readCandidates: (
    declaration: DimensionFilterDeclaration,
  ) => ReturnType<typeof sourceFilterCandidates>,
): Map<string, ReturnType<typeof sourceFilterCandidates>> {
  const entries = declarations.flatMap((filter): readonly [CandidateEntry] | never[] =>
    filter.type === 'dimension' && filter.candidates != null
      ? ([[filter.id, readCandidates(filter)] as const] as const)
      : [],
  );
  return structuredClone(new Map(entries));
}

export class SurfaceExportController {
  private state: SurfaceExportSnapshot = {
    tableExportStates: {},
    reportExportMessage: '',
    reportExportError: undefined,
    reportExportActive: undefined,
  };
  private reportExportGeneration = 0;
  private readonly taskController: ReturnType<typeof createExportController>;

  constructor(private readonly deps: SurfaceExportDeps) {
    this.taskController = createExportController((next): void => {
      this.publish({ tableExportStates: next });
    });
  }

  get snapshot(): SurfaceExportSnapshot {
    return this.state;
  }

  get isReportBusy(): boolean {
    return this.state.tableExportStates[PAGE_EXPORT_TASK]?.busy ?? false;
  }

  private publish(patch: Partial<SurfaceExportSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onChange(this.state);
  }

  createContext(getReactiveSnapshot: () => SurfaceExportSnapshot): ReportExportContext {
    return {
      get busy(): boolean {
        return getReactiveSnapshot().tableExportStates[PAGE_EXPORT_TASK]?.busy ?? false;
      },
      get active(): SurfaceExportSnapshot['reportExportActive'] {
        return getReactiveSnapshot().reportExportActive;
      },
      get error(): string | undefined {
        return getReactiveSnapshot().reportExportError;
      },
      get message(): string {
        return getReactiveSnapshot().reportExportMessage;
      },
      download: (props, button): Promise<void> => this.downloadReport(props, button),
    };
  }

  sourceBlocked(page: Page, sourceId: string): boolean {
    const stream = this.deps.getStream();
    const filterValues = this.deps.getFilterValues();
    if (stream?.getSourceProgram()?.preparing(sourceId, filterValues)) {
      return true;
    }
    const blockedFilters = this.deps.getBlockedFilters();
    const membership = supportsMembershipCandidates(this.deps.getActiveGateway());
    return [...conditionSourceIds(page, sourceId)].some((id): boolean =>
      nativeSourceFilterIds(page, id, membership).some((filterId): boolean =>
        blockedFilters.includes(filterId),
      ),
    );
  }

  cancelBlockedExports(page: Page): void {
    if (!this.deps.getBlockedFilters().length) {
      return;
    }
    for (const component of flattenPageComponents(page)) {
      if (component.type === 'table' && this.sourceBlocked(page, component.data.main)) {
        this.taskController.cancel(component.id);
      }
    }
    if (Object.keys(page.dataSources).some((id): boolean => this.sourceBlocked(page, id))) {
      this.taskController.cancel(PAGE_EXPORT_TASK);
    }
  }

  cancelTableExport(componentId: string): void {
    this.taskController.cancel(componentId);
  }

  reset(): void {
    this.reportExportGeneration++;
    this.publish({ reportExportMessage: '', reportExportError: undefined });
    this.taskController.reset();
  }

  dispose(): void {
    this.reportExportGeneration++;
    this.taskController.reset();
  }

  private resolveExportedTable(
    component: TableComponent,
    page: Page,
    tableController?: ReturnType<typeof createTableController>,
  ): { localizedPage: Page; exportedComponent: TableComponent } | null {
    tableController?.syncColumns(component);
    const projected = tableController?.project(component) ?? component;
    if (!projected.props.columns.length) {
      return null;
    }
    const frozenLocale = this.deps.getLocale?.();
    const localizedPage =
      this.deps.getLocalizedPage?.() ?? localizePageDocument(page, frozenLocale);
    const localizedComponent =
      (flattenPageComponents(localizedPage).find((item): boolean => item.id === projected.id) as
        TableComponent | undefined) ?? component;
    const exportedComponent = tableController?.project(localizedComponent) ?? projected;
    if (!exportedComponent.props.columns.length) {
      return null;
    }
    return { localizedPage, exportedComponent };
  }

  async exportTable(component: TableComponent): Promise<void> {
    if (this.deps.getInitializing() || this.deps.getHostCanExport() === false) {
      return;
    }
    const pageState = this.deps.getPageState();
    const stream = this.deps.getStream();
    if (pageState.phase !== 'ready' || !stream) {
      return;
    }
    const exportPolicy = component.props.toolbar?.export;
    if (!exportPolicy || !this.deps.actionAllowed(component, exportPolicy)) {
      return;
    }
    const resolved = this.resolveExportedTable(
      component,
      pageState.page,
      this.deps.getTableController(),
    );
    if (!resolved) {
      return;
    }
    const expansionFilter = component.props.rowExpansion?.selection?.filter;
    const blocked =
      this.sourceBlocked(pageState.page, component.data.main) ||
      Boolean(expansionFilter && this.deps.getBlockedFilters().includes(expansionFilter));
    const frozenLocale = this.deps.getLocale?.();
    const runTableExport = this.deps.adapters?.exportVisibleTable ?? exportVisibleTable;
    await runTableExport({
      exportHandler: this.deps.getExportHandler(),
      page: resolved.localizedPage,
      component: resolved.exportedComponent,
      stream,
      gateway: this.deps.getActiveGateway(),
      controller: this.taskController,
      params: this.deps.getPageParams(),
      blocked,
      locale: frozenLocale,
      state: {
        now: new Date(),
        displayDictionaries: cloneDisplayDictionaries(this.deps.getDisplayDictionaries?.()),
        sortOrders: cloneSortOrders(this.deps.getSortOrders?.()),
        valueSets: cloneValueSets(this.deps.getValueSets?.()),
        displaySnapshot: this.deps.getDisplaySnapshot(),
        filterRevision: this.deps.getFilterRevision(),
        currentYear: stream.captureComputeYear(),
        filters: this.deps.getFilterValues(),
        tables: this.deps.getTableViews(),
        headerFilters: this.deps.getAppliedTableHeaderFilters(),
      },
    });
  }

  async prepareReport<T>(
    consume: (view: { target: HTMLElement; signal: AbortSignal }) => Promise<T>,
    scale = 2,
    completeData = true,
  ): Promise<T> {
    const pageState = this.deps.getPageState();
    const stream = this.deps.getStream();
    const surfaceRoot = this.deps.getSurfaceRoot();
    if (pageState.phase !== 'ready' || !stream || !surfaceRoot) {
      throw new ExportViewError('EXPORT_NOT_READY', '页面实例尚未就绪');
    }
    // Capture every runtime value before the first await; later interactions stay independent.
    const declarationPage = this.deps.getDeclarationPage();
    const filterValues = this.deps.getFilterValues();
    if (declarationPage) {
      projectFieldSelections({ ...declarationPage, detailViews: undefined }, filterValues);
    }
    const frozenLocale = this.deps.getLocale?.();
    const sourcePage =
      this.deps.getLocalizedPage?.() ?? localizePageDocument(pageState.page, frozenLocale);
    const page = JSON.parse(JSON.stringify(sourcePage)) as Page;
    const summaries = captureSummaryEntries(this.deps.getSummaryCapture());
    if (Object.keys(page.dataSources).some((id): boolean => this.sourceBlocked(page, id))) {
      throw new ExportViewError('EXPORT_NOT_READY', '筛选待确认或候选未就绪，暂不能导出页面');
    }
    const sourceCandidates = captureSourceCandidates(
      this.deps.getDeclarations(),
      this.deps.sourceFilterCandidates,
    );
    const regionMap = this.deps.getRegionMap();
    const state = {
      page,
      locale: frozenLocale,
      sourceCandidates,
      regionSelection: this.deps.currentRegionMapSelection(),
      geography: structuredClone(regionMap?.geography),
      displayNames: structuredClone(regionMap?.displayNames),
      displayDictionaries: cloneDisplayDictionaries(this.deps.getDisplayDictionaries?.()),
      sortOrders: cloneSortOrders(this.deps.getSortOrders?.()),
      valueSets: cloneValueSets(this.deps.getValueSets?.()),
      viewports: new Map(
        Array.from(
          this.deps.getLiveViewports(),
          ([key, read]): readonly [string, MapViewport | undefined] => [key, read()] as const,
        ),
      ),
      now: new Date(),
      displaySnapshot: structuredClone(this.deps.getDisplaySnapshot()),
      filterRevision: this.deps.getFilterRevision(),
      currentYear: stream.captureComputeYear(),
      filters: structuredClone(new Map(filterValues)),
      snapshots: structuredClone(new Map(this.deps.getSnapshots())),
      tables: JSON.parse(JSON.stringify(this.deps.getTableViews())),
      headerFilters: JSON.parse(JSON.stringify(this.deps.getAppliedTableHeaderFilters())),
      summaries,
      sourceViews: stream.captureViews(),
    };
    const queries = stream.captureQueries();
    const program = stream.getSourceProgram();
    const runWithReportView = this.deps.adapters?.withReportView;
    if (!runWithReportView) {
      throw new ExportViewError('EXPORT_NOT_READY', '报告导出视图适配器未配置');
    }
    const activeGateway = this.deps.getActiveGateway();
    return this.taskController.run(PAGE_EXPORT_TASK, (controller): Promise<T> =>
      runWithReportView(
        {
          state,
          queries,
          gateway: activeGateway,
          sourceRoot: surfaceRoot,
          controller,
          program,
          scale,
          completeData,
        },
        consume,
      ),
    );
  }

  downloadReport(props: ReportHeaderProps, button: ReportExportButton): Promise<void> {
    if (this.isReportBusy) {
      return Promise.resolve();
    }
    // Button failures are already reflected in its status and structured diagnostics.
    return this.runReportDownload(props, button).catch((): undefined => undefined);
  }

  async downloadProgrammaticReport(options?: ReportDownloadOptions): Promise<void> {
    const format = options?.format ?? 'png';
    if (format !== 'png' && format !== 'pdf') {
      throw new Error(`Unsupported report export format: ${String(format)}`);
    }
    const current = this.deps.getPageState();
    if (current.phase !== 'ready' || this.deps.getInitializing()) {
      throw new ExportViewError('EXPORT_NOT_READY', '页面实例尚未就绪');
    }
    if (current.page.layout === 'dashboard') {
      throw new Error(
        format === 'pdf' ? '仅 Report 页面支持下载整页 PDF' : '仅 Report 页面支持下载整页报告',
      );
    }
    const page = this.deps.getLocalizedPage?.() ?? current.page;
    const header = page.sections
      .flatMap((section): Component[] => section.components)
      .find((component): component is ReportHeaderComponent => component.type === 'reportHeader');
    const headerTitle = header?.props.title ?? '';
    const pageTitle = page.meta?.title ?? '';
    const title = headerTitle || pageTitle;
    const scale: 2 | 3 | 4 = options?.scale === 3 || options?.scale === 4 ? options.scale : 2;
    const completeData = options?.completeData === true;
    await this.runReportDownload(
      { title },
      {
        format,
        ...(options?.filename !== undefined ? { filename: options.filename } : {}),
        scale,
      },
      { scale, completeData },
    );
  }

  async downloadReportPdf(): Promise<void> {
    return this.downloadProgrammaticReport({ format: 'pdf' });
  }

  private async runReportDownload(
    props: ReportHeaderProps,
    button: ReportExportButton,
    runtimeOptions?: { scale?: 2 | 3 | 4; completeData?: boolean },
  ): Promise<void> {
    if (this.isReportBusy) {
      throw new ExportViewError('EXPORT_BUSY', '该导出任务正在执行');
    }
    const generation = ++this.reportExportGeneration;
    const frozenLocale = this.deps.getLocale?.();
    const ui = engineUiMessages(frozenLocale);
    const filename = reportExportFilename(props, button, frozenLocale);
    const scale = runtimeOptions?.scale ?? reportExportScale(button.format, button.scale);
    const completeData = runtimeOptions?.completeData ?? true;
    const request = {
      format: button.format,
      filename,
      scale,
      generation,
      locale: frozenLocale,
    };
    this.publish({
      reportExportActive: button,
      reportExportError: undefined,
      reportExportMessage: ui.preparingReport,
    });
    try {
      await this.prepareReport(
        (view): Promise<void> => this.consumeReportExport(view, request),
        scale,
        completeData,
      );
    } catch (cause) {
      this.handleReportExportError(cause, generation, frozenLocale);
      throw cause;
    } finally {
      if (generation === this.reportExportGeneration) {
        this.publish({ reportExportMessage: '' });
      }
    }
  }

  private async consumeReportExport(
    view: { target: HTMLElement; signal: AbortSignal },
    { format, filename, scale, generation, locale }: ReportFileRequest,
  ): Promise<void> {
    const ui = engineUiMessages(locale);
    const updateMessage = (message: string): void => {
      if (generation === this.reportExportGeneration) {
        this.publish({ reportExportMessage: message });
      }
    };
    if (format === 'pdf') {
      const pdf = this.deps.adapters?.downloadReportPdf ?? downloadReportPdf;
      await pdf(
        view.target,
        view.signal,
        filename,
        (done, total): void =>
          updateMessage(formatUiMessage(ui.generatingPdfProgress, done, total)),
        scale,
      );
      return;
    }
    const png = this.deps.adapters?.generateReportPng ?? generateReportPng;
    const downloadBlob = this.deps.adapters?.downloadReportBlob ?? downloadReportBlob;
    const file = await png(view.target, view.signal, scale, (done, total): void =>
      updateMessage(formatUiMessage(ui.generatingImageProgress, Math.floor((done / total) * 100))),
    );
    view.signal.throwIfAborted();
    const surfaceRoot = this.deps.getSurfaceRoot();
    if (generation === this.reportExportGeneration && surfaceRoot != null) {
      downloadBlob(surfaceRoot.ownerDocument, file.blob, filename);
    }
  }

  private handleReportExportError(cause: unknown, generation: number, locale?: string): void {
    if (generation !== this.reportExportGeneration) {
      return;
    }
    if (cause instanceof ExportViewError && cause.code === 'EXPORT_CANCELLED') {
      return;
    }
    if (!(cause instanceof ExportViewError && cause.code === 'EXPORT_CHART_FAILED')) {
      const rawMessage =
        cause instanceof Error ? cause.message : engineUiMessages(locale).exportFailedRetry;
      this.publish({ reportExportError: localizeEngineErrorMessage(rawMessage, locale) });
    }
    debugWarn('[MetricCanvas][REPORT_EXPORT_FAILED] 报告导出失败', cause);
  }
}
