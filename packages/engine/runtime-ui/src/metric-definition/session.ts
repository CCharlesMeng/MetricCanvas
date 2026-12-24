import { preservedQueryError } from '@metriccanvas/data-execution/runtime';
import type { MetricDefinition, MetricDefinitionsGateway } from '../../../runtime/src';

type FetchDefinitions = MetricDefinitionsGateway['fetchMetricDefinitions'];

type TipTarget =
  | {
      anchor: HTMLButtonElement;
      code: string;
      text?: undefined;
      title: string;
      keyboard: boolean;
    }
  | {
      anchor: HTMLButtonElement;
      text: string;
      code?: undefined;
      title: string;
      keyboard: boolean;
    };

export type MetricDefinitionTipState = TipTarget &
  (
    | { phase: 'loading' | 'error' }
    | { phase: 'loaded'; definition: MetricDefinition }
    | { phase: 'static'; text: string }
  );

export interface MetricDefinitionTips {
  available: () => boolean;
  expanded: (anchor?: HTMLButtonElement) => boolean;
  open: (target: TipTarget) => void;
  leave: (event: PointerEvent | FocusEvent) => void;
  remove: (anchor: HTMLButtonElement) => void;
  panelId: string;
}

export const METRIC_DEFINITION_TIPS = Symbol('metric-definition-tips');

interface MetricDefinitionSession {
  open: (target: TipTarget, fetch?: FetchDefinitions) => void;
  retry: () => Promise<void>;
  close: () => void;
  setFetch: (fetch?: FetchDefinitions) => void;
}

export function createMetricDefinitionTip(
  publish: (next?: MetricDefinitionTipState) => void,
  getLocale?: () => string | undefined,
): MetricDefinitionSession {
  const cache = new Map<string, MetricDefinition>();
  let fetchDefinitions: FetchDefinitions | undefined;
  let active: TipTarget | undefined;
  let request: AbortController | undefined;
  let state: MetricDefinitionTipState | undefined;

  function cacheKey(code: string, locale?: string): string {
    return `${locale ?? ''}\0${code}`;
  }

  function update(next?: MetricDefinitionTipState): void {
    state = next;
    publish(next);
  }

  function setFetch(fetch?: FetchDefinitions): void {
    if (fetchDefinitions === fetch) {
      return;
    }
    fetchDefinitions = fetch;
    cache.clear();
    close();
  }

  function open(target: TipTarget, fetch?: FetchDefinitions): void {
    if (target.text !== undefined) {
      if (state?.anchor === target.anchor) {
        if (target.keyboard && !state.keyboard) {
          update({ ...state, keyboard: true });
        }
        return;
      }
      active = target;
      cancelRequest();
      update({ ...target, phase: 'static', text: target.text });
      return;
    }
    if (!fetch) {
      return;
    }
    setFetch(fetch);
    if (state?.anchor === target.anchor) {
      if (target.keyboard && !state.keyboard) {
        update({ ...state, keyboard: true });
      }
      return;
    }
    active = target;
    const definition = cache.get(cacheKey(target.code, getLocale?.()));
    if (!definition) {
      void retry();
      return;
    }
    cancelRequest();
    update({ ...target, phase: 'loaded', definition });
  }

  async function retry(): Promise<void> {
    const target = active;
    const fetch = fetchDefinitions;
    if (!target || target.code === undefined || !fetch) {
      return;
    }
    cancelRequest();
    const controller = new AbortController();
    request = controller;
    const { signal } = controller;
    const locale = getLocale?.();
    update({
      ...target,
      keyboard: state?.anchor === target.anchor ? state.keyboard : target.keyboard,
      phase: 'loading',
    });
    try {
      const definitions = await fetch([target.code], locale ? { signal, locale } : { signal });
      if (signal.aborted || !state) {
        return;
      }
      const definition = definitions.find(
        (item): boolean => item?.code === target.code && hasDefinitionText(item),
      );
      if (definition) {
        cache.set(cacheKey(target.code, locale), definition);
      }
      update(definition ? { ...state, phase: 'loaded', definition } : { ...state, phase: 'error' });
    } catch (cause) {
      if (!signal.aborted && state && preservedQueryError(cause).code !== 'DQE_CANCELLED') {
        update({ ...state, phase: 'error' });
      }
    }
  }

  function cancelRequest(): void {
    request?.abort();
    request = undefined;
  }

  function close(): void {
    cancelRequest();
    active = undefined;
    if (state) {
      update(undefined);
    }
  }

  return { open, retry, close, setFetch };
}

function hasDefinitionText(definition: MetricDefinition): boolean {
  return [definition.name, definition.definition, definition.formula, definition.manager].every(
    (text): boolean => typeof text === 'string',
  );
}

/** The adapter supplies an absolute destination. Leave the rest of the definition visible without a link. */
export function metricDefinitionHref(value: string | null): string | undefined {
  if (
    typeof value !== 'string' ||
    !/^https?:\/\//i.test(value) ||
    /[\u0000-\u001f\u007f\\]/.test(value)
  ) {
    return undefined;
  }
  try {
    return new URL(value).href;
  } catch {
    return undefined;
  }
}
