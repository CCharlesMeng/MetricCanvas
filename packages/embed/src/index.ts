import {
  mount as mountSvelte,
  unmount
} from 'svelte';
import { createDqeGateway } from '@metriccanvas/engine/dqe';
import EmbedRoot from './EmbedRoot.svelte';
import {resolveInitialSearch} from './initial-search';
import {browserNavigation} from './browser-navigation';
import type {
  MountOptions,
  ReportDownloadFormat,
  ReportDownloadOptions,
  RuntimeEvent,
  RuntimeHandle,
  RuntimeInput
} from './types';

export { createDqeGateway };
export {
  createHeaderSharedState,
  pageWatchedURLKeys,
  samePageURLInputs,
} from '@metriccanvas/engine/ui';
export type {
  HeaderSharedSlotValue,
  HeaderSharedState,
  HeaderSharedStateOptions,
} from '@metriccanvas/engine/ui';
export {projectNavigationInputs} from '@metriccanvas/engine';
export { prepareExecution, loadExecution, createLastFilterRecorder, ExecutionError } from '@metriccanvas/engine';
export type { ExecutionBootstrap, ExecutionRequest, ExecutionTarget, ExecutionPort, LastFilterContext, LastFilterRequest, LastFilterPort, LastFilterStatus } from '@metriccanvas/engine';
export type { DqeGatewayConfig } from '@metriccanvas/engine/dqe';
export type {
  DataPeriodFact,DisplayInputsSource,DisplayInputsSnapshot,
  MountOptions,
  ReportDownloadFormat,
  ReportDownloadOptions,
  RuntimeEvent,
  RuntimeHandle,
  RuntimeInput
} from './types';
export type { TypedError } from '@metriccanvas/page';
export type {
  DataGateway,
  DimensionValuesGateway,
  MetricDefinition, MetricDefinitionsGateway,
  RuntimeDataGateway
} from '@metriccanvas/engine';
export type { McExportRequest, McExportSheet, McExportResult, TableExportHandler } from '@metriccanvas/engine/ui';
export type { AuthRequiredEvent, AiSummaryConfig, NavigationInputContract, RuntimeNavigation, RuntimeNavigationTarget, RuntimeReplaceSearchContext } from '@metriccanvas/engine/ui';
export type { DisplayDictionaries, DisplayDictionary, MapGeography, MapViewport, RegionMapAdapter, RegionMapDisplayNames, RegionMapViewportRequest, SortOrder, SortOrders, ValueSet, ValueSets } from '@metriccanvas/engine/ui';

interface EmbedRootExports {
  update(input: RuntimeInput): void;
  downloadReport(options?: ReportDownloadOptions): Promise<void>;
  downloadReportPdf(): Promise<void>;
}

interface MountedInstance {
  handle: RuntimeHandle;
  update(options: MountOptions): void;
}

interface MountConfiguration {
  onEvent: MountOptions['onEvent'];
  navigationInput: RuntimeInput['navigation'];
  navigation: RuntimeInput['navigation'];
}

interface AttachedRuntime {
  container: HTMLElement;
  containerRef: WeakRef<HTMLElement>;
  host: HTMLElement;
  root: EmbedRootExports;
  configuration: MountConfiguration;
}

const instances = new WeakMap<HTMLElement, MountedInstance>();
const mountedContainers = new Set<WeakRef<HTMLElement>>();

