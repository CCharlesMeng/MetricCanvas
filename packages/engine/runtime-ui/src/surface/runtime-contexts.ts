import type { SortOrders, ValueSets } from '@metriccanvas/data-execution/runtime';
import { canonicalizeJson } from '@metriccanvas/page';
import { chartOptionPaths, type Page } from '@metriccanvas/page/internal';
import { setUiLocale } from '@metriccanvas/ui';
import { setContext } from 'svelte';
import {
  CHART_OPTION_PATHS,
  type DisplayDictionaries,
  RUNTIME_LOCALE_CONTEXT,
  TABLE_EXPORT_ALLOWED,
} from '../../../widgets/src/internal';
import {
  DISPLAY_DICTIONARIES_CONTEXT,
  PRESENTATION_CONTEXT,
  SORT_ORDERS_CONTEXT,
  VALUE_SETS_CONTEXT,
} from './context-keys';
import { AI_SUMMARY_RUNTIME_CONTEXT, type AiSummaryRuntimeReader } from '../ai-summary';
import {
  SOURCE_FILTER_CONTEXT,
  type SourceFilterReader,
  type SourceFilterBinding,
  sourceFilterSelection,
} from '../dashboard/source-filter-context';
import { SUMMARY_EXPORT_CAPTURE, type SummaryCapture } from '../export/export-render-state';
import { METRIC_ROW_ACTION_CONTEXT, type MetricRowActionHandler } from '../component-dispatch/metric-row-action';
import { preparationBlocksFilter } from './preparation-blocked';
import {
  type MapViewport,
  REGION_MAP_CONTEXT,
  type RegionMapAdapter,
  type RegionMapContext,
} from '../region-map';
import { REPORT_EXPORT_CONTEXT } from '../report-export/report-export-context';
import { RETAINED_SCREEN_DATA, type RetainedScreenData } from '../component-dispatch/retained-screen-data';
import { TAB_SELECTION_CONTEXT, type TabSelectionContext } from '../component-dispatch/tab-selection';
import { TABLE_EXPORT_HANDLER, type TableExportHandler } from '../table/export/host';
import type { SurfaceExportController } from './page-export';
import type { PageLifecycleController } from './page-lifecycle';
import type {
  PresentationResult,
  SurfaceExportSnapshot,
  SurfaceLifecycleSnapshot,
  SurfaceRegionMapSelection,
} from './types';

export interface SurfaceContextWiring {
  retainedScreenData: RetainedScreenData;
  liveViewports: Map<string, () => MapViewport | undefined>;
  summaryCapture: SummaryCapture;
  lifecycle: PageLifecycleController;
  exportController: SurfaceExportController;
  getLifecycleState: () => SurfaceLifecycleSnapshot;
  getExportState: () => SurfaceExportSnapshot;
  getPresentation: () => PresentationResult | null;
  getRegionMap: () => RegionMapAdapter | undefined;
  getDisplayDictionaries?: () => DisplayDictionaries | undefined;
  getSortOrders?: () => SortOrders | undefined;
  getValueSets?: () => ValueSets | undefined;
  getExportHandler: () => TableExportHandler | undefined;
  getHostCanExport: () => boolean | undefined;
  getDocument: () => unknown;
  getPageRevisionId: () => string | undefined;
  getLocale: () => string;
  currentRegionMapSelection: () => SurfaceRegionMapSelection;
}

export function createSurfaceStores(): {
  liveViewports: Map<string, () => MapViewport | undefined>;
  summaryCapture: SummaryCapture;
} {
  return {
    liveViewports: new Map<string, () => MapViewport | undefined>(),
    summaryCapture: new Map(),
  };
}

type RuntimeSourceFilter = SourceFilterBinding & {
  pagination: SourceFilterBinding['pagination'];
  confirmation: boolean;
  preparing: boolean;
};
type SummaryContext = NonNullable<ReturnType<AiSummaryRuntimeReader>> & {
  pageRevision: string | undefined;
  locale: string;
};

