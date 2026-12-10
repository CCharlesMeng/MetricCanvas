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
  let instance: MountedInstance | undefined;
  if (target === undefined) {
    instance = singleMountedInstance(label);
  } else if (typeof target === 'string') {
    const matched = liveMountedContainers().filter((container) => container.matches(target));
    if (matched.length > 1) throw uniqueTargetError(target, matched.length);
    instance = matched.length === 1 ? instances.get(matched[0]) : instances.get(resolveTarget(target));
  } else {
    instance = instances.get(resolveTarget(target));
  }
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

function liveMountedContainers(): HTMLElement[] {
  const containers: HTMLElement[] = [];
  for (const reference of mountedContainers) {
    const container = reference.deref();
    if (!container) {
      mountedContainers.delete(reference);
      continue;
    }
    if (instances.has(container)) containers.push(container);
  }
  return containers;
}

function singleMountedInstance(label: string): MountedInstance | undefined {
  const live = liveMountedContainers();
  if (live.length > 1) throw mountError(`当前有多个 MetricCanvas 实例，请指定要下载${label}的挂载目标。`);
  return live[0] ? instances.get(live[0]) : undefined;
}

function sameStringList(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

const NAV_CALLBACK_KEYS = ['resolveHref', 'resolveTargetInputs', 'replaceSearch', 'navigate', 'back'] as const;

function sameNavigationShape(
  left: RuntimeInput['navigation'],
  right: RuntimeInput['navigation'],
): boolean {
  if (left === right) return true;
  return (
    NAV_CALLBACK_KEYS.every((key) => Boolean(left?.[key]) === Boolean(right?.[key])) &&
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
  };
  for (const key of NAV_CALLBACK_KEYS) {
    if (!current?.[key]) continue;
    (forwarded as Record<string, unknown>)[key] =
      key === 'resolveHref'
        ? (href: string) => configuration.navigationInput?.resolveHref?.(href) ?? href
        : (...args: unknown[]) =>
            (configuration.navigationInput?.[key] as ((...a: unknown[]) => unknown) | undefined)?.(...args);
  }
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
  const host = container.ownerDocument.createElement('div');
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

const OPTIONAL_INPUT_KEYS = [
  'displayInputs', 'displayDictionaries', 'sortOrders', 'valueSets', 'regionMap',
  'execution', 'filterEditing', 'dataGateway', 'aiSummary', 'locale', 'headerSharedState',
] as const;

function runtimeInput(input: RuntimeInput, navigation: RuntimeInput['navigation']): RuntimeInput {
  const next: RuntimeInput = {
    document: input.document,
    permissions: input.permissions,
    onAuthRequired: input.onAuthRequired,
    exportHandler: input.exportHandler,
    navigation,
    initialSearch: resolveInitialSearch(input.initialSearch, window.location),
  };
  for (const key of OPTIONAL_INPUT_KEYS) {
    if (input[key] !== undefined) (next as unknown as Record<string, unknown>)[key] = input[key];
  }
  return next;
}


function queryShadowMatches(selector: string, root: ParentNode, matches: Set<Element>): void {
  for (const element of root.querySelectorAll('*')) {
    const shadow = element.shadowRoot;
    if (!shadow || (element instanceof HTMLElement && 'metriccanvasRuntime' in element.dataset)) continue;
    for (const hit of shadow.querySelectorAll(selector)) matches.add(hit);
    queryShadowMatches(selector, shadow, matches);
  }
}

function queryTargetMatches(selector: string): Element[] {
  const light = document.querySelectorAll(selector);
  if (light.length > 0) return Array.from(light);
  const matches = new Set<Element>();
  queryShadowMatches(selector, document, matches);
  for (const container of liveMountedContainers()) {
    if (container.isConnected && container.matches(selector)) matches.add(container);
  }
  return Array.from(matches);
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

  const matches = queryTargetMatches(target);
  if (matches.length === 0) {
    throw mountError(`找不到挂载目标:${target}`);
  }
  if (matches.length > 1) {
    throw uniqueTargetError(target, matches.length);
  }
  const element = matches[0];
  if (!(element instanceof HTMLElement)) {
    throw mountError(`挂载目标不是 HTMLElement:${target}`);
  }
  return element;
}

function uniqueTargetError(target: string, count: number): Error {
  return mountError(`挂载目标必须唯一，选择器匹配了 ${count} 个元素:${target}`);
}

function mountError(message: string): Error {
  const error = new Error(message);
  error.name = 'MetricCanvasMountError';
  return error;
}

export { ExportViewError } from '@metriccanvas/engine';

export type { AiSummaryGenerate, AiSummaryContextInfo, AiSummaryDataSource } from '@metriccanvas/engine/ui';

export {withOperationMapRegion,type OperationMapRegionAdapter} from '@metriccanvas/engine';
