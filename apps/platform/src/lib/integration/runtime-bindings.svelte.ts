import {
  isDisplayInputs,
  type DisplayInputs,
  type FilterCandidatesGateway,
  type RuntimeDataGateway,
} from '@metriccanvas/engine';
import { isDataGateway, type AiSummaryConfig, type AuthRequiredEvent } from '@metriccanvas/engine/ui/types';
import type { DisplayDictionaries, RegionMapAdapter, TableExportHandler } from '@metriccanvas/engine/ui';
import type { PlatformRuntimeBindings } from './contract';

interface ParsedBindings {
  dataGateway: RuntimeDataGateway | null;
  displayInputs: DisplayInputs | null;
  displayDictionaries: DisplayDictionaries | null;
  regionMap: RegionMapAdapter | null;
  hostCanExport: boolean | null;
  exportHandler: TableExportHandler | null;
  aiSummary: AiSummaryConfig | null;
  onAuthRequired: ((event: AuthRequiredEvent) => void) | null;
  locale: string | null;
  filterEditing: { readOnly: boolean; reason?: string } | null;
}

interface RuntimeBindingsStore {
  readonly dataGateway: RuntimeDataGateway;
  readonly workbenchGateway: RuntimeDataGateway;
  readonly displayInputs?: DisplayInputs;
  readonly displayDictionaries?: DisplayDictionaries;
  readonly regionMap?: RegionMapAdapter;
  readonly onDataInspector?: PlatformRuntimeBindings['onDataInspector'];
  readonly canInspectData?: boolean;
  readonly hostCanExport?: boolean;
  readonly exportHandler?: TableExportHandler;
  readonly aiSummary: AiSummaryConfig;
  readonly onAuthRequired?: (event: AuthRequiredEvent) => void;
  readonly locale?: string;
  readonly filterEditing?: { readOnly: boolean; reason?: string };
  update: (next: PlatformRuntimeBindings) => void;
}

interface RuntimeBindingsFallbacks {
  dataGateway: RuntimeDataGateway;
  workbenchGateway: RuntimeDataGateway;
  displayInputs?: DisplayInputs;
  filterCandidates?: FilterCandidatesGateway;
  aiSummary: AiSummaryConfig;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readExportPermission(
  permissions?: NonNullable<PlatformRuntimeBindings['permissions']>,
): boolean | null {
  return permissions === undefined ? null : permissions.canExport === true;
}

function validateDataGateway(value: unknown): RuntimeDataGateway | null {
  if (value === undefined) {
    return null;
  }
  if (!isDataGateway(value)) {
    throw Error('runtime.dataGateway必须实现fetchData');
  }
  return value;
}

function validateDisplayInputs(value: unknown): DisplayInputs | null {
  if (value === undefined) {
    return null;
  }
  if (!isDisplayInputs(value)) {
    throw Error('displayInputs必须实现getSnapshot/subscribe');
  }
  return value;
}

function validateDisplayDictionaries(value: unknown): DisplayDictionaries | null {
  if (value === undefined) {
    return null;
  }
  if (!isPlainObject(value)) {
    throw Error('runtime.displayDictionaries必须是键值对象');
  }
  return value as DisplayDictionaries;
}

function validateRegionMap(value: unknown): RegionMapAdapter | null {
  if (value === undefined) {
    return null;
  }
  if (!isPlainObject(value)) {
    throw Error('runtime.regionMap必须是对象');
  }
  return value as RegionMapAdapter;
}

function validateExportHandler(value: unknown): TableExportHandler | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'function') {
    throw Error('runtime.exportHandler必须是函数');
  }
  return value as TableExportHandler;
}

function validateAiSummary(value: unknown): AiSummaryConfig | null {
  if (value === undefined) {
    return null;
  }
  if (!isPlainObject(value) || typeof value.generate !== 'function') {
    throw Error('runtime.aiSummary必须实现generate');
  }
  return value as unknown as AiSummaryConfig;
}

function validateAuthRequired(value: unknown): ((event: AuthRequiredEvent) => void) | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'function') {
    throw Error('runtime.onAuthRequired必须是函数');
  }
  return value as (event: AuthRequiredEvent) => void;
}