export function registerSurfaceContexts(wiring: SurfaceContextWiring): void {
  setContext(RETAINED_SCREEN_DATA, wiring.retainedScreenData);

  setContext<RegionMapContext>(REGION_MAP_CONTEXT, {
    adapter: wiring.getRegionMap,
    overrides: (): Page['mapOverrides'] => {
      const pageState = wiring.getLifecycleState().pageState;
      return pageState.phase === 'ready' ? pageState.page.mapOverrides : undefined;
    },
    capture(key, read): () => void {
      wiring.liveViewports.set(key, read);
      return (): void => {
        if (wiring.liveViewports.get(key) === read) {
          wiring.liveViewports.delete(key);
        }
      };
    },
    selection: wiring.currentRegionMapSelection,
  });

  setContext<TabSelectionContext>(TAB_SELECTION_CONTEXT, {
    selections: (): Record<string, string> => wiring.getLifecycleState().tabSelections,
    select: wiring.lifecycle.selectTab,
    selectFromMetric: wiring.lifecycle.selectTabFromMetric,
  });
  setContext<MetricRowActionHandler>(
    METRIC_ROW_ACTION_CONTEXT,
    wiring.lifecycle.runMetricRowAction,
  );

  setContext(SUMMARY_EXPORT_CAPTURE, wiring.summaryCapture);
  setContext(REPORT_EXPORT_CONTEXT, wiring.exportController.createContext(wiring.getExportState));

  setContext(CHART_OPTION_PATHS, (): Map<string, string> => {
    const pageState = wiring.getLifecycleState().pageState;
    return pageState.phase === 'ready'
      ? chartOptionPaths(pageState.page)
      : new Map<string, string>();
  });

  setContext(TABLE_EXPORT_HANDLER, wiring.getExportHandler);
  setContext(DISPLAY_DICTIONARIES_CONTEXT, (): DisplayDictionaries | undefined => wiring.getDisplayDictionaries?.());
  setContext(SORT_ORDERS_CONTEXT, (): SortOrders | undefined => wiring.getSortOrders?.());
  setContext(VALUE_SETS_CONTEXT, (): ValueSets | undefined => wiring.getValueSets?.());
  setContext(TABLE_EXPORT_ALLOWED, (): boolean => wiring.getHostCanExport() !== false);
  setContext(RUNTIME_LOCALE_CONTEXT, wiring.getLocale);
  setUiLocale(wiring.getLocale);
  setContext(PRESENTATION_CONTEXT, wiring.getPresentation);

  setContext<SourceFilterReader>(SOURCE_FILTER_CONTEXT, (id): RuntimeSourceFilter | undefined => {
    const state = wiring.getLifecycleState();
    const declaration = state.declarations.find((filter): boolean => filter.id === id);
    if (declaration?.type !== 'dimension' || !declaration.candidates) {
      return undefined;
    }
    return {
      declaration,
      ...sourceFilterSelection(state.filterValues, id),
      candidates: wiring.lifecycle.sourceFilterCandidatesFor(declaration),
      pagination: wiring.lifecycle.sourceFilterPaginationFor(declaration),
      confirmation: state.confirmationFilters.includes(id),
      preparing: preparationBlocksFilter(declaration, state.declarations, state.preparingFilters),
      onchange: (values, level): void => wiring.lifecycle.writeDimension(declaration, values, level),
      onretry: (): void => wiring.lifecycle.retryCandidates(id),
    };
  });

  const summaryRuntime: AiSummaryRuntimeReader = (): SummaryContext | undefined => {
    const state = wiring.getLifecycleState();
    if (state.pageState.phase !== 'ready' || state.initializing) {
      return undefined;
    }
    const presentation = wiring.getPresentation();
    return {
      page: {
        ...state.pageState.page,
        sections: presentation?.sections ?? state.pageState.page.sections,
      },
      pageRevision: wiring.getPageRevisionId(),
      documentKey: canonicalizeJson(wiring.getDocument()),
      filters: state.filterValues,
      queries: wiring.lifecycle.currentStream?.captureQueries() ?? new Map(),
      tabs: state.tabSelections,
      locale: wiring.getLocale(),
    };
  };
  setContext(AI_SUMMARY_RUNTIME_CONTEXT, summaryRuntime);
}
