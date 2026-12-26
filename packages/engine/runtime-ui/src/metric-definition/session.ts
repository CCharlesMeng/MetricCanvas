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

function definitionCacheKey(code: string, locale?: string): string {
  return `${locale ?? ''}\0${code}`;
}

class MetricDefinitionTipController implements MetricDefinitionSession {
  private readonly cache = new Map<string, MetricDefinition>();
  private fetchDefinitions?: FetchDefinitions;
  private active?: TipTarget;
  private request?: AbortController;
  private state?: MetricDefinitionTipState;

  constructor(
    private readonly publish: (next?: MetricDefinitionTipState) => void,
    private readonly getLocale?: () => string | undefined,
  ) {}

  private update(next?: MetricDefinitionTipState): void {
    this.state = next;
    this.publish(next);
  }

  setFetch(fetch?: FetchDefinitions): void {
    if (this.fetchDefinitions === fetch) {
      return;
    }
    this.fetchDefinitions = fetch;
    this.cache.clear();
    this.close();
  }

  open(target: TipTarget, fetch?: FetchDefinitions): void {
    if (target.text !== undefined) {
      if (this.state?.anchor === target.anchor) {
        if (target.keyboard && !this.state.keyboard) {
          this.update({ ...this.state, keyboard: true });
        }
        return;
      }
      this.active = target;
      this.cancelRequest();
      this.update({ ...target, phase: 'static', text: target.text });
      return;
    }
    if (!fetch) {
      return;
    }
    this.setFetch(fetch);
    if (this.state?.anchor === target.anchor) {
      if (target.keyboard && !this.state.keyboard) {
        this.update({ ...this.state, keyboard: true });
      }
      return;
    }
    this.active = target;
    const definition = this.cache.get(definitionCacheKey(target.code, this.getLocale?.()));
    if (!definition) {
      void this.retry();
      return;
    }
    this.cancelRequest();
    this.update({ ...target, phase: 'loaded', definition });
  }

  async retry(): Promise<void> {
    const target = this.active;
    const fetch = this.fetchDefinitions;
    if (!target || target.code === undefined || !fetch) {
      return;
    }
    this.cancelRequest();
    const controller = new AbortController();
    this.request = controller;
    const { signal } = controller;
    const locale = this.getLocale?.();
    this.update({
      ...target,
      keyboard: this.state?.anchor === target.anchor ? this.state.keyboard : target.keyboard,
      phase: 'loading',
    });
    try {
      const definitions = await fetch([target.code], locale ? { signal, locale } : { signal });
      if (signal.aborted || !this.state) {
        return;
      }
      const definition = definitions.find(
        (item): boolean => item?.code === target.code && hasDefinitionText(item),
      );
      if (definition) {
        this.cache.set(definitionCacheKey(target.code, locale), definition);
      }
      this.update(
        definition
          ? { ...this.state, phase: 'loaded', definition }
          : { ...this.state, phase: 'error' },
      );
    } catch (cause) {
      if (!signal.aborted && this.state && preservedQueryError(cause).code !== 'DQE_CANCELLED') {
        this.update({ ...this.state, phase: 'error' });
      }
    }
  }

  private cancelRequest(): void {
    this.request?.abort();
    this.request = undefined;
  }

  close(): void {
    this.cancelRequest();
    this.active = undefined;
    if (this.state) {
      this.update(undefined);
    }
  }
}

export function createMetricDefinitionTip(
  publish: (next?: MetricDefinitionTipState) => void,
  getLocale?: () => string | undefined,
): MetricDefinitionSession {
  const controller = new MetricDefinitionTipController(publish, getLocale);
  return {
    open: (target, fetch): void => controller.open(target, fetch),
    retry: (): Promise<void> => controller.retry(),
    close: (): void => controller.close(),
    setFetch: (fetch): void => controller.setFetch(fetch),
  };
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