function isReportDownloadOptions(value: unknown): value is ReportDownloadOptions {
  if (!value || typeof value !== 'object' || (typeof Node !== 'undefined' && value instanceof Node)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolveReportInstance(target: string | HTMLElement | undefined, label: string): MountedInstance {
  const instance = target === undefined ? singleMountedInstance(label) : instances.get(resolveTarget(target));
  if (!instance) throw mountError(`找不到可下载${label}的 MetricCanvas 实例。`);
  return instance;
}

/** Download the mounted Report (defaults to PNG), inferring the target only when one instance exists. */
export function downloadReport(options?: ReportDownloadOptions): Promise<void>;
export function downloadReport(
  target: string | HTMLElement,
  options?: ReportDownloadOptions,
): Promise<void>;
export async function downloadReport(
  targetOrOptions?: string | HTMLElement | ReportDownloadOptions,
  maybeOptions?: ReportDownloadOptions,
): Promise<void> {
  const omitTarget =
    targetOrOptions === undefined ||
    (maybeOptions === undefined && isReportDownloadOptions(targetOrOptions));
  const target = omitTarget ? undefined : (targetOrOptions as string | HTMLElement);
  const options = omitTarget ? (targetOrOptions as ReportDownloadOptions | undefined) ?? maybeOptions : maybeOptions;
  return resolveReportInstance(target, '报告').handle.downloadReport(options);
}

/** Download the mounted Report PDF, inferring the target only when one instance exists. */
export async function downloadReportPdf(target?: string | HTMLElement): Promise<void> {
  return resolveReportInstance(target, ' PDF ').handle.downloadReportPdf();
}

function singleMountedInstance(label: string): MountedInstance | undefined {
  let match: MountedInstance | undefined;
  for (const reference of mountedContainers) {
    const container = reference.deref();
    if (!container) {
      mountedContainers.delete(reference);
      continue;
    }
    const instance = instances.get(container);
    if (!instance) continue;
    if (match) throw mountError(`当前有多个 MetricCanvas 实例，请指定要下载${label}的挂载目标。`);
    match = instance;
  }
  return match;
}

function sameStringList(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function sameNavigationShape(
  left: RuntimeInput['navigation'],
  right: RuntimeInput['navigation'],
): boolean {
  if (left === right) return true;
  return (
    Boolean(left?.resolveHref) === Boolean(right?.resolveHref) &&
    Boolean(left?.resolveTargetInputs) === Boolean(right?.resolveTargetInputs) &&
    Boolean(left?.replaceSearch) === Boolean(right?.replaceSearch) &&
    Boolean(left?.navigate) === Boolean(right?.navigate) &&
    Boolean(left?.back) === Boolean(right?.back) &&
    left?.preserveUnknownSearchParams === right?.preserveUnknownSearchParams &&
    sameStringList(left?.preserveSearchParams, right?.preserveSearchParams) &&
    left?.returnContext?.entryId === right?.returnContext?.entryId &&
    left?.returnContext?.label === right?.returnContext?.label &&
    Boolean(left?.returnContext?.back) === Boolean(right?.returnContext?.back)
  );
}

function createForwardedNavigation(
  configuration: Pick<MountConfiguration, 'navigationInput'>,
  browser: Window,
): RuntimeInput['navigation'] {
  const current = configuration.navigationInput;
  const forwarded: NonNullable<RuntimeInput['navigation']> = {
    ...(current?.preserveSearchParams ? { preserveSearchParams: [...current.preserveSearchParams] } : {}),
    ...(current?.preserveUnknownSearchParams !== undefined
      ? { preserveUnknownSearchParams: current.preserveUnknownSearchParams }
      : {}),
    ...(current?.returnContext
      ? {
          returnContext: {
            entryId: current.returnContext.entryId,
            ...(current.returnContext.label !== undefined ? { label: current.returnContext.label } : {}),
            ...(current.returnContext.back
              ? { back: () => configuration.navigationInput?.returnContext?.back?.() }
              : {}),
          },
        }
      : {}),
    ...(current?.resolveHref
      ? { resolveHref: (href: string) => configuration.navigationInput?.resolveHref?.(href) ?? href }
      : {}),
    ...(current?.resolveTargetInputs
      ? {
          resolveTargetInputs: (href: string, options: { signal: AbortSignal }) =>
            configuration.navigationInput?.resolveTargetInputs?.(href, options),
        }
      : {}),
    ...(current?.replaceSearch
      ? {
          replaceSearch: (search, context) =>
            configuration.navigationInput?.replaceSearch?.(search, context),
        }
      : {}),
    ...(current?.navigate
      ? { navigate: (target) => configuration.navigationInput?.navigate?.(target) }
      : {}),
    ...(current?.back ? { back: () => configuration.navigationInput?.back?.() } : {}),
  };
  return browserNavigation(forwarded, browser);
}

function readInput(input: RuntimeInput, configuration: MountConfiguration): RuntimeInput {
  // Replacing only callback closures or passing an equivalent navigation config must not recreate the dependency.
  const shapeChanged = !sameNavigationShape(input.navigation, configuration.navigationInput);
  configuration.navigationInput = input.navigation;
  if (shapeChanged) {
    configuration.navigation = createForwardedNavigation(configuration, window);
  }
  return runtimeInput(input, configuration.navigation);
}

function createRuntimeHandle(attached: AttachedRuntime | undefined): RuntimeHandle {
  return {
    update(input) {
      if (!attached) throw mountError('MetricCanvas 实例已销毁，不能再次更新。');
      if ('onEvent' in input) attached.configuration.onEvent = input.onEvent;
      attached.root.update(readInput(input, attached.configuration));
    },
    async downloadReport(options) {
      if (!attached) throw mountError('MetricCanvas 实例已销毁，无法下载报告。');
      return attached.root.downloadReport(options);
    },
    async downloadReportPdf() {
      if (!attached) throw mountError('MetricCanvas 实例已销毁，无法下载 PDF。');
      return attached.root.downloadReportPdf();
    },
    destroy() {
      const instance = attached;
      if (!instance) return;
      attached = undefined;
      instance.configuration.onEvent = undefined;
      instance.configuration.navigationInput = undefined;
      instances.delete(instance.container);
      mountedContainers.delete(instance.containerRef);
      try {
        void unmount(instance.root);
      } finally {
        instance.host.remove();
      }
    }
  };
}

export function mount(
  target: string | HTMLElement,
  options: MountOptions
): RuntimeHandle {
  const container = resolveTarget(target);
  const existing = instances.get(container);
  if (existing) {
    existing.update(options);
    return existing.handle;
  }

  const onEvent = options.onEvent;
  const navigationInput = options.navigation;
  const configuration: MountConfiguration = {
    onEvent,
    navigationInput,
    navigation: undefined,
  };
  configuration.navigation = createForwardedNavigation(configuration, window);
  const host = document.createElement('div');
  host.dataset.metriccanvasRuntime = '';
  host.style.display = 'block';
  host.style.width = '100%';
  host.style.minWidth = '0';
  const shadow = host.attachShadow({ mode: 'open' });
  container.append(host);

  let root: EmbedRootExports;
  try {
    root = mountSvelte(EmbedRoot, {
      target: shadow,
      props: {
        initialInput: readInput(options, configuration),
        onEvent: (event: RuntimeEvent) => {
          const { onEvent } = configuration;
          onEvent?.(event);
        }
      }
    }) as EmbedRootExports;
  } catch (cause) {
    host.remove();
    throw cause;
  }

  const containerRef = new WeakRef(container);
  const handle = createRuntimeHandle({ container, containerRef, host, root, configuration });
  instances.set(container, {
    handle,
    update(nextOptions) {
      configuration.onEvent = nextOptions.onEvent;
      handle.update(nextOptions);
    }
  });
  mountedContainers.add(containerRef);
  return handle;
}

function runtimeInput(input: RuntimeInput, navigation: RuntimeInput['navigation']): RuntimeInput {
  return {
    document: input.document,
    permissions: input.permissions,
    onAuthRequired: input.onAuthRequired,
    exportHandler: input.exportHandler,
    ...(input.displayInputs!==undefined?{displayInputs:input.displayInputs}:{}),
    ...(input.displayDictionaries!==undefined?{displayDictionaries:input.displayDictionaries}:{}),
    ...(input.sortOrders!==undefined?{sortOrders:input.sortOrders}:{}),
    ...(input.valueSets!==undefined?{valueSets:input.valueSets}:{}),
    ...(input.regionMap !== undefined ? { regionMap: input.regionMap } : {}),
    ...(input.execution !== undefined ? {execution:input.execution} : {}),
    ...(input.filterEditing !== undefined ? { filterEditing: input.filterEditing } : {}),
    navigation,
    ...(input.dataGateway !== undefined
      ? { dataGateway: input.dataGateway }
      : {}),
    ...(input.aiSummary !== undefined
      ? { aiSummary: input.aiSummary }
      : {}),
    ...(input.locale !== undefined ? { locale: input.locale } : {}),
    ...(input.headerSharedState !== undefined ? { headerSharedState: input.headerSharedState } : {}),
    initialSearch: resolveInitialSearch(input.initialSearch,window.location)
  };
}


function resolveTarget(target: string | HTMLElement): HTMLElement {
  if (typeof document === 'undefined') {
    throw mountError('MetricCanvas 只能在浏览器中挂载。');
  }
  if (typeof target !== 'string') {
    if (!(target instanceof HTMLElement)) {
      throw mountError('挂载目标必须是 HTMLElement 或 CSS 选择器。');
    }
    return target;
  }

  const matches = document.querySelectorAll(target);
  if (matches.length === 0) {
    throw mountError(`找不到挂载目标:${target}`);
  }
  if (matches.length > 1) {
    throw mountError(`挂载目标必须唯一，选择器匹配了 ${matches.length} 个元素:${target}`);
  }
  const element = matches[0];
  if (!(element instanceof HTMLElement)) {
    throw mountError(`挂载目标不是 HTMLElement:${target}`);
  }
  return element;
}

function mountError(message: string): Error {
  const error = new Error(message);
  error.name = 'MetricCanvasMountError';
  return error;
}

export { ExportViewError } from '@metriccanvas/engine';

export type { AiSummaryGenerate, AiSummaryContextInfo, AiSummaryDataSource } from '@metriccanvas/engine/ui';

export {withOperationMapRegion,type OperationMapRegionAdapter} from '@metriccanvas/engine';
