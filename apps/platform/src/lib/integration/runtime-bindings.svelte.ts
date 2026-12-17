import {
  isDisplayInputs,
  type DisplayInputs,
  type FilterCandidatesGateway,
  type RuntimeDataGateway,
} from '@metriccanvas/engine';
import { isDataGateway, type AiSummaryConfig, type AuthRequiredEvent } from '@metriccanvas/engine/ui/types';
import type { DisplayDictionaries, RegionMapAdapter, TableExportHandler } from '@metriccanvas/engine/ui';
import type { PlatformRuntimeBindings } from './contract';

type ParsedBindings = {
  dataGateway: RuntimeDataGateway | undefined;
  displayInputs: DisplayInputs | undefined;
  displayDictionaries: DisplayDictionaries | undefined;
  regionMap: RegionMapAdapter | undefined;
  hostCanExport: boolean | undefined;
  exportHandler: TableExportHandler | undefined;
  aiSummary: AiSummaryConfig | undefined;
  onAuthRequired: ((event: AuthRequiredEvent) => void) | undefined;
  locale: string | undefined;
  filterEditing: { readOnly: boolean; reason?: string } | undefined;
};
type RuntimeBindingsStore = Readonly<Omit<ParsedBindings, 'dataGateway' | 'aiSummary'>> & {
  readonly dataGateway: RuntimeDataGateway;
  readonly workbenchGateway: RuntimeDataGateway;
  readonly aiSummary: AiSummaryConfig;
  update: (next: PlatformRuntimeBindings) => void;
};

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

function readExportPermission(permissions: PlatformRuntimeBindings['permissions']): boolean | undefined {
  return permissions === undefined ? undefined : permissions?.canExport === true;
}

function validateDataGateway(value: unknown): RuntimeDataGateway | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isDataGateway(value)) {
    throw Error('runtime.dataGateway必须实现fetchData');
  }
  return value;
}

function validateDisplayInputs(value: unknown): DisplayInputs | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isDisplayInputs(value)) {
    throw Error('displayInputs必须实现getSnapshot/subscribe');
  }
  return value;
}

function validateDisplayDictionaries(value: unknown): DisplayDictionaries | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    throw Error('runtime.displayDictionaries必须是键值对象');
  }
  return value as DisplayDictionaries;
}

function validateRegionMap(value: unknown): RegionMapAdapter | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    throw Error('runtime.regionMap必须是对象');
  }
  return value as RegionMapAdapter;
}

function validateExportHandler(value: unknown): TableExportHandler | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'function') {
    throw Error('runtime.exportHandler必须是函数');
  }
  return value as TableExportHandler;
}

function validateAiSummary(value: unknown): AiSummaryConfig | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value) || typeof value.generate !== 'function') {
    throw Error('runtime.aiSummary必须实现generate');
  }
  return value as unknown as AiSummaryConfig;
}

function validateAuthRequired(value: unknown): ((event: AuthRequiredEvent) => void) | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'function') {
    throw Error('runtime.onAuthRequired必须是函数');
  }
  return value as (event: AuthRequiredEvent) => void;
}

function composeHostGateway(
  hostGateway: RuntimeDataGateway | undefined,
  candidates: FilterCandidatesGateway | undefined,
): RuntimeDataGateway | undefined {
  if (!hostGateway) {
    return undefined;
  }
  if (!candidates || typeof hostGateway.fetchFilterCandidates === 'function') {
    return hostGateway;
  }
  const fetchFilterCandidates: FilterCandidatesGateway['fetchFilterCandidates'] = (
    request,
    options,
  ) => candidates.fetchFilterCandidates(request, options);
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
  input: PlatformRuntimeBindings | undefined,
  candidates: FilterCandidatesGateway | undefined,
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
    locale: input?.locale,
    filterEditing: input?.filterEditing,
  };
}

/**
 * Reactive store for host-supplied rendering bindings (`$state.raw` preserves host object identity
 * for gateways, region maps, and adapters without Svelte deep-proxying).
 */
export function createRuntimeBindingsStore(
  initial: PlatformRuntimeBindings | undefined,
  fallbacks: RuntimeBindingsFallbacks,
): RuntimeBindingsStore {
  const parsed = parseBindings(initial, fallbacks.filterCandidates);
  let hostGateway = $state.raw<RuntimeDataGateway | undefined>(parsed.dataGateway);
  let hostDisplayInputs = $state.raw<DisplayInputs | undefined>(parsed.displayInputs);
  let hostDisplayDictionaries = $state.raw<DisplayDictionaries | undefined>(parsed.displayDictionaries);
  let hostRegionMap = $state.raw<RegionMapAdapter | undefined>(parsed.regionMap);
  let hostCanExport = $state<boolean | undefined>(parsed.hostCanExport);
  let hostExportHandler = $state.raw<TableExportHandler | undefined>(parsed.exportHandler);
  let hostAiSummary = $state.raw<AiSummaryConfig | undefined>(parsed.aiSummary);
  let hostOnAuthRequired = $state.raw<((event: AuthRequiredEvent) => void) | undefined>(
    parsed.onAuthRequired,
  );
  let hostLocale = $state<string | undefined>(parsed.locale);
  let hostFilterEditing = $state.raw<{ readOnly: boolean; reason?: string } | undefined>(
    parsed.filterEditing,
  );

  function update(next: PlatformRuntimeBindings): void {
    const validated = parseBindings(next, fallbacks.filterCandidates);
    hostGateway = validated.dataGateway;
    hostDisplayInputs = validated.displayInputs;
    hostDisplayDictionaries = validated.displayDictionaries;
    hostRegionMap = validated.regionMap;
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
      return hostDisplayDictionaries;
    },
    get regionMap(): RegionMapAdapter | undefined {
      return hostRegionMap;
    },
    get hostCanExport(): boolean | undefined {
      return hostCanExport;
    },
    get exportHandler(): TableExportHandler | undefined {
      return hostExportHandler;
    },
    get aiSummary(): AiSummaryConfig {
      return hostAiSummary ?? fallbacks.aiSummary;
    },
    get onAuthRequired(): ((event: AuthRequiredEvent) => void) | undefined {
      return hostOnAuthRequired;
    },
    get locale(): string | undefined {
      return hostLocale;
    },
    get filterEditing(): { readOnly: boolean; reason?: string } | undefined {
      return hostFilterEditing;
    },
    update,
  };
}

export type PlatformRuntimeBindingsStore = ReturnType<typeof createRuntimeBindingsStore>;