function composeHostGateway(
  hostGateway: RuntimeDataGateway | null,
  candidates?: FilterCandidatesGateway,
): RuntimeDataGateway | null {
  if (!hostGateway) {
    return null;
  }
  if (!candidates || typeof hostGateway.fetchFilterCandidates === 'function') {
    return hostGateway;
  }
  const fetchFilterCandidates: FilterCandidatesGateway['fetchFilterCandidates'] = (
    request,
    options,
  ): ReturnType<FilterCandidatesGateway['fetchFilterCandidates']> =>
    candidates.fetchFilterCandidates(request, options);
  return new Proxy(hostGateway, {
    get(target, prop): unknown {
      if (prop === 'fetchFilterCandidates') {
        return fetchFilterCandidates;
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function'
        ? (...args: unknown[]): unknown =>
            (value as (...params: unknown[]) => unknown).apply(target, args)
        : value;
    },
    has(target, prop): boolean {
      return prop === 'fetchFilterCandidates' || Reflect.has(target, prop);
    },
  });
}

function parseBindings(
  input?: PlatformRuntimeBindings,
  candidates?: FilterCandidatesGateway,
): ParsedBindings {
  const hostGateway = composeHostGateway(validateDataGateway(input?.dataGateway), candidates);
  return {
    dataGateway: hostGateway,
    displayInputs: validateDisplayInputs(input?.displayInputs),
    displayDictionaries: validateDisplayDictionaries(input?.displayDictionaries),
    regionMap: validateRegionMap(input?.regionMap),
    hostCanExport: readExportPermission(input?.permissions),
    exportHandler: validateExportHandler(input?.exportHandler),
    aiSummary: validateAiSummary(input?.aiSummary),
    onAuthRequired: validateAuthRequired(input?.onAuthRequired),
    locale: input?.locale ?? null,
    filterEditing: input?.filterEditing ?? null,
  };
}

/**
 * Reactive store for host-supplied rendering bindings (`$state.raw` preserves host object identity
 * for gateways, region maps, and adapters without Svelte deep-proxying).
 */
export function createRuntimeBindingsStore(
  fallbacks: RuntimeBindingsFallbacks,
  initial?: PlatformRuntimeBindings,
): RuntimeBindingsStore {
  const parsed = parseBindings(initial, fallbacks.filterCandidates);
  let hostGateway = $state.raw<RuntimeDataGateway | null>(parsed.dataGateway);
  let hostDisplayInputs = $state.raw<DisplayInputs | null>(parsed.displayInputs);
  let hostDisplayDictionaries = $state.raw<DisplayDictionaries | null>(parsed.displayDictionaries);
  let hostRegionMap = $state.raw<RegionMapAdapter | null>(parsed.regionMap);
  let onDataInspector = $state.raw(initial?.onDataInspector);
  let canInspectData = $state<boolean | undefined>(initial?.permissions?.canInspectData);
  let hostCanExport = $state<boolean | null>(parsed.hostCanExport);
  let hostExportHandler = $state.raw<TableExportHandler | null>(parsed.exportHandler);
  let hostAiSummary = $state.raw<AiSummaryConfig | null>(parsed.aiSummary);
  let hostOnAuthRequired = $state.raw<((event: AuthRequiredEvent) => void) | null>(
    parsed.onAuthRequired,
  );
  let hostLocale = $state<string | null>(parsed.locale);
  let hostFilterEditing = $state.raw<{ readOnly: boolean; reason?: string } | null>(
    parsed.filterEditing,
  );

  function update(next: PlatformRuntimeBindings): void {
    const validated = parseBindings(next, fallbacks.filterCandidates);
    hostGateway = validated.dataGateway;
    hostDisplayInputs = validated.displayInputs;
    hostDisplayDictionaries = validated.displayDictionaries;
    hostRegionMap = validated.regionMap;
    onDataInspector = next.onDataInspector;
    canInspectData = next.permissions?.canInspectData;
    hostCanExport = validated.hostCanExport;
    hostExportHandler = validated.exportHandler;
    hostAiSummary = validated.aiSummary;
    hostOnAuthRequired = validated.onAuthRequired;
    hostLocale = validated.locale;
    hostFilterEditing = validated.filterEditing;
  }

  return {
    get dataGateway(): RuntimeDataGateway {
      return hostGateway ?? fallbacks.dataGateway;
    },
    get workbenchGateway(): RuntimeDataGateway {
      return hostGateway ?? fallbacks.workbenchGateway;
    },
    get displayInputs(): DisplayInputs | undefined {
      return hostDisplayInputs ?? fallbacks.displayInputs;
    },
    get displayDictionaries(): DisplayDictionaries | undefined {
      return hostDisplayDictionaries ?? undefined;
    },
    get regionMap(): RegionMapAdapter | undefined {
      return hostRegionMap ?? undefined;
    },
    get onDataInspector(): PlatformRuntimeBindings['onDataInspector'] {
      return onDataInspector;
    },
    get canInspectData(): boolean | undefined {
      return canInspectData;
    },
    get hostCanExport(): boolean | undefined {
      return hostCanExport ?? undefined;
    },
    get exportHandler(): TableExportHandler | undefined {
      return hostExportHandler ?? undefined;
    },
    get aiSummary(): AiSummaryConfig {
      return hostAiSummary ?? fallbacks.aiSummary;
    },
    get onAuthRequired(): ((event: AuthRequiredEvent) => void) | undefined {
      return hostOnAuthRequired ?? undefined;
    },
    get locale(): string | undefined {
      return hostLocale ?? undefined;
    },
    get filterEditing(): { readOnly: boolean; reason?: string } | undefined {
      return hostFilterEditing ?? undefined;
    },
    update,
  };
}

export type PlatformRuntimeBindingsStore = ReturnType<typeof createRuntimeBindingsStore>;
